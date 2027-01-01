import { errorMessage } from '#shared/errors/error-message'
import { neverReachedBorca } from '#shared/task-stages/task-store/task-api-transport'
import {
  STORE_ERROR_STATUS,
  TaskStoreError,
  type StoreErrorCode
} from '#shared/task-stages/task-store/task-store-types'
import { asPlainRecord } from '#shared/validation/plain-record'

/**
 * A satellite Borca's HTTP client of the central store (docs/borca-rollout.md). One request, never
 * retried here. A transport failure is CentralUnreachable, with `maybeSent` false only when no
 * connection was ever made (so "nothing was recorded" is certain).
 */

export class CentralUnreachable extends Error {
  constructor(
    message: string,
    /** The request may have reached the central store and taken effect. */
    readonly maybeSent: boolean
  ) {
    super(message)
    this.name = 'CentralUnreachable'
  }
}

export type CentralReply = { status: number; body: Record<string, unknown> }

export type CentralClientDeps = {
  url: () => string
  /** The machine token (read from taskStore.central.tokenFile); null = not readable. */
  machineToken: () => string | null
  fetch?: typeof fetch
  timeoutMs?: number
}

const KNOWN_CODES = new Set(Object.keys(STORE_ERROR_STATUS))

/** The central store's error reply as a TaskStoreError with the same code and extras. */
export function centralError(reply: CentralReply): TaskStoreError {
  const error = asPlainRecord(reply.body.error) ?? {}
  const code = typeof error.code === 'string' && KNOWN_CODES.has(error.code) ? error.code : null
  const message =
    typeof error.message === 'string'
      ? error.message
      : `the central store answered HTTP ${reply.status}`
  const { code: _c, message: _m, ...extra } = error
  return new TaskStoreError((code ?? 'unavailable') as StoreErrorCode, message, extra)
}

export class CentralClient {
  constructor(private readonly deps: CentralClientDeps) {}

  get url(): string {
    return this.deps.url()
  }

  /** A call with an explicit bearer (a bot's token being forwarded, or the machine token). */
  async call(
    method: string,
    path: string,
    options: {
      token: string
      as?: string | null
      body?: unknown
      rawBody?: string
      timeoutMs?: number
    }
  ): Promise<CentralReply> {
    const fetchImpl = this.deps.fetch ?? fetch
    const hasBody = options.body !== undefined || options.rawBody !== undefined
    let response: Response
    try {
      response = await fetchImpl(`${this.url}${path}`, {
        method,
        headers: {
          Authorization: `Bearer ${options.token}`,
          Accept: 'application/json',
          ...(options.as ? { 'X-Borca-As': options.as } : {}),
          ...(hasBody ? { 'Content-Type': 'application/json; charset=utf-8' } : {})
        },
        ...(hasBody ? { body: options.rawBody ?? JSON.stringify(options.body) } : {}),
        signal: AbortSignal.timeout(options.timeoutMs ?? this.deps.timeoutMs ?? 15_000)
      })
    } catch (error) {
      throw new CentralUnreachable(
        `the central task store at ${this.url} is not reachable (${errorMessage(error).slice(0, 200)})`,
        !neverReachedBorca(error)
      )
    }
    let parsed: unknown
    try {
      parsed = await response.json()
    } catch (error) {
      throw new CentralUnreachable(
        `the central task store at ${this.url} sent an unreadable reply (HTTP ${response.status}: ${errorMessage(error).slice(0, 120)})`,
        true
      )
    }
    return { status: response.status, body: asPlainRecord(parsed) ?? {} }
  }

  /** A /v1/machine/ call with the machine token; an error reply throws its TaskStoreError. */
  async machine(
    method: 'GET' | 'POST',
    path: string,
    options: { as?: string | null; body?: unknown } = {}
  ): Promise<Record<string, unknown>> {
    const token = this.deps.machineToken()
    if (!token) {
      throw new TaskStoreError(
        'central-unreachable',
        'this satellite has no readable machine token (taskStore.central.tokenFile); nothing was recorded'
      )
    }
    const reply = await this.call(method, path, { token, ...options })
    if (reply.status >= 400 || reply.body.ok !== true) {
      throw centralError(reply)
    }
    return reply.body
  }
}
