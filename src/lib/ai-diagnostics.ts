import { recordServerError } from './http'

export type AiFailureStage = 'generation' | 'claim_verification'
export type AiFailureCategory =
  | 'authentication'
  | 'authorization'
  | 'rate_limited'
  | 'timeout'
  | 'network'
  | 'provider_unavailable'
  | 'provider_request'
  | 'invalid_output'
  | 'unknown'

type AiErrorDetails = {
  name?: unknown
  code?: unknown
  status?: unknown
  statusCode?: unknown
}

export function classifyAiFailure(error: unknown): AiFailureCategory {
  if (!error || typeof error !== 'object') return 'unknown'

  const details = error as AiErrorDetails
  const status = typeof details.statusCode === 'number'
    ? details.statusCode
    : typeof details.status === 'number'
      ? details.status
      : undefined

  if (status === 401) return 'authentication'
  if (status === 403) return 'authorization'
  if (status === 429) return 'rate_limited'
  if (status === 408 || status === 504) return 'timeout'
  if (status !== undefined && status >= 500) return 'provider_unavailable'

  if (details.name === 'AbortError' || details.name === 'TimeoutError' || details.code === 'ETIMEDOUT' || details.code === 'ESOCKETTIMEDOUT') return 'timeout'
  if (details.code === 'ECONNRESET' || details.code === 'ENOTFOUND' || details.code === 'ECONNREFUSED') return 'network'
  if (details.name === 'NoObjectGeneratedError' || details.name === 'AI_NoObjectGeneratedError' || details.name === 'JSONParseError' || details.name === 'AI_JSONParseError') return 'invalid_output'
  if (details.name === 'APICallError' || details.name === 'AI_APICallError') return 'provider_request'

  return 'unknown'
}

export function recordAiFailure(stage: AiFailureStage, attempt: number, error: unknown) {
  const category = classifyAiFailure(error)
  recordServerError('/api/ask', 502, `Grounded AI ${stage} failure (${category}), attempt ${attempt} of 2`)
  console.error('[Grounded AI failure]', { stage, category, attempt, totalAttempts: 2 })
}
