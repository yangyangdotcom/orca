/** Claude Code permission dialogs as they appear in `hc read` text; configurable in task-stages.json. */
export const DEFAULT_PERMISSION_SCREEN_PATTERNS: readonly RegExp[] = [
  /Do you want to/i,
  /needs your permission/i,
  /^\s*❯?\s*1\.\s*Yes/im,
  /Allow .*(once|always)/i
]

const SCREEN_TAIL_LINES = 25

export function screenTail(screen: string, lines = SCREEN_TAIL_LINES): string {
  return screen.split(/\r?\n/).slice(-lines).join('\n')
}

export function screenShowsPermissionPrompt(
  screen: string,
  patterns: readonly RegExp[] = DEFAULT_PERMISSION_SCREEN_PATTERNS
): boolean {
  const tail = screenTail(screen)
  return patterns.some((pattern) => pattern.test(tail))
}

/** Last non-empty screen lines, used to spot a finished turn that asks Ben to approve a push. */
export function screenLastMessage(screen: string, maxChars = 1500): string | undefined {
  const lines = screenTail(screen, 15)
    .split('\n')
    .map((line) => line.trimEnd())
    .filter((line) => line.trim() !== '')
  const text = lines.join('\n').slice(-maxChars)
  return text === '' ? undefined : text
}
