import { createGateway, generateText, Output } from 'ai'
import { AI_SYSTEM_PROMPT, DEFAULT_MODEL } from './config'
import type { z } from 'zod'
import { classifyAiFailure, getProviderHttpStatus } from './ai-diagnostics'
import { ModelAnswerSchema } from './verify'
import type { AiConnectivityResult, AiReasonCode, Chunk } from './types'

export const AI_REQUEST_TIMEOUT_MS = 25_000
export const AI_CONNECTIVITY_TIMEOUT_MS = 10_000
const CONNECTIVITY_PROMPT = 'Reply with exactly: OK'

export type GeneratedAnswer = {
  ok: true
  aiRan: true
  output: z.infer<typeof ModelAnswerSchema>
} | {
  ok: false
  aiRan: boolean
  reasonCode: AiReasonCode
  httpStatus?: number
}

export function getAiModelId() {
  return process.env.LLM_MODEL?.trim() || DEFAULT_MODEL
}

export function hasAiCredentials() {
  return Boolean(process.env.AI_GATEWAY_API_KEY?.trim() || process.env.VERCEL_OIDC_TOKEN?.trim())
}

function getGatewayModel(modelId = getAiModelId()) {
  const apiKey = process.env.AI_GATEWAY_API_KEY?.trim()
  const gateway = apiKey ? createGateway({ apiKey }) : createGateway()
  return gateway(modelId)
}

function timeoutSignal(timeoutMs: number) {
  const controller = new AbortController()
  let timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    controller.abort()
  }, timeoutMs)
  return { signal: controller.signal, didTimeOut: () => timedOut, clear: () => clearTimeout(timer) }
}

function promptFor(question: string, chunks: Chunk[]) {
  return `Question: ${question}\n\nExcerpts:\n${chunks.map((chunk) => `[${chunk.chunkId}] ${chunk.headingPath.join(' > ')}: ${chunk.text}`).join('\n\n')}`
}

export async function generateGroundedAnswer(question: string, chunks: Chunk[], timeoutMs = AI_REQUEST_TIMEOUT_MS): Promise<GeneratedAnswer> {
  if (!hasAiCredentials()) return { ok: false, aiRan: false, reasonCode: 'ai_unavailable_no_credentials' }

  const timeout = timeoutSignal(timeoutMs)
  let callStarted = false
  try {
    const model = getGatewayModel()
    callStarted = true
    const result = await generateText({
      model,
      output: Output.object({ schema: ModelAnswerSchema }),
      temperature: 0,
      system: AI_SYSTEM_PROMPT,
      prompt: promptFor(question, chunks),
      abortSignal: timeout.signal,
    })
    const parsed = ModelAnswerSchema.safeParse(result.output)
    if (!parsed.success) return { ok: false, aiRan: true, reasonCode: 'ai_invalid_output' }
    return { ok: true, aiRan: true, output: parsed.data }
  } catch (error) {
    const reasonCode: AiReasonCode = timeout.didTimeOut() ? 'ai_timeout' : classifyAiFailure(error)
    const httpStatus = getProviderHttpStatus(error)
    return { ok: false, aiRan: callStarted, reasonCode, ...(httpStatus ? { httpStatus } : {}) }
  } finally {
    timeout.clear()
  }
}

export async function runAiConnectivityTest(): Promise<AiConnectivityResult> {
  const modelId = getAiModelId()
  const credentialsPresent = hasAiCredentials()
  const startedAt = Date.now()
  if (!credentialsPresent) {
    return {
      credentialsPresent: false,
      modelId,
      httpStatusClass: null,
      httpStatus: null,
      latencyMs: Date.now() - startedAt,
      reasonCode: 'ai_unavailable_no_credentials',
      notActuallyCalled: true,
      success: false,
    }
  }

  const timeout = timeoutSignal(AI_CONNECTIVITY_TIMEOUT_MS)
  let httpStatusClass: string | null = null
  let httpStatus: number | null = null
  let reasonCode: AiReasonCode | null = null
  let success = false
  try {
    const result = await generateText({ model: getGatewayModel(modelId), prompt: CONNECTIVITY_PROMPT, abortSignal: timeout.signal })
    httpStatusClass = '2xx'
    if (result.text.trim()) success = true
    else reasonCode = 'ai_invalid_output'
  } catch (error) {
    reasonCode = timeout.didTimeOut() ? 'ai_timeout' : classifyAiFailure(error)
    httpStatus = getProviderHttpStatus(error) ?? null
    if (httpStatus) httpStatusClass = `${Math.floor(httpStatus / 100)}xx`
  } finally {
    timeout.clear()
  }

  const latencyMs = Date.now() - startedAt
  const notActuallyCalled = latencyMs < 300
  return { credentialsPresent, modelId, httpStatusClass, httpStatus, latencyMs, reasonCode, notActuallyCalled, success: success && !notActuallyCalled }
}
