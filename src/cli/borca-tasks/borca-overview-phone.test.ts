// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest'
import {
  overviewMirrorSnapshot,
  overviewSnapshot
} from '../../renderer/src/task-stages/bots-overview-fixtures'
import { now as FIXTURE_NOW } from '../../renderer/src/task-stages/bots-board-fixtures'
import { WEB_BOARD_HTML } from '../../main/task-stages/web-board/web-board-assets'
import { WEB_BOARD_CLIENT_JS } from '../../main/task-stages/web-board/web-board-client'
import { WebBoardModel, type WebBoardView } from '../../main/task-stages/web-board/web-board-model'

/**
 * The phone board's Overview (borca.16; web-board-overview.ts, web-board-client-overview.ts): the
 * data Borca computes (WebBoardBots.overview, lane
 * liveness, PR chips, the source line) and the page itself, run in a DOM with a fake event stream.
 */

function view(snapshot = overviewSnapshot()): WebBoardView {
  return new WebBoardModel().build(snapshot, FIXTURE_NOW)
}

describe('phone overview data', () => {
  it('has the overview for "all" and each project, needs-you first, with liveness words', () => {
    const v = view()
    const bots = v.bots!
    expect(Object.keys(bots.overview)).toEqual(['all', ...bots.sections.map((s) => s.id)])
    const all = bots.overview.all!
    expect(all.summary).toMatchObject({ needsYou: 3, blocked: 1, working: 1, check: 1 })
    expect(all.attention.map((a) => [a.kind, a.taskId])).toEqual([
      ['needs-you', 'ZHY-241'],
      ['needs-you', 'DIT-56'],
      ['blocked', 'ZHY-93']
    ])
    expect(all.check.map((a) => a.taskId)).toEqual(['PAR-1'])
    expect(all.attention[0]!).toMatchObject({ botName: 'zhy Mayou', projectName: 'zhy' })
    expect(all.active.map((b) => b.id)).toEqual(['mayou', 'ditlo', 'lele', 'jinbaolai', 'paratant'])
    const jin = all.active.find((b) => b.id === 'jinbaolai')!
    expect(jin).toMatchObject({
      liveness: 'working',
      current: 'store:ZHY-97',
      stage: 'review',
      sessionSummary: '1 idle, 1 working',
      machines: ['DR4BFHS']
    })
    // Bot icons keep their same-origin URL on the phone (no data: URIs).
    expect(jin.avatar.image).toMatch(/^\/bot-avatar\/jinbaolai\.png\?v=/)
    const zhy = bots.overview.zhy!.others.find((b) => b.id === 'zhy')!
    expect(zhy).toMatchObject({
      liveness: 'no-session',
      current: 'store:ZHY-86',
      openCount: 2,
      unassignedCount: 2
    })
    expect(zhy.others).toEqual(['store:ZHY-22'])
    expect(bots.overview.whippets!.attention).toEqual([])
  })

  it('lane pills use the same liveness words in the detailed phone lanes', () => {
    const lanes = view().bots!.sections.flatMap((s) => s.lanes)
    const of = (id: string) => lanes.find((l) => l.id === id)!
    expect(of('fanqie')).toMatchObject({ state: 'idle', liveness: 'no-session' })
    expect(of('jinbaolai').liveness).toBe('working')
    expect(of('paratant').liveness).toBe('check')
    expect(of('lele').liveness).toBe('blocked')
  })

  it('store cards carry PR chips with status, the recorded stage and the update time', () => {
    const card = view().cards.find((c) => c.key === 'store:ZHY-241')!
    expect(card.stage).toBe('needs-you')
    expect(card.store).toMatchObject({
      recordedStage: 'review',
      needsYouAt: FIXTURE_NOW - 5 * 60_000
    })
    expect(card.store!.prChips).toEqual([
      expect.objectContaining({ label: 'PR #12 · open · CI failing', kind: 'failing' })
    ])
    const par2 = view().cards.find((c) => c.key === 'store:PAR-2')!
    expect(par2.store!.prChips.map((c) => [c.label, c.kind])).toEqual([
      ['PR #4 · closed', 'closed'],
      ['#9', 'unknown']
    ])
    expect(par2.store!.prChips[1]!.title).toContain(
      'PR status unavailable: gh cannot see this repo'
    )
  })

  it('source line: central store, or a satellite mirror with its sync time', () => {
    expect(view().bots!.source).toEqual({ kind: 'central', machine: 'DR4BFHS' })
    expect(view(overviewMirrorSnapshot(true)).bots!.source).toMatchObject({
      kind: 'mirror',
      machine: 'Mac mini',
      staleSince: expect.any(Number),
      pending: 1
    })
  })
})

type Listener = (event: { data: string }) => void

function bootPage(storage: Record<string, string> = {}): { push: (v: WebBoardView) => void } {
  const body = /<body>([\s\S]*)<\/body>/
    .exec(WEB_BOARD_HTML)![1]!
    .replace(/<script[^>]*><\/script>/, '')
  document.body.innerHTML = body
  localStorage.clear()
  for (const [k, v] of Object.entries(storage)) {
    localStorage.setItem(k, v)
  }
  const listeners: Listener[] = []
  class FakeEventSource {
    readyState = 1
    onerror: (() => void) | null = null
    addEventListener(type: string, fn: Listener): void {
      if (type === 'board') {
        listeners.push(fn)
      }
    }
    close(): void {}
  }
  Reflect.set(window, 'EventSource', FakeEventSource)
  Reflect.set(window, 'fetch', () => new Promise(() => {}))
  window.scrollTo = () => {}
  new Function(WEB_BOARD_CLIENT_JS)()
  return { push: (v) => listeners.forEach((fn) => fn({ data: JSON.stringify(v) })) }
}

const $ = (selector: string): HTMLElement => document.querySelector<HTMLElement>(selector)!
const click = (selector: string): void => {
  $(selector).dispatchEvent(new MouseEvent('click', { bubbles: true }))
}

describe('phone overview page', () => {
  afterEach(() => {
    document.body.innerHTML = ''
  })

  it('renders the overview by default in Bots: strip, needs-you, active cards, tiles, PR links', () => {
    const page = bootPage({ 'borca.board.project': 'all' })
    page.push(view())
    const text = $('#board').textContent ?? ''
    expect($('[data-summary="needs-you"]').textContent).toBe('3Need you')
    expect(text).toContain('Needs you right now')
    expect(
      [...document.querySelectorAll('[data-attention]')].map((n) =>
        n.getAttribute('data-attention')
      )
    ).toEqual(['needs-you', 'needs-you', 'blocked', 'check'])
    expect(text).toContain('Merge PR #12 now, or wait')
    expect(text).toContain('Check PAR-1')
    const jin = $('[data-active-bot="jinbaolai"]')
    expect(jin.textContent).toContain('1 idle, 1 working · view sessions')
    const link = jin.querySelector<HTMLAnchorElement>('a[data-pr]')!
    expect(link.textContent).toBe('PR #11 · merged ↗')
    expect(link.getAttribute('href')).toBe('https://github.com/example/jinbaolai/pull/11')
    expect(link.getAttribute('rel')).toBe('noopener noreferrer')
    expect($('[data-bot-tile="fanqie"]').textContent).toContain('2 open')
    expect($('#source').textContent).toBe('DR4BFHS · central store')
    // The old per-card noise is not on the overview.
    expect(text).not.toContain('No Herdr tab linked yet')
  })

  it('shows "Nothing needs your answer" when nothing waits', () => {
    const page = bootPage({ 'borca.board.project': 'whippets' })
    page.push(view())
    expect($('[data-needs-you-empty]').textContent).toContain('Nothing needs your answer')
  })

  it('a tile opens the bot’s full lane; ← Overview returns; sessions and cards open in place', () => {
    const page = bootPage({ 'borca.board.project': 'zhy' })
    page.push(view())
    click('[data-bot-tile="zhy"]')
    const lane = $('[data-lane-id="zhy"]')
    expect(lane.textContent).toContain('ZHY-22')
    expect(lane.querySelector('.lane-state')!.textContent).toBe('No open session')
    click('[data-ov-back]')
    expect(document.querySelector('[data-lane-id]')).toBeNull()
    click('[data-ov-sessions="jinbaolai"]')
    expect([...document.querySelectorAll('[data-session-chip]')].map((n) => n.textContent)).toEqual(
      ['s1 · build · idle', 's2 · review · working']
    )
    click('[data-active-bot="jinbaolai"] .ocard-task')
    expect($('[data-active-bot="jinbaolai"] [data-key="store:ZHY-97"]')).toBeTruthy()
  })

  it('Detailed brings back the lanes with the same liveness words, and is remembered', () => {
    const page = bootPage({ 'borca.board.project': 'zhy' })
    page.push(view())
    click('[data-bots-mode="detailed"]')
    expect(localStorage.getItem('borca.board.botsMode')).toBe('detailed')
    expect(document.querySelector('[data-active-bot]')).toBeNull()
    expect($('[data-lane-id="fanqie"] .lane-state').textContent).toBe('No open session')
    expect($('[data-lane-id="jinbaolai"] .lane-state').textContent).toBe('Working')
    // Project chips: All first.
    expect(
      [...document.querySelectorAll('[data-project]')]
        .map((n) => n.getAttribute('data-project'))
        .slice(0, 2)
    ).toEqual(['all', 'zhy'])
  })

  it('search finds collapsed tasks', () => {
    const page = bootPage({ 'borca.board.project': 'all' })
    page.push(view())
    const input = $('[data-ov-search]') as HTMLInputElement
    input.value = 'ZHY-22'
    input.dispatchEvent(new Event('input', { bubbles: true }))
    expect($('.results').textContent).toContain('MS 雀姬')
    expect(document.querySelector('[data-active-bot]')).toBeNull()
  })

  it('a satellite shows its sync time in friendly words', () => {
    const page = bootPage({ 'borca.board.project': 'all' })
    page.push(view(overviewMirrorSnapshot(false)))
    expect($('#source').textContent).toMatch(/^Synced (\w+ \d+, )?\d\d:\d\d$/)
    expect($('#source').getAttribute('data-stale')).toBe('false')
    page.push(view(overviewMirrorSnapshot(true)))
    expect($('#source').textContent).toContain('central store unreachable')
    expect($('#source').getAttribute('data-stale')).toBe('true')
  })
})
