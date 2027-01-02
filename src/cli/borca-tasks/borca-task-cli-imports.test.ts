import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * The CLI ships as plain Node (tsc output), not through Vite. A runtime import that reaches a
 * Vite-only `?inline` asset (the bundled bot icons) or Electron would only fail in the built CLI,
 * never in vitest, so walk the runtime import graph of `orca borca-task` and check it.
 */

const SRC = resolve(__dirname, '../..')
const ENTRY = join(__dirname, 'borca-task-cli.ts')
// `import type …` and `export type …` are erased; every other import loads at run time.
const IMPORT = /^\s*(?:import|export)\s+(?!type\b)(?:[^'"]*?\sfrom\s+)?['"]([^'"]+)['"]/gm

function resolveSpecifier(from: string, spec: string): string | null {
  const base = spec.startsWith('#shared/')
    ? join(SRC, 'shared', spec.slice('#shared/'.length))
    : spec.startsWith('.')
      ? resolve(dirname(from), spec)
      : null
  if (!base) {
    return null
  }
  const candidates = [base, `${base.replace(/\.js$/, '')}.ts`, `${base}.ts`, join(base, 'index.ts')]
  return candidates.find((c) => c.endsWith('.ts') && existsSync(c)) ?? null
}

function runtimeGraph(entry: string): { files: Set<string>; specifiers: Set<string> } {
  const files = new Set<string>()
  const specifiers = new Set<string>()
  const queue = [entry]
  while (queue.length > 0) {
    const file = queue.pop()!
    if (files.has(file)) {
      continue
    }
    files.add(file)
    for (const match of readFileSync(file, 'utf8').matchAll(IMPORT)) {
      const spec = match[1]!
      specifiers.add(spec)
      const next = resolveSpecifier(file, spec)
      if (next) {
        queue.push(next)
      }
    }
  }
  return { files, specifiers }
}

describe('orca borca-task runtime imports', () => {
  it('loads no Vite-only asset, no bot icon module and no Electron', () => {
    const { files, specifiers } = runtimeGraph(ENTRY)
    expect(files.size).toBeGreaterThan(5)
    const rel = [...files].map((f) => f.slice(SRC.length + 1))
    // The icon-free avatar core and the Bots registry are fine; the icons are not.
    expect(rel.filter((f) => /task-stages-bot-avatar(?:-images)?\.ts$/.test(f))).toEqual([])
    expect(
      [...specifiers].filter(
        (s) => s.includes('?') || s === 'electron' || s.startsWith('electron/')
      )
    ).toEqual([])
    expect(rel.some((f) => f.startsWith('main/'))).toBe(false)
  })
})
