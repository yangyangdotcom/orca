import { describe, expect, it, vi } from 'vitest'
import {
  createGhRunner,
  fetchPrStatus,
  GH_PR_FIELDS,
  ghFailureReason,
  parseGhPrView,
  rollupChecks,
  type GhRunner,
  type GhRunResult
} from './task-store-pr-status-gh'

const NOW = Date.parse('2027-01-02T12:00:00Z')
const URL = 'https://github.com/gamexproject/jinbaolai_apk/pull/11'

const view = (over: Record<string, unknown> = {}): string =>
  JSON.stringify({
    number: 11,
    state: 'OPEN',
    isDraft: false,
    mergedAt: '0001-01-01T00:00:00Z',
    reviewDecision: '',
    statusCheckRollup: [],
    ...over
  })

const runner = (result: GhRunResult): GhRunner & ReturnType<typeof vi.fn> =>
  vi.fn(async () => result) as unknown as GhRunner & ReturnType<typeof vi.fn>

type GhFailure = Extract<GhRunResult, { ok: false }>
const failed = (over: Partial<GhFailure>): GhFailure => ({
  ok: false,
  kind: 'exit',
  code: 1,
  stderr: '',
  ...over
})

const checkRun = (status: string, conclusion: string | null = null) => ({
  __typename: 'CheckRun',
  name: 'build',
  status,
  conclusion
})
const context = (state: string) => ({ __typename: 'StatusContext', context: 'ci/x', state })

describe('gh pr view parsing', () => {
  it('reads the real PR #11 on DR4BFHS: merged, no checks, no review decision', async () => {
    // What gh 2.106.1 printed for https://github.com/gamexproject/jinbaolai_apk/pull/11.
    const stdout =
      '{"isDraft":false,"mergedAt":"2027-01-02T11:07:27Z","number":11,"reviewDecision":"","state":"MERGED","statusCheckRollup":[]}\n'
    const run = runner({ ok: true, stdout })
    expect(await fetchPrStatus(URL, run, () => NOW)).toEqual({
      url: URL,
      number: 11,
      checkedAt: NOW,
      ok: true,
      state: 'merged',
      checks: 'none',
      review: null,
      mergedAt: Date.parse('2027-01-02T11:07:27Z')
    })
    expect(run).toHaveBeenCalledWith(['pr', 'view', URL, '--json', GH_PR_FIELDS])
  })

  it('maps state, draft and the zero merge time', () => {
    expect(parseGhPrView(URL, view(), NOW)).toMatchObject({
      ok: true,
      state: 'open',
      mergedAt: null
    })
    expect(parseGhPrView(URL, view({ isDraft: true }), NOW)).toMatchObject({ state: 'draft' })
    expect(parseGhPrView(URL, view({ state: 'CLOSED' }), NOW)).toMatchObject({ state: 'closed' })
    expect(parseGhPrView(URL, view({ mergedAt: null }), NOW)).toMatchObject({ mergedAt: null })
  })

  it('maps review decisions', () => {
    const review = (reviewDecision: unknown) =>
      (parseGhPrView(URL, view({ reviewDecision }), NOW) as { review: unknown }).review
    expect(review('APPROVED')).toBe('approved')
    expect(review('CHANGES_REQUESTED')).toBe('changes-requested')
    expect(review('REVIEW_REQUIRED')).toBe('review-required')
    expect(review('')).toBeNull()
    expect(review(null)).toBeNull()
  })

  it('summarises CheckRuns and StatusContexts', () => {
    expect(rollupChecks([])).toBe('none')
    expect(rollupChecks(undefined)).toBe('none')
    expect(rollupChecks(null)).toBe('none')
    expect(
      rollupChecks([
        checkRun('COMPLETED', 'SUCCESS'),
        checkRun('COMPLETED', 'NEUTRAL'),
        checkRun('COMPLETED', 'SKIPPED'),
        context('SUCCESS')
      ])
    ).toBe('passing')
    for (const conclusion of [
      'FAILURE',
      'TIMED_OUT',
      'CANCELLED',
      'ACTION_REQUIRED',
      'STARTUP_FAILURE'
    ]) {
      expect(
        rollupChecks([checkRun('COMPLETED', 'SUCCESS'), checkRun('COMPLETED', conclusion)])
      ).toBe('failing')
    }
    // A failure wins over anything still running.
    expect(rollupChecks([checkRun('IN_PROGRESS'), checkRun('COMPLETED', 'FAILURE')])).toBe(
      'failing'
    )
    expect(rollupChecks([checkRun('COMPLETED', 'SUCCESS'), checkRun('QUEUED')])).toBe('pending')
    expect(rollupChecks([context('SUCCESS'), context('PENDING')])).toBe('pending')
    expect(rollupChecks([context('EXPECTED')])).toBe('pending')
    expect(rollupChecks([context('FAILURE')])).toBe('failing')
    expect(rollupChecks([context('ERROR'), checkRun('QUEUED')])).toBe('failing')
  })

  it('carries checks into an open PR and treats unreadable output as an error', () => {
    expect(
      parseGhPrView(URL, view({ statusCheckRollup: [checkRun('COMPLETED', 'FAILURE')] }), NOW)
    ).toMatchObject({ ok: true, state: 'open', checks: 'failing' })
    expect(parseGhPrView(URL, 'not json', NOW)).toEqual({
      url: URL,
      number: 11,
      checkedAt: NOW,
      ok: false,
      reason: 'error'
    })
    expect(parseGhPrView(URL, view({ state: 'WEIRD' }), NOW)).toMatchObject({
      ok: false,
      reason: 'error'
    })
  })
})

describe('gh failures', () => {
  it('gh not on PATH → gh-missing', async () => {
    expect(await fetchPrStatus(URL, runner(failed({ kind: 'missing', code: null })))).toMatchObject(
      { ok: false, reason: 'gh-missing', number: 11 }
    )
  })

  it('not logged in → gh-auth', () => {
    expect(
      ghFailureReason(
        failed({
          code: 4,
          stderr: 'To get started with GitHub CLI, please run:  gh auth login\n'
        })
      )
    ).toBe('gh-auth')
    expect(
      ghFailureReason(failed({ code: 1, stderr: 'You are not logged into any GitHub hosts.' }))
    ).toBe('gh-auth')
    expect(ghFailureReason(failed({ code: 4, stderr: '' }))).toBe('gh-auth')
  })

  it('404 / 403 → no-access', () => {
    for (const stderr of [
      'GraphQL: Could not resolve to a PullRequest with the number of 99. (repository.pullRequest)',
      "GraphQL: Could not resolve to a Repository with the name 'org/secret'. (repository)",
      'HTTP 404: Not Found (https://api.github.com/graphql)',
      'HTTP 403: Resource not accessible by integration',
      'GraphQL: Resource not accessible by personal access token'
    ]) {
      expect(ghFailureReason(failed({ stderr }))).toBe('no-access')
    }
  })

  it('timeout and anything else → error', async () => {
    expect(await fetchPrStatus(URL, runner(failed({ kind: 'timeout', code: null })))).toMatchObject(
      { ok: false, reason: 'error' }
    )
    expect(ghFailureReason(failed({ stderr: 'error connecting to api.github.com' }))).toBe('error')
    const throws = vi.fn(async () => {
      throw new Error('boom')
    }) as unknown as GhRunner
    expect(await fetchPrStatus(URL, throws)).toMatchObject({ ok: false, reason: 'error' })
  })

  it('a non-GitHub URL never runs gh', async () => {
    const run = runner({ ok: true, stdout: view() })
    for (const url of [
      'https://gitlab.com/org/repo/-/merge_requests/7',
      'https://github.com/org/repo/issues/3',
      'https://github.example.com/org/repo/pull/3'
    ]) {
      expect(await fetchPrStatus(url, run, () => NOW)).toMatchObject({
        url,
        ok: false,
        reason: 'not-github',
        checkedAt: 0
      })
    }
    expect(run).not.toHaveBeenCalled()
  })

  it('passes gh the canonical URL, not the raw text', async () => {
    const run = runner({ ok: true, stdout: view() })
    const raw = 'https://github.com/org/repo/pull/11/files#diff-1'
    expect(await fetchPrStatus(raw, run, () => NOW)).toMatchObject({ url: raw, ok: true })
    expect(run).toHaveBeenCalledWith([
      'pr',
      'view',
      'https://github.com/org/repo/pull/11',
      '--json',
      GH_PR_FIELDS
    ])
  })
})

describe.skipIf(process.platform === 'win32')('the real runner (a stand-in gh script)', () => {
  const script = async (body: string): Promise<{ path: string; dir: string }> => {
    const { mkdtemp, writeFile, chmod } = await import('node:fs/promises')
    const { tmpdir } = await import('node:os')
    const { join } = await import('node:path')
    const dir = await mkdtemp(join(tmpdir(), 'borca-fake-gh-'))
    const path = join(dir, 'gh')
    await writeFile(path, `#!/bin/sh\n${body}\n`)
    await chmod(path, 0o700)
    return { path, dir }
  }

  it('passes the arguments without a shell and quiets gh through the environment', async () => {
    const { path } = await script(
      'printf \'{"args":"%s|%s|%s","env":"%s %s %s"}\' "$1" "$3" "$5" "$GH_PROMPT_DISABLED" "$NO_COLOR" "$GH_NO_UPDATE_NOTIFIER"'
    )
    const result = await createGhRunner({ command: path })(['pr', 'view', 'a b;c', '--json', 'x'])
    expect(result.ok).toBe(true)
    expect(JSON.parse((result as { stdout: string }).stdout)).toEqual({
      args: 'pr|a b;c|x',
      env: '1 1 1'
    })
  })

  it('reports a missing command, an exit code with stderr, and a timeout', async () => {
    const { join } = await import('node:path')
    const { dir } = await script('exit 0')
    expect(await createGhRunner({ command: join(dir, 'no-such-gh') })([])).toMatchObject({
      ok: false,
      kind: 'missing'
    })
    const auth = await script(
      'echo "To get started with GitHub CLI, please run:  gh auth login" >&2; exit 4'
    )
    const result = await createGhRunner({ command: auth.path })([])
    expect(result).toMatchObject({ ok: false, kind: 'exit', code: 4 })
    expect(ghFailureReason(result as Extract<GhRunResult, { ok: false }>)).toBe('gh-auth')
    const slow = await script('sleep 5')
    expect(await createGhRunner({ command: slow.path, timeoutMs: 200 })([])).toMatchObject({
      ok: false,
      kind: 'timeout'
    })
  })
})
