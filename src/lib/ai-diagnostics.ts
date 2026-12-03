import { recordServerError } from './http'
import type { AiReasonCode } from './types'

export type AiFailureStage = 'generation' | 'claim_verification'
type AiErrorDetails = { name?: unknown; code?: unknown; status?: unknown; statusCode?: unknown; cause?: unknown; lastError?: unknown; errors?: unknown[] }

function findProviderHttpStatus(error: unknown, seen: Set<object>): number | undefined {
  if (!error || typeof error !== 'object' || seen.has(error)) return undefined
  seen.add(error)
  const details = error as AiErrorDetails
  const candidate = typeof details.statusCode === 'number' ? details.statusCode : details.status
  if (typeof candidate === 'number' && Number.isInteger(candidate) && candidate >= 100 && candidate <= 599) return candidate
  if (details.code === 'UNAVAILABLE') return 503
  const nestedErrors = [details.lastError, details.cause, ...(details.errors ?? [])]
  for (const nestedError of nestedErrors) {
    const status = findProviderHttpStatus(nestedError, seen)
    if (status) return status
  }
  return undefined
}

export function getProviderHttpStatus(error: unknown): number | undefined {
  return findProviderHttpStatus(error, new Set())
}

export function classifyAiFailure(error: unknown): AiReasonCode {
  if (error && typeof error === 'object') {
    const details = error as AiErrorDetails
    const status = getProviderHttpStatus(error)
    if (status === 408 || status === 504 || details.name === 'AbortError' || details.name === 'TimeoutError' || details.code === 'ETIMEDOUT' || details.code === 'ESOCKETTIMEDOUT') return 'ai_timeout'
    if (details.name === 'NoObjectGeneratedError' || details.name === 'AI_NoObjectGeneratedError' || details.name === 'JSONParseError' || details.name === 'AI_JSONParseError') return 'ai_invalid_output'
    if (status === 429) return 'ai_rate_limited'
    if (status === 503) return 'ai_provider_unavailable'
  }
  return 'ai_provider_error'
}

export function recordAiFailure(stage: AiFailureStage, attempt: number, reasonCode: AiReasonCode, httpStatus?: number) {
  const status = httpStatus ? ` HTTP ${httpStatus}` : ''
  recordServerError('/api/ask', 502, `Grounded AI ${stage} failure (${reasonCode}${status}), after ${attempt} retries`)
  console.error('[Grounded AI failure]', { stage, reasonCode, ...(httpStatus ? { httpStatus } : {}), attempt })
}
