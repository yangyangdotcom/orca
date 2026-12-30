import { spawn } from 'node:child_process'
import { win32 } from 'node:path'
import { isWindowsGuiExecutable } from '../external-editors/windows-gui-executable'
import type { HerdrInvocation } from './herdr-commands'

const HERDR_TAB_OUTPUT_MAX_CHARS = 20_000

/** Trims trailing blank lines and keeps only the most recent tail when over the cap. */
export function tailHerdrOutput(text: string, maxChars = HERDR_TAB_OUTPUT_MAX_CHARS): string {
  const trimmed = text
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.replace(/\s+$/, ''))
  while (trimmed.length > 0 && trimmed.at(-1) === '') {
    trimmed.pop()
  }
  const joined = trimmed.join('\n')
  return joined.length > maxChars ? joined.slice(joined.length - maxChars) : joined
}

/**
 * Console programs (ssh, scripts) keep their console hidden. windowsHide would make a GUI app's
 * first ShowWindow use SW_HIDE, so an absolute GUI .exe is launched without it.
 */
export async function shouldHideRaiseConsole(
  command: string,
  platform: NodeJS.Platform = process.platform
): Promise<boolean> {
  if (platform !== 'win32') {
    return true
  }
  // Why: a bare name is resolved by spawn, not by us, so it cannot be inspected.
  return !(win32.isAbsolute(command) && (await isWindowsGuiExecutable(command)))
}

export async function defaultRaise(invocation: HerdrInvocation): Promise<void> {
  const windowsHide = await shouldHideRaiseConsole(invocation.command)
  return new Promise((resolve, reject) => {
    // Detached and unref'd: a GUI launcher may not exit, and must never be killed by a timeout.
    const child = spawn(invocation.command, invocation.args, {
      detached: true,
      stdio: 'ignore',
      windowsHide
    })
    child.once('error', reject)
    child.once('spawn', () => {
      child.unref()
      resolve()
    })
  })
}
