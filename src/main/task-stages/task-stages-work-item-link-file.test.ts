import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { writeFileAtomically } from '../filesystem/atomic-file-publication'
import { writeWorkItemLink } from './task-stages-work-item-link-file'

const roots: string[] = []

async function fileWith(contents: string): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'task-stages-link-'))
  roots.push(root)
  const path = join(root, 'task-stages.json')
  await writeFile(path, contents, 'utf8')
  return path
}

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })))
})

describe('writeWorkItemLink', () => {
  it('adds the link and keeps every other key and existing link', async () => {
    const original = {
      enabled: true,
      claudeAccounts: { zhy: { label: 'zhy', configDir: '/x' } },
      herdr: {
        enabled: true,
        spaces: ['mayou'],
        workItemLinks: { 'ZHY-1': 'mayou/old', 'repo#2': 'mayou/x', odd: 3 },
        linearTargets: { mayou: { teamKey: 'ZHY' } }
      },
      unknownFutureKey: [1, 2]
    }
    const path = await fileWith(JSON.stringify(original))
    const result = await writeWorkItemLink(path, 'ZHY-93', 'mayou/brade', writeFileAtomically)
    expect(result).toEqual({ ok: true })
    const written = JSON.parse(await readFile(path, 'utf8'))
    expect(written).toEqual({
      ...original,
      herdr: {
        ...original.herdr,
        workItemLinks: { ...original.herdr.workItemLinks, 'ZHY-93': 'mayou/brade' }
      }
    })
  })

  it('creates workItemLinks when herdr has none, and handles a BOM', async () => {
    const path = await fileWith(`﻿${JSON.stringify({ herdr: { enabled: true } })}`)
    expect(await writeWorkItemLink(path, 'DIT-4', 'ditlo/x', writeFileAtomically)).toEqual({
      ok: true
    })
    expect(JSON.parse(await readFile(path, 'utf8')).herdr).toEqual({
      enabled: true,
      workItemLinks: { 'DIT-4': 'ditlo/x' }
    })
  })

  it('replaces an entry for the same key in another casing', async () => {
    const path = await fileWith(JSON.stringify({ herdr: { workItemLinks: { 'zhy-93': 'a/b' } } }))
    await writeWorkItemLink(path, 'ZHY-93', 'mayou/brade', writeFileAtomically)
    expect(JSON.parse(await readFile(path, 'utf8')).herdr.workItemLinks).toEqual({
      'ZHY-93': 'mayou/brade'
    })
  })

  it('refuses a missing, invalid or non-object file without writing', async () => {
    const write = vi.fn()
    const root = await mkdtemp(join(tmpdir(), 'task-stages-link-'))
    roots.push(root)
    expect((await writeWorkItemLink(join(root, 'nope.json'), 'A-1', 'a/b', write)).ok).toBe(false)
    for (const contents of [
      '[]',
      'not json',
      '"x"',
      JSON.stringify({ enabled: true }),
      JSON.stringify({ herdr: [] }),
      JSON.stringify({ herdr: { workItemLinks: ['x'] } })
    ]) {
      const path = await fileWith(contents)
      expect((await writeWorkItemLink(path, 'A-1', 'a/b', write)).ok).toBe(false)
      expect(await readFile(path, 'utf8')).toBe(contents)
    }
    expect(write).not.toHaveBeenCalled()
  })

  it('reports a failed write', async () => {
    const path = await fileWith(JSON.stringify({ herdr: {} }))
    const result = await writeWorkItemLink(path, 'A-1', 'a/b', () => {
      throw new Error('disk full')
    })
    expect(result).toEqual({ ok: false, error: 'could not write task-stages.json: disk full' })
  })

  it('publishes through a temp file and rename, leaving no temp file', async () => {
    const path = await fileWith(JSON.stringify({ herdr: {} }))
    const seen: string[] = []
    await writeWorkItemLink(path, 'A-1', 'a/b', (target, contents) => {
      seen.push(target)
      writeFileAtomically(target, contents)
    })
    expect(seen).toEqual([path])
    expect(await readdir(join(path, '..'))).toEqual(['task-stages.json'])
  })

  it('queues concurrent writes so neither link is lost', async () => {
    const path = await fileWith(JSON.stringify({ herdr: { workItemLinks: {} } }))
    await Promise.all([
      writeWorkItemLink(path, 'A-1', 'a/one', writeFileAtomically),
      writeWorkItemLink(path, 'A-2', 'a/two', writeFileAtomically)
    ])
    expect(JSON.parse(await readFile(path, 'utf8')).herdr.workItemLinks).toEqual({
      'A-1': 'a/one',
      'A-2': 'a/two'
    })
  })
})
