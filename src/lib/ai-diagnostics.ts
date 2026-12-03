import { recordServerError } from './http'
import type { AiReasonCode } from './types'

export type AiFailureStage = 'generation' | 'claim_verification'
type AiErrorDetails = { name?: unknown; code?: unknown; status?: unknown; statusCode?: unknown; cause?: unknown }

export function getProviderHttpStatus(error: unknown): number | undefined {
  if (!error || typeof error !== 'object') return undefined
  const details = error as AiErrorDetails
  const candidate = typeof details.statusCode === 'number' ? details.statusCode : details.status
  if (typeof candidate === 'number' && Number.isInteger(candidate) && candidate >= 100 && candidate <= 599) return candidate
  if (details.cause && details.cause !== error) return getProviderHttpStatus(details.cause)
  return undefined
}

export function classifyAiFailure(error: unknown): AiReasonCode {
  if (error && typeof error === 'object') {
    const details = error as AiErrorDetails
    const status = getProviderHttpStatus(error)
    if (status === 408 || status === 504 || details.name === 'AbortError' || details.name === 'TimeoutError' || details.code === 'ETIMEDOUT' || details.code === 'ESOCKETTIMEDOUT') return 'ai_timeout'
    if (details.name === 'NoObjectGeneratedError' || details.name === 'AI_NoObjectGeneratedError' || details.name === 'JSONParseError' || details.name === 'AI_JSONParseError') return 'ai_invalid_output'
  }
  return 'ai_provider_error'
}

export function recordAiFailure(stage: AiFailureStage, attempt: number, reasonCode: AiReasonCode, httpStatus?: number) {
  const status = httpStatus ? ` HTTP ${httpStatus}` : ''
  recordServerError('/api/ask', 502, `Grounded AI ${stage} failure (${reasonCode}${status}), attempt ${attempt} of 2`)
  console.error('[Grounded AI failure]', { stage, reasonCode, ...(httpStatus ? { httpStatus } : {}), attempt, totalAttempts: 2 })
}
