import { asPlainRecord } from '#shared/validation/plain-record'

/** Text output of `orca borca-task` (--json prints the API objects unchanged). */

type Obj = Record<string, unknown>
const obj = (v: unknown): Obj => asPlainRecord(v) ?? {}
const s = (v: unknown): string =>
  typeof v === 'string' ? v : v === null || v === undefined ? '' : String(v)

/** "ZHY-241 [open/build] @mayou r3 Align brade results" (+ details with full=true). */
export function formatTask(value: unknown, full = false): string {
  const t = obj(value)
  const stage = t.state === 'open' ? `${s(t.state)}/${s(t.stage)}` : s(t.state)
  const line = `${s(t.id)} [${stage}] @${s(t.ownerBot)} r${s(t.revision)} ${s(t.title)}`
  if (!full) {
    return line
  }
  const out = [line]
  const needsYou = obj(t.needsYou)
  if (needsYou.question) {
    out.push(`needs you: ${s(needsYou.question)}`)
  }
  if (Array.isArray(t.aliases) && t.aliases.length > 0) {
    out.push(`aliases: ${t.aliases.map(s).join(', ')}`)
  }
  if (t.pinned === true) {
    out.push('pinned')
  }
  for (const pr of Array.isArray(t.prs) ? t.prs : []) {
    out.push(`pr: ${s(obj(pr).url)}`)
  }
  for (const link of Array.isArray(t.links) ? t.links : []) {
    const l = obj(link)
    out.push(
      `herdr: ${s(l.machine)}/${s(l.terminal)} space ${s(l.space)}${l.tab ? ` tab ${s(l.tab)}` : ''}${l.role ? ` (${s(l.role)})` : ''}`
    )
  }
  if (s(t.description).trim() !== '') {
    out.push('', s(t.description))
  }
  const notes = Array.isArray(t.notes) ? t.notes : []
  for (const note of notes.slice(-5)) {
    const n = obj(note)
    out.push('', `note ${s(n.at)} ${s(n.by)}:`, s(n.text))
  }
  if (t.closingSummary) {
    out.push('', `summary: ${s(t.closingSummary)}`)
  }
  return out.join('\n')
}

export function formatTaskList(value: unknown): string {
  const tasks = Array.isArray(value) ? value : []
  return tasks.length === 0 ? '(no tasks)' : tasks.map((t) => formatTask(t)).join('\n')
}

export function formatEvents(value: unknown): string {
  const events = Array.isArray(value) ? value : []
  return events
    .map((e) => {
      const o = obj(e)
      return `#${s(o.seq)} ${s(o.at)} ${s(o.actor)} ${s(o.type)} r${s(o.revision)} ${JSON.stringify(o.detail ?? {})}`
    })
    .join('\n')
}

export function formatImportReport(value: unknown): string {
  const r = obj(value)
  const lines = [
    `${r.dryRun ? 'DRY RUN (nothing written)' : 'imported'}: project ${s(r.project)}, workspace ${s(r.workspace)}`,
    `total ${s(r.total)}: open ${s(r.open)}, done ${s(r.done)}, cancelled ${s(r.cancelled)}, unassigned ${s(r.unassigned)}`,
    `highest key ${s(r.highestKey) || '(none)'}; next new task number ${s(r.nextNumber)}`,
    `create ${s(r.create)}, update ${s(r.update)}, unchanged ${s(r.unchanged)}, skipped ${s(r.skipped)}`
  ]
  const byBot = obj(r.byBot)
  if (Object.keys(byBot).length > 0) {
    lines.push(
      `by bot: ${Object.entries(byBot)
        .map(([k, v]) => `${k} ${s(v)}`)
        .join(', ')}`
    )
  }
  for (const renamed of Array.isArray(r.renamed) ? r.renamed : []) {
    lines.push(`renamed: ${s(obj(renamed).key)} -> ${s(obj(renamed).id)}`)
  }
  for (const bad of Array.isArray(r.invalid) ? r.invalid : []) {
    lines.push(`invalid issue #${s(obj(bad).index)}: ${s(obj(bad).reason)}`)
  }
  for (const gap of Array.isArray(r.gaps) ? r.gaps : []) {
    lines.push(`gap: ${s(gap)}`)
  }
  return lines.join('\n')
}
