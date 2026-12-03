import { createGoogleGenerativeAI } from '@ai-sdk/google'
import { createGateway, generateText, Output } from 'ai'
import { AI_SYSTEM_PROMPT, DEFAULT_MODEL } from './config'
import type { z } from 'zod'
import { classifyAiFailure, getProviderHttpStatus } from './ai-diagnostics'
import { ModelAnswerSchema } from './verify'
import type { AiConnectivityResult, AiReasonCode, Chunk } from './types'

export const AI_REQUEST_TIMEOUT_MS = 15_000
export const AI_CONNECTIVITY_TIMEOUT_MS = 10_000
export const AI_RETRY_DELAYS_MS = [1_000, 3_000, 7_000] as const
export const AI_TOTAL_TIMEOUT_MS = 20_000
const CONNECTIVITY_PROMPT = 'Reply with exactly: OK'

type ProviderName = 'google' | 'gateway'
type ProviderModel = ReturnType<ReturnType<typeof createGoogleGenerativeAI>> | ReturnType<ReturnType<typeof createGateway>>
export type AiModelConfiguration = { model: ProviderModel; providerName: ProviderName; modelId: string }
export type GeneratedAnswer = {
  ok: true
  aiRan: true
  output: z.infer<typeof ModelAnswerSchema>
  providerName: ProviderName
  modelId: string
  retries: number
} | {
  ok: false
  aiRan: boolean
  reasonCode: AiReasonCode
  httpStatus?: number
  providerName: ProviderName
  modelId: string
  retries: number
  safeReason?: string
}

export function getProviderName(): ProviderName {
  return process.env.LLM_PROVIDER?.trim().toLowerCase() === 'google' ? 'google' : 'gateway'
}

export function getAiModelId() {
  return process.env.LLM_MODEL?.trim() || DEFAULT_MODEL
}

export function getFallbackModelId() {
  return process.env.LLM_FALLBACK_MODEL?.trim() || undefined
}

export function hasAiCredentials() {
  if (getProviderName() === 'google') return Boolean(process.env.GOOGLE_GENERATIVE_AI_API_KEY?.trim())
  return Boolean(process.env.AI_GATEWAY_API_KEY?.trim() || process.env.VERCEL_OIDC_TOKEN?.trim())
}

export function getAiProviderConfiguration(modelId = getAiModelId()): AiModelConfiguration {
  const providerName = getProviderName()
  if (providerName === 'google') {
    const apiKey = process.env.GOOGLE_GENERATIVE_AI_API_KEY?.trim()
    const provider = createGoogleGenerativeAI({ apiKey })
    return { model: provider(modelId), providerName, modelId }
  }
  const apiKey = process.env.AI_GATEWAY_API_KEY?.trim()
  const gateway = apiKey ? createGateway({ apiKey }) : createGateway()
  return { model: gateway(modelId), providerName, modelId }
}

function timeoutSignal(timeoutMs: number) {
  const controller = new AbortController()
  let timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    controller.abort()
  }, Math.max(1, timeoutMs))
  return { signal: controller.signal, didTimeOut: () => timedOut, clear: () => clearTimeout(timer) }
}

function promptFor(question: string, chunks: Chunk[]) {
  return `Question: ${question}\n\nExcerpts:\n${chunks.map((chunk) => `[${chunk.chunkId}] ${chunk.headingPath.join(' > ')}: ${chunk.text}`).join('\n\n')}`
}

function isRetryableStatus(status?: number) {
  return status === 429 || status === 503
}

function retryAfterMs(error: unknown) {
  if (!error || typeof error !== 'object') return undefined
  const details = error as { responseHeaders?: Headers | Record<string, string>; headers?: Headers | Record<string, string>; cause?: unknown }
  const headers = details.responseHeaders ?? details.headers
  let value: string | null | undefined
  if (headers && typeof (headers as Headers).get === 'function') value = (headers as Headers).get('retry-after')
  else if (headers && typeof headers === 'object') value = Object.entries(headers).find(([name]) => name.toLowerCase() === 'retry-after')?.[1]
  if (value) {
    const seconds = Number(value)
    if (Number.isFinite(seconds)) return Math.max(0, seconds * 1_000)
    const date = Date.parse(value)
    if (Number.isFinite(date)) return Math.max(0, date - Date.now())
  }
  if (details.cause && details.cause !== error) return retryAfterMs(details.cause)
  return undefined
}

function safeProviderReason(status?: number) {
  if (status === 400) return 'provider rejected request'
  if (status === 401) return 'credentials were not accepted'
  if (status === 403) return 'key not permitted'
  if (status === 404) return 'model not found'
  return 'provider request failed'
}

function classifyFailure(error: unknown, didTimeOut: boolean): { reasonCode: AiReasonCode; httpStatus?: number; safeReason?: string } {
  const httpStatus = getProviderHttpStatus(error)
  if (didTimeOut || classifyAiFailure(error) === 'ai_timeout') return { reasonCode: 'ai_timeout', ...(httpStatus ? { httpStatus } : {}) }
  if (classifyAiFailure(error) === 'ai_invalid_output') return { reasonCode: 'ai_invalid_output', ...(httpStatus ? { httpStatus } : {}) }
  if (httpStatus === 429) return { reasonCode: 'ai_rate_limited', httpStatus }
  if (httpStatus === 503) return { reasonCode: 'ai_provider_unavailable', httpStatus }
  if (httpStatus) return { reasonCode: 'ai_provider_error', httpStatus, safeReason: safeProviderReason(httpStatus) }
  return { reasonCode: 'ai_provider_error', safeReason: 'provider request failed' }
}

type ProviderFailure = { reasonCode: AiReasonCode; httpStatus?: number; safeReason?: string }
type AttemptResult = { ok: true; output: z.infer<typeof ModelAnswerSchema> } | { ok: false; failure: ProviderFailure; error?: unknown }

async function generateOnce(modelId: string, question: string, chunks: Chunk[], timeoutMs: number): Promise<AttemptResult> {
  const timeout = timeoutSignal(timeoutMs)
  try {
    const result = await generateText({
      model: getAiProviderConfiguration(modelId).model,
      output: Output.object({ schema: ModelAnswerSchema }),
      temperature: 0,
      system: AI_SYSTEM_PROMPT,
      prompt: promptFor(question, chunks),
      maxRetries: 0,
      abortSignal: timeout.signal,
    })
    const parsed = ModelAnswerSchema.safeParse(result.output)
    if (!parsed.success) return { ok: false as const, failure: { reasonCode: 'ai_invalid_output' as const, httpStatus: undefined, safeReason: undefined } }
    return { ok: true as const, output: parsed.data }
  } catch (error) {
    return { ok: false as const, failure: classifyFailure(error, timeout.didTimeOut()), error }
  } finally {
    timeout.clear()
  }
}

const sleep = (durationMs: number) => new Promise((resolve) => setTimeout(resolve, durationMs))

export async function generateGroundedAnswer(question: string, chunks: Chunk[], timeoutMs = AI_TOTAL_TIMEOUT_MS): Promise<GeneratedAnswer> {
  const providerName = getProviderName()
  const primaryModelId = getAiModelId()
  if (!hasAiCredentials()) return { ok: false, aiRan: false, reasonCode: 'ai_unavailable_no_credentials', providerName, modelId: primaryModelId, retries: 0 }

  const started = Date.now()
  const totalBudgetMs = Math.min(timeoutMs, AI_TOTAL_TIMEOUT_MS)
  const fallbackConfigured = Boolean(getFallbackModelId())
  const primaryBudgetMs = totalBudgetMs - (fallbackConfigured ? Math.min(7_000, totalBudgetMs) : 0)
  let retries = 0
  let lastFailure: Extract<Awaited<ReturnType<typeof generateOnce>>, { ok: false }> | null = null
  let invalidOutputRetried = false
  let modelId = primaryModelId
  let fallbackAttempted = false
  while (Date.now() - started < primaryBudgetMs) {
    const remaining = primaryBudgetMs - (Date.now() - started)
    const attempt = await generateOnce(modelId, question, chunks, Math.min(AI_REQUEST_TIMEOUT_MS, remaining))
    if (attempt.ok) return { ok: true, aiRan: true, output: attempt.output, providerName, modelId, retries }
    lastFailure = attempt
    if (modelId !== primaryModelId) break
    if (attempt.failure.reasonCode === 'ai_invalid_output' && !invalidOutputRetried) {
      invalidOutputRetried = true
      retries += 1
      continue
    }
    const status = attempt.failure.httpStatus
    if (isRetryableStatus(status) && retries < AI_RETRY_DELAYS_MS.length && modelId === primaryModelId) {
      const delay = Math.min(retryAfterMs(attempt.error) ?? AI_RETRY_DELAYS_MS[retries] + Math.floor(Math.random() * 251), Math.max(0, primaryBudgetMs - (Date.now() - started)))
      if (Date.now() - started + delay >= primaryBudgetMs) break
      retries += 1
      await sleep(delay)
      continue
    }
    if (isRetryableStatus(status) && modelId === primaryModelId && !fallbackAttempted && getFallbackModelId()) {
      const fallback = getFallbackModelId()
      if (fallback && Date.now() - started < Math.min(timeoutMs, AI_TOTAL_TIMEOUT_MS)) {
        modelId = fallback
        fallbackAttempted = true
        continue
      }
    }
    break
  }

  if (lastFailure?.failure.reasonCode === 'ai_provider_unavailable' || lastFailure?.failure.reasonCode === 'ai_rate_limited' || lastFailure?.failure.reasonCode === 'ai_timeout') {
    const fallback = getFallbackModelId()
    if (!fallbackAttempted && fallback && Date.now() - started < totalBudgetMs) {
      modelId = fallback
      fallbackAttempted = true
      const attempt = await generateOnce(modelId, question, chunks, Math.min(AI_REQUEST_TIMEOUT_MS, totalBudgetMs - (Date.now() - started)))
      if (attempt.ok) return { ok: true, aiRan: true, output: attempt.output, providerName, modelId, retries }
      lastFailure = attempt
    }
  }
  const failure = lastFailure?.failure ?? { reasonCode: 'ai_timeout' as const }
  return {
    ok: false,
    aiRan: true,
    reasonCode: failure.reasonCode,
    providerName,
    modelId,
    retries,
    ...(failure.httpStatus ? { httpStatus: failure.httpStatus } : {}),
    ...(failure.safeReason ? { safeReason: failure.safeReason } : {}),
  }
}

export async function runAiConnectivityTest(): Promise<AiConnectivityResult> {
  const modelId = getAiModelId()
  const providerName = getProviderName()
  const credentialsPresent = hasAiCredentials()
  const startedAt = Date.now()
  if (!credentialsPresent) {
    return { credentialsPresent: false, providerName, modelId, httpStatusClass: null, httpStatus: null, latencyMs: Date.now() - startedAt, reasonCode: 'ai_unavailable_no_credentials', notActuallyCalled: true, success: false }
  }
  const timeout = timeoutSignal(AI_CONNECTIVITY_TIMEOUT_MS)
  let httpStatus: number | null = null
  let reasonCode: AiReasonCode | null = null
  let success = false
  try {
    const result = await generateText({ model: getAiProviderConfiguration(modelId).model, prompt: CONNECTIVITY_PROMPT, abortSignal: timeout.signal })
    httpStatus = 200
    success = Boolean(result.text.trim())
    if (!success) reasonCode = 'ai_invalid_output'
  } catch (error) {
    const failure = classifyFailure(error, timeout.didTimeOut())
    reasonCode = failure.reasonCode
    httpStatus = failure.httpStatus ?? null
  } finally {
    timeout.clear()
  }
  const latencyMs = Date.now() - startedAt
  const notActuallyCalled = false
  return { credentialsPresent, providerName, modelId, httpStatusClass: httpStatus ? `${Math.floor(httpStatus / 100)}xx` : null, httpStatus, latencyMs, reasonCode, notActuallyCalled, success }
}
