/**
 * Transport facts shared by the bots' CLI and a satellite Borca talking to the central store
 * (docs/borca-task-store.md, docs/borca-rollout.md): which fetch failures prove that the request
 * never reached the other side, so that "nothing happened" is certain.
 */

/**
 * Errors that prove the request never reached Borca: no connection was made. Anything else
 * (timeout, reset, socket closed) may come after Borca received and acted on the request.
 */
const NEVER_CONNECTED = new Set([
  'ECONNREFUSED',
  'ENOTFOUND',
  'EAI_AGAIN',
  'ENETUNREACH',
  'EHOSTUNREACH',
  'EADDRNOTAVAIL',
  'UND_ERR_CONNECT_TIMEOUT',
  'ERR_INVALID_URL'
])

function errorCodes(error: unknown, depth = 0): string[] {
  if (depth > 3 || !error || typeof error !== 'object') {
    return []
  }
  const out: string[] = []
  const code = 'code' in error ? error.code : undefined
  if (typeof code === 'string') {
    out.push(code)
  }
  if (error instanceof Error) {
    out.push(...(error.message.match(/\b(?:E[A-Z]{3,}|UND_ERR_[A-Z_]+|ERR_[A-Z_]+)\b/g) ?? []))
  }
  if ('cause' in error) {
    out.push(...errorCodes(error.cause, depth + 1))
  }
  if ('errors' in error && Array.isArray(error.errors)) {
    for (const inner of error.errors) {
      out.push(...errorCodes(inner, depth + 1))
    }
  }
  return out
}

/** True only when the fetch failed before any connection to Borca existed. */
export function neverReachedBorca(error: unknown): boolean {
  const name = error && typeof error === 'object' && 'name' in error ? error.name : ''
  if (name === 'TimeoutError' || name === 'AbortError') {
    return false
  }
  // Every code found must be a "never connected" one; an unknown or missing code counts as maybe sent.
  const codes = errorCodes(error)
  return codes.length > 0 && codes.every((code) => NEVER_CONNECTED.has(code))
}
