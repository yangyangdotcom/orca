import { deflateSync } from 'node:zlib'

/**
 * Static parts of the phone board, all served by the board's own server (no CDN, no inline
 * script or style, so the CSP can be 'self' only). The client script is web-board-client.ts.
 */
export const WEB_BOARD_THEME = '#0f172a'

export const WEB_BOARD_HTML = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="theme-color" content="${WEB_BOARD_THEME}">
<meta name="referrer" content="no-referrer">
<meta name="mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">
<meta name="apple-mobile-web-app-title" content="Borca Board">
<title>Borca Board</title>
<link rel="manifest" href="/manifest.webmanifest" crossorigin="use-credentials">
<link rel="icon" href="/icon.svg" type="image/svg+xml">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
<link rel="stylesheet" href="/app.css">
</head>
<body>
<header class="top">
  <h1>Borca Board</h1>
  <span id="source" class="source" data-stale="false"></span>
  <span id="conn" class="conn" data-state="connecting">connecting</span>
  <button id="toggle-hidden" class="toggle" type="button" aria-pressed="false">Show hidden</button>
  <nav id="controls" class="controls" aria-label="Board view" hidden>
    <div id="view-toggle" class="seg"></div>
    <div id="projects" class="seg scroll"></div>
  </nav>
</header>
<main id="board" aria-live="polite"><p class="empty">Loading…</p></main>
<footer class="foot">Read-only view of the Workspace board. Nothing here can change Herdr.</footer>
<script src="/app.js" defer></script>
</body>
</html>
`

export const WEB_BOARD_CSS = `
:root { color-scheme: dark; --bg: ${WEB_BOARD_THEME}; --card: #1e293b; --line: #334155;
  --fg: #e2e8f0; --muted: #94a3b8; --warn: #f59e0b; --bad: #f87171; --ok: #34d399; --work: #38bdf8;
  --go: #34d399; --merged: #c4b5fd; --bar: #60a5fa; --soft: rgba(148, 163, 184, .14); }
@media (prefers-color-scheme: light) {
  :root { color-scheme: light; --bg: #f8fafc; --card: #ffffff; --line: #cbd5e1;
    --fg: #0f172a; --muted: #64748b; --warn: #b45309; --bad: #dc2626; --ok: #047857; --work: #0369a1;
    --go: #047857; --merged: #6d28d9; --bar: #2563eb; --soft: rgba(100, 116, 139, .10); }
}
* { box-sizing: border-box; }
html, body { margin: 0; background: var(--bg); color: var(--fg);
  font: 15px/1.35 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; }
body { padding: env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left); }
.top { position: sticky; top: 0; z-index: 2; display: flex; flex-wrap: wrap; align-items: center; gap: 8px;
  padding: 10px 12px; background: var(--bg); border-bottom: 1px solid var(--line); }
.top h1 { margin: 0; font-size: 17px; flex: 1; }
.conn { font-size: 12px; color: var(--muted); }
.conn::before { content: ""; display: inline-block; width: 8px; height: 8px; border-radius: 50%;
  margin-right: 4px; background: var(--muted); vertical-align: middle; }
.conn[data-state="live"]::before { background: var(--ok); }
.conn[data-state="reconnecting"]::before, .conn[data-state="expired"]::before { background: var(--bad); }
.toggle, .btn { font: inherit; font-size: 13px; color: var(--fg); background: var(--card);
  border: 1px solid var(--line); border-radius: 8px; padding: 5px 9px; }
main { padding: 8px 10px 24px; }
.section { margin: 10px 0 4px; font-size: 13px; font-weight: 600; color: var(--muted);
  text-transform: uppercase; letter-spacing: .04em; }
.section.attn { color: var(--warn); }
.card { margin: 6px 0; background: var(--card); border: 1px solid var(--line); border-radius: 12px; overflow: hidden; }
.card.attn { border-color: var(--warn); box-shadow: 0 0 0 1px var(--warn) inset; }
.card.dim { opacity: .6; }
.head { display: block; width: 100%; text-align: left; font: inherit; color: inherit;
  background: none; border: 0; padding: 10px 12px; }
.row { display: flex; align-items: center; gap: 6px; min-width: 0; }
.chip { flex: none; font-size: 11px; padding: 1px 6px; border-radius: 6px; border: 1px solid var(--line); color: var(--muted); }
.session { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; margin-top: 4px; font-size: 12px; }
.session .stitle { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; flex: 1 1 140px; }
.chip.borca { color: var(--fg, inherit); font-weight: 600; }
.bstate { font-weight: 600; }
.title { flex: 1; min-width: 0; font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.flag { flex: none; font-size: 11px; font-weight: 600; padding: 1px 6px; border-radius: 6px; color: var(--bad); border: 1px solid var(--bad); }
.flag.offline { color: var(--muted); border-color: var(--line); }
.activity { margin-top: 4px; font-size: 13px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.meta { margin-top: 3px; font-size: 12px; color: var(--muted); font-variant-numeric: tabular-nums; }
.state-working { color: var(--work); } .state-permission { color: var(--warn); } .state-done { color: var(--ok); }
.detail { border-top: 1px solid var(--line); padding: 8px 12px 10px; }
.tabs { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 6px; }
.tab[aria-pressed="true"] { border-color: var(--work); }
pre.out { margin: 6px 0 0; max-height: 45vh; overflow: auto; white-space: pre-wrap; word-break: break-word;
  font: 12px/1.35 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; background: var(--bg);
  border: 1px solid var(--line); border-radius: 8px; padding: 8px; }
.err { color: var(--bad); font-size: 13px; }
.empty { color: var(--muted); text-align: center; margin-top: 32px; }
.needs { margin-top: 4px; padding: 2px 6px; border-radius: 6px; font-size: 12px; background: rgba(245, 158, 11, 0.18); }
.history-item { padding: 6px 10px; }
.search { width: 100%; margin: 6px 0; padding: 8px 10px; font: inherit; color: inherit; background: var(--card); border: 1px solid var(--line); border-radius: 10px; }
.controls { flex-basis: 100%; min-width: 0; max-width: 100%; display: flex; flex-direction: column; gap: 6px; }
.controls[hidden], .seg[hidden] { display: none; }
.seg { display: flex; gap: 6px; min-width: 0; max-width: 100%; }
.seg.scroll { overflow-x: auto; -webkit-overflow-scrolling: touch; padding-bottom: 2px; }
.seg-btn { flex: none; white-space: nowrap; }
.seg-btn[aria-pressed="true"] { border-color: var(--work); color: var(--work); font-weight: 600; }
.badge { display: inline-block; margin-left: 5px; min-width: 18px; padding: 0 5px; border-radius: 9px;
  background: var(--warn); color: var(--bg); font-size: 11px; font-weight: 700; text-align: center; }
.lane { margin: 8px 0; border: 1px solid var(--line); border-radius: 12px; background: var(--bg); overflow: hidden; }
.lane-needs-you { border-color: var(--warn); }
.lane-head { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; width: 100%; text-align: left;
  font: inherit; color: inherit; background: var(--card); border: 0; padding: 9px 12px; }
.lane-name { font-weight: 700; }
.avatar { position: relative; flex: none; display: inline-flex; align-items: center; justify-content: center;
  width: 28px; height: 28px; margin-right: 2px; border-radius: 50%; font-size: 11px; font-weight: 700; line-height: 1;
  background: var(--muted); color: var(--bg); box-shadow: 0 0 0 1px rgba(255, 255, 255, .22); }
.avatar.long { font-size: 9px; }
.avatar-mark { position: absolute; right: -3px; bottom: -3px; display: flex; align-items: center; justify-content: center;
  width: 12px; height: 12px; border-radius: 50%; background: var(--fg); color: var(--bg); box-shadow: 0 0 0 1.5px var(--card); }
.avatar-mark svg { display: block; }
.avatar.avatar-image { background: none; box-shadow: none; border-radius: 0; }
.avatar-image img { display: block; width: 100%; height: 100%; object-fit: contain; }
@media (prefers-color-scheme: light) { .avatar:not(.avatar-image) { box-shadow: 0 0 0 1px rgba(15, 23, 42, .12); } }
.lane-state { font-size: 12px; font-weight: 600; padding: 0 6px; border-radius: 6px; border: 1px solid var(--line); color: var(--muted); }
.lane-needs-you .lane-state { color: var(--warn); border-color: var(--warn); }
.lane-working .lane-state { color: var(--work); border-color: var(--work); }
.lane-meta { margin-left: auto; font-size: 12px; color: var(--muted); font-variant-numeric: tabular-nums; }
.lane-body { padding: 2px 8px 6px; }
.lane-empty { margin: 6px 4px; font-size: 13px; color: var(--muted); }
.card.compact .head { padding: 7px 12px; }
.card.compact .title { font-weight: 500; }
.foot { color: var(--muted); font-size: 11px; text-align: center; padding: 0 12px 16px; }
/* borca.16 Overview */
.source { font-size: 12px; color: var(--muted); }
.source[data-stale="true"] { color: var(--warn); }
.muted { color: var(--muted); }
.ov-h { margin: 18px 2px 8px; font-size: 20px; font-weight: 700; }
.ov-h .count { display: inline-block; margin-left: 6px; padding: 0 7px; border-radius: 6px; font-size: 14px; font-weight: 600; color: var(--muted); background: var(--soft); vertical-align: middle; }
.summary { display: grid; grid-template-columns: repeat(4, 1fr); gap: 6px; margin-top: 8px; }
.sum { display: flex; flex-direction: column; align-items: flex-start; padding: 7px 9px; border: 1px solid var(--line); border-radius: 10px; background: var(--card); }
.sum-n { font-size: 20px; font-weight: 700; line-height: 1.1; font-variant-numeric: tabular-nums; }
.sum-l { font-size: 11px; color: var(--muted); }
.sum-needs-you.on .sum-n { color: var(--warn); } .sum-working.on .sum-n { color: var(--go); }
.attn-empty, .attn-item { margin: 8px 0; background: var(--card); border: 1px solid var(--line); border-radius: 14px; overflow: hidden; }
.attn-empty { display: flex; align-items: center; gap: 12px; padding: 12px 14px; }
.ok-mark { flex: none; display: inline-flex; align-items: center; justify-content: center; width: 30px; height: 30px; border-radius: 50%; color: var(--go); background: var(--soft); font-weight: 700; }
.attn-needs-you { border-color: var(--warn); } .attn-blocked { border-color: var(--bad); }
.attn-head { display: flex; align-items: center; gap: 12px; width: 100%; text-align: left; font: inherit; color: inherit; background: none; border: 0; padding: 12px 14px; }
.attn-body { display: flex; flex-direction: column; min-width: 0; }
.attn-title { font-weight: 700; }
.attn-text { margin-top: 2px; font-size: 13px; white-space: pre-wrap; overflow: hidden; display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; }
.attn-meta { margin-top: 2px; font-size: 13px; color: var(--muted); }
.attn-item > .card { margin: 0 10px 10px; }
.ocard { margin: 10px 0; padding: 12px 14px; background: var(--card); border: 1px solid var(--line); border-top: 3px solid var(--line); border-radius: 14px; }
.ocard-working { border-top-color: var(--go); } .ocard-needs-you { border-top-color: var(--warn); }
.ocard-blocked { border-top-color: var(--bad); } .ocard-check { border-top-color: var(--muted); } .ocard-idle { border-top-color: var(--bar); }
.ocard-head { display: flex; align-items: center; gap: 10px; }
.ocard-names { display: flex; flex-direction: column; flex: 1; min-width: 0; text-align: left; font: inherit; color: inherit; background: none; border: 0; padding: 0; }
.ocard-name { font-weight: 700; font-size: 16px; }
.ocard-project { font-size: 13px; color: var(--muted); }
.ocard-task { display: block; width: 100%; margin: 10px 0 8px; text-align: left; font: inherit; color: inherit; background: none; border: 0; padding: 0; }
.ocard-task .tid { margin-right: 6px; font-size: 14px; color: var(--muted); letter-spacing: .02em; }
.ocard-task .ttl { font-size: 17px; font-weight: 700; }
.ocard .needs { margin: 0 0 8px; }
.ocard-facts { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin-top: 10px; font-size: 14px; }
.ocard-facts .chip { font-size: 13px; padding: 2px 8px; }
.ocard-sessions, .ocard-also { display: block; width: 100%; margin-top: 8px; text-align: left; font: inherit; font-size: 14px; color: var(--muted); background: none; border: 0; padding: 0; }
.ocard-also b { color: var(--fg); }
.ocard > .card { margin-top: 10px; }
.schips { display: flex; flex-wrap: wrap; gap: 5px; margin-top: 6px; }
.schip { font-size: 12px; padding: 1px 7px; border-radius: 6px; border: 1px solid var(--line); color: var(--muted); }
.schip-working { color: var(--go); font-weight: 600; } .schip-needs-you { color: var(--warn); font-weight: 600; } .schip-blocked { color: var(--bad); font-weight: 600; }
.live { display: inline-flex; flex: none; align-items: center; gap: 6px; padding: 3px 10px; border-radius: 999px; font-size: 13px; font-weight: 600; color: var(--muted); background: var(--soft); }
.live .dot { display: inline-block; width: 8px; height: 8px; border-radius: 50%; background: var(--muted); }
.live-working { color: var(--go); } .live-working .dot { background: var(--go); }
.live-needs-you { color: var(--warn); } .live-needs-you .dot { background: var(--warn); }
.live-blocked { color: var(--bad); } .live-blocked .dot { background: var(--bad); }
.live-idle { color: var(--bar); } .live-idle .dot { background: var(--bar); }
.live-no-session .dot { background: none; border: 1.5px solid currentColor; width: 7px; height: 7px; }
.lane-state.live-working { color: var(--go); border-color: var(--go); }
.lane-state.live-needs-you { color: var(--warn); border-color: var(--warn); }
.lane-state.live-blocked { color: var(--bad); border-color: var(--bad); }
.stage-bar .sbs, .mini-bar .sbs { display: grid; grid-template-columns: repeat(4, 1fr); gap: 8px; }
.mini-bar { flex: none; }
.mini-bar .sbs { display: flex; gap: 4px; }
.sb { display: block; height: 6px; border-radius: 3px; background: var(--soft); }
.mini-bar .sb { width: 14px; height: 5px; }
.sb-past { background: var(--bar); opacity: .45; } .sb-now { background: var(--bar); }
.sb.ny.sb-past, .sb.ny.sb-nyall { background: var(--warn); opacity: .45; } .sb.ny.sb-now { background: var(--warn); opacity: 1; }
.sb-labels { display: grid; grid-template-columns: repeat(4, 1fr); gap: 8px; margin-top: 5px; font-size: 13px; color: var(--muted); }
.sb-labels .now { color: var(--fg); font-weight: 700; } .sb-labels .now.ny, .sb-ny { color: var(--warn); font-weight: 700; }
.sb-ny { font-size: 13px; margin-top: 3px; }
.pr { flex: none; font-size: 13px; font-weight: 600; padding: 2px 8px; border-radius: 6px; text-decoration: none; color: var(--merged); background: var(--soft); }
.pr-merged { color: var(--merged); } .pr-open { color: var(--go); } .pr-failing { color: var(--bad); } .pr-pending { color: var(--warn); }
.pr-draft { color: var(--muted); } .pr-closed { color: var(--bad); text-decoration: line-through; }
.prs { display: flex; flex-wrap: wrap; gap: 5px; margin-top: 4px; }
.tile { display: flex; align-items: flex-start; gap: 12px; width: 100%; margin: 8px 0; padding: 12px 14px; text-align: left; font: inherit; color: inherit; background: var(--card); border: 1px solid var(--line); border-radius: 14px; }
.tile .avatar { margin-top: 6px; }
.tile-body { display: flex; flex-direction: column; gap: 3px; flex: 1; min-width: 0; }
.tile-top { display: flex; align-items: baseline; gap: 8px; }
.tile-name { flex: 1; min-width: 0; font-weight: 700; font-size: 16px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.tile-count { flex: none; font-size: 14px; color: var(--muted); }
.tile-task { font-size: 14px; color: var(--muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.tile-line { display: flex; align-items: center; gap: 8px; font-size: 13px; }
.back { margin: 8px 0 2px; }
.result-bot { margin: 10px 2px 0; font-size: 12px; color: var(--muted); }
`

export function webBoardManifest(token: string): string {
  return JSON.stringify({
    name: 'Borca Board',
    short_name: 'Borca',
    description: 'Read-only view of the Borca Workspace board',
    // iOS and Android home-screen apps keep their own cookies; the token in start_url signs them in.
    start_url: `/?token=${encodeURIComponent(token)}`,
    scope: '/',
    display: 'standalone',
    background_color: WEB_BOARD_THEME,
    theme_color: WEB_BOARD_THEME,
    icons: [
      { src: '/icon-192.png', sizes: '192x192', type: 'image/png' },
      { src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any maskable' },
      { src: '/icon.svg', sizes: 'any', type: 'image/svg+xml' }
    ]
  })
}

/** Three board columns with cards, as fractions of the icon: [x0, x1, y0, y1, colour]. */
const ICON_BLOCKS: [number, number, number, number, [number, number, number]][] = [
  [0.2, 0.37, 0.22, 0.42, [56, 189, 248]],
  [0.2, 0.37, 0.46, 0.62, [56, 189, 248]],
  [0.415, 0.585, 0.22, 0.36, [245, 158, 11]],
  [0.415, 0.585, 0.4, 0.56, [245, 158, 11]],
  [0.415, 0.585, 0.6, 0.78, [245, 158, 11]],
  [0.63, 0.8, 0.22, 0.48, [52, 211, 153]]
]
const BG: [number, number, number] = [15, 23, 42]

const hex = ([r, g, b]: [number, number, number]): string =>
  `#${[r, g, b].map((n) => n.toString(16).padStart(2, '0')).join('')}`

export const WEB_BOARD_ICON_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">
<rect width="100" height="100" rx="20" fill="${hex(BG)}"/>
${ICON_BLOCKS.map(
  ([x0, x1, y0, y1, c]) =>
    `<rect x="${x0 * 100}" y="${y0 * 100}" width="${((x1 - x0) * 100).toFixed(1)}" height="${((y1 - y0) * 100).toFixed(1)}" rx="3" fill="${hex(c)}"/>`
).join('\n')}
</svg>
`

const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let n = 0; n < 256; n += 1) {
    let c = n
    for (let k = 0; k < 8; k += 1) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    }
    table[n] = c >>> 0
  }
  return table
})()

function crc32(data: Buffer): number {
  let c = 0xffffffff
  for (const byte of data) {
    c = CRC_TABLE[(c ^ byte) & 0xff]! ^ (c >>> 8)
  }
  return (c ^ 0xffffffff) >>> 0
}

function chunk(type: string, data: Buffer): Buffer {
  const length = Buffer.alloc(4)
  length.writeUInt32BE(data.length)
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data])
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(body))
  return Buffer.concat([length, body, crc])
}

const pngCache = new Map<number, Buffer>()

/** The board icon as an opaque RGB PNG (iOS rounds the corners itself). */
export function webBoardIconPng(size: number): Buffer {
  const cached = pngCache.get(size)
  if (cached) {
    return cached
  }
  const rowBytes = size * 3 + 1
  const raw = Buffer.alloc(rowBytes * size)
  for (let y = 0; y < size; y += 1) {
    raw[y * rowBytes] = 0
    for (let x = 0; x < size; x += 1) {
      const fx = (x + 0.5) / size
      const fy = (y + 0.5) / size
      const block = ICON_BLOCKS.find(
        ([x0, x1, y0, y1]) => fx >= x0 && fx < x1 && fy >= y0 && fy < y1
      )
      const [r, g, b] = block ? block[4] : BG
      const at = y * rowBytes + 1 + x * 3
      raw[at] = r
      raw[at + 1] = g
      raw[at + 2] = b
    }
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(size, 0)
  header.writeUInt32BE(size, 4)
  header[8] = 8 // bit depth
  header[9] = 2 // colour type: RGB
  const png = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0))
  ])
  pngCache.set(size, png)
  return png
}
