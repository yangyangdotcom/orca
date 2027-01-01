import { describe, expect, it, vi } from 'vitest'
import { startHeldPromptPane } from '../../runtime/terminal/input/held-agent-prompt-pane.test-support'
import { BorcaSendGuard } from './borca-send-guard'
import { createOrcaTerminalPort } from './borca-terminal-port-orca'
import { fakeRow } from './borca-terminal-port.test-support'

const RULE = '─'.repeat(80)
const claude = (text: string): string =>
  `\x1b[?2004h\x1b[2J\x1b[H● Ready.\r\n${RULE}\r\n❯ ${text}\x1b7\r\n${RULE}\r\n  ? for shortcuts\x1b8`
const PTY = 'pty-claude'

/** Borca's port and guard against Orca's real prompt writer for Claude: paste, then Enter. */
async function claudePane(afterWrite: (data: string, record: (data: string) => void) => void) {
  const pane = await startHeldPromptPane({
    agent: 'claude',
    idleScreen: claude(''),
    afterPaste: `${claude('Carry out the task.')}\x1b[?25h`,
    onEnter: () => claude('')
  })
  const { runtime } = pane
  const facts = runtime.parts.records.terminalRunFacts
  const record = (data: string): void => facts.recordInput(PTY, 'driving', data)
  const inner = runtime.parts.ptyHost.ptyController!
  // As Orca's PTY controller does (runtime-pty-write.ts): record the input, then write it.
  runtime.parts.ptyHost.setPtyController({
    ...inner,
    write: (ptyId, data, inputKind) => {
      facts.recordInput(ptyId, inputKind, data)
      const written = inner.write(ptyId, data, inputKind)
      afterWrite(data, record)
      return written
    }
  })
  const port = createOrcaTerminalPort({
    runtime: () => runtime,
    agentRows: { getStatusSnapshotForPane: () => [], subscribeEnrichedStatus: () => () => {} }
  })
  const row = fakeRow(1)
  const guard = new BorcaSendGuard(row, port.lastInputAt(PTY), {
    row: () => row,
    lastInputAt: () => port.lastInputAt(PTY),
    typedInput: () => port.typedInput(PTY)
  })
  const send = () =>
    port.send(pane.handle, 'Carry out the task.', () => {
      const why = guard.check()
      if (why) {
        throw new Error(why)
      }
    })
  return { pane, guard, send }
}

async function onPlatform(platform: NodeJS.Platform, run: () => Promise<void>): Promise<void> {
  const real = process.platform
  Object.defineProperty(process, 'platform', { value: platform })
  try {
    await run()
  } finally {
    Object.defineProperty(process, 'platform', { value: real })
  }
}

describe.each(['linux', 'win32'] as const)(
  "Borca's send through Orca's writer on %s",
  (platform) => {
    it('is checked before the paste and again before Enter, and presses Enter', () =>
      onPlatform(platform, async () => {
        const { pane, guard, send } = await claudePane(() => {})
        // Without hooks nobody reports Claude's turn, so the send waits on it; the writes are the test.
        const sent = send().catch(() => {})
        try {
          await vi.waitFor(() => expect(pane.writes).toHaveLength(2), { timeout: 10_000 })
          expect(guard.checks).toBe(2)
          expect(guard.passed).toBe(2)
          expect(pane.writes[0]).toContain('Carry out the task.')
          expect(pane.writes[1]).toBe('\r')
        } finally {
          await pane.exit()
          await sent
        }
      }))

    it('keeps Enter back when a person types after the paste', () =>
      onPlatform(platform, async () => {
        const { pane, guard, send } = await claudePane((data, record) => {
          if (data.includes('Carry out the task.')) {
            record('x')
          }
        })
        try {
          await expect(send()).rejects.toThrow('after the text was typed')
          expect(guard.checks).toBe(2)
          expect(pane.writes).toHaveLength(1)
          expect(pane.writes[0]).toContain('Carry out the task.')
        } finally {
          await pane.exit()
        }
      }))
  }
)
