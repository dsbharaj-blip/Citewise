import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
vi.mock('server-only', () => ({}))
import { SOURCES } from '../data/sources'
import { answerQuestion } from '../lib/answer'
import { generateGroundedAnswer, runAiConnectivityTest } from '../lib/ai-provider'
import { summarizeAiEvaluation } from '../lib/evaluation'
import type { Chunk, Corpus, DocumentRecord } from '../lib/types'
import { getServerErrors, recordServerError, sanitizedErrorResponse } from '../lib/http'

const providerMocks = vi.hoisted(() => ({
  createGateway: vi.fn(),
  createGoogleGenerativeAI: vi.fn(),
  generateText: vi.fn(),
  ingestCorpus: vi.fn(),
  embedMany: vi.fn(),
}))

vi.mock('ai', async (importOriginal) => {
  const actual = await importOriginal<typeof import('ai')>()
  return { ...actual, createGateway: providerMocks.createGateway, generateText: providerMocks.generateText, embedMany: providerMocks.embedMany }
})
vi.mock('@ai-sdk/google', () => ({ createGoogleGenerativeAI: providerMocks.createGoogleGenerativeAI }))
vi.mock('@/src/lib/ingest', () => ({ ingestCorpus: providerMocks.ingestCorpus }))

const sourceText = 'Asset allocation is the mix of stocks, bonds, and cash. Diversification means spreading money among investments to reduce risk. This sentence adds enough context for a stable retrieval fixture.'
const testChunk: Chunk = { chunkId: 'S1-01', sourceId: 'S1', headingPath: ['Asset allocation'], text: sourceText, wordCount: sourceText.split(/\s+/).length }
const testDocument: DocumentRecord = { ...SOURCES[0], retrievedAt: '2026-01-01T00:00:00.000Z', wordCount: testChunk.wordCount, status: 'ok', contentHash: 'fixture-hash', text: sourceText }
const noiseChunks: Chunk[] = Array.from({ length: 12 }, (_, index) => ({ chunkId: `S2-${index + 1}`, sourceId: 'S2', headingPath: ['Other topic'], text: `Interest rates and inflation can affect different investments in example ${index}.`, wordCount: 12 }))
const corpus: Corpus = { documents: [testDocument], chunks: [testChunk, ...noiseChunks], corpusVersion: 'fixture-version' }
const validClaim = { claim: 'Asset allocation includes stocks, bonds, and cash.', chunkId: testChunk.chunkId, quote: 'Asset allocation is the mix of stocks, bonds, and cash.' }
const answeredOutput = { status: 'answered' as const, claims: [validClaim] }

function makeProviderError(status: number, message = 'private provider response must not be returned', headers?: Record<string, string>) {
  return Object.assign(new Error(message), { statusCode: status, ...(headers ? { responseHeaders: headers } : {}) })
}
function setOutput(output: unknown) { providerMocks.generateText.mockResolvedValue({ output, text: 'OK' }) }
async function answerWithFakeTimers(question = 'What is asset allocation?') {
  vi.useFakeTimers()
  const pending = answerQuestion(question, 'ai')
  await vi.runAllTimersAsync()
  const answer = await pending
  vi.useRealTimers()
  return answer
}

beforeEach(() => {
  vi.stubEnv('LLM_PROVIDER', 'gateway')
  vi.stubEnv('AI_GATEWAY_API_KEY', 'gateway-test-key')
  vi.stubEnv('VERCEL_OIDC_TOKEN', '')
  vi.stubEnv('GOOGLE_GENERATIVE_AI_API_KEY', '')
  vi.stubEnv('LLM_MODEL', '')
  vi.stubEnv('LLM_FALLBACK_MODEL', '')
  providerMocks.createGateway.mockReset()
  providerMocks.createGoogleGenerativeAI.mockReset()
  providerMocks.generateText.mockReset()
  providerMocks.ingestCorpus.mockReset()
  providerMocks.embedMany.mockReset().mockRejectedValue(new Error('private embedding provider failure'))
  providerMocks.createGateway.mockImplementation((options?: { apiKey?: string }) => (modelId: string) => ({ providerName: 'gateway', modelId, options }))
  providerMocks.createGoogleGenerativeAI.mockImplementation((options?: { apiKey?: string }) => Object.assign((modelId: string) => ({ providerName: 'google', modelId, options }), { embedding: (modelId: string) => ({ providerName: 'google.embedding', modelId, options }) }))
  providerMocks.ingestCorpus.mockResolvedValue(corpus)
  setOutput(answeredOutput)
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

describe('Grounded AI provider outcomes', () => {
  it('records a sanitized embedding provider failure and falls back to verified BM25 extracts', async () => {
    vi.stubEnv('LLM_PROVIDER', 'google')
    vi.stubEnv('GOOGLE_GENERATIVE_AI_API_KEY', 'test-embedding-key')
    const errorsBefore = getServerErrors().length
    const response = await answerQuestion('What is asset allocation?', 'extractive', 'vector')
    expect(providerMocks.embedMany).toHaveBeenCalledOnce()
    expect(response.status).toBe('answered')
    expect(response.retrieval.retrievalMode).toBe('bm25')
    expect(response.citations.every((citation) => testChunk.text.includes(citation.quote))).toBe(true)
    expect(getServerErrors().slice(errorsBefore).at(-1)?.message).toContain('Vector embedding retrieval failed; BM25 fallback used')
    expect(JSON.stringify(response)).not.toContain('private embedding provider failure')
  })

  it('uses verified BM25 extracts when the configured provider cannot embed', async () => {
    const response = await answerQuestion('What is asset allocation?', 'extractive', 'vector')
    expect(response.status).toBe('answered')
    expect(response.retrieval.retrievalMode).toBe('bm25')
    expect(response.citations.length).toBeGreaterThan(0)
    expect(response.citations.every((citation) => testChunk.text.includes(citation.quote))).toBe(true)
  })

  it('keeps the existing Vercel AI Gateway path when provider is unset', async () => {
    vi.stubEnv('LLM_PROVIDER', '')
    vi.stubEnv('LLM_MODEL', 'test/provider-model')
    const response = await answerQuestion('What is asset allocation?', 'ai')
    expect(response.aiOutcome).toMatchObject({ ran: true, answerSource: 'ai', reasonCode: 'ai_ok', providerName: 'gateway', modelId: 'test/provider-model', claimsReceived: 1, claimsAccepted: 1, claimsRejected: 0 })
    expect(providerMocks.createGateway).toHaveBeenCalledWith({ apiKey: 'gateway-test-key' })
    expect(JSON.stringify(response)).not.toContain('gateway-test-key')
  })

  it('uses Google Gemini with the server key and plain configured model id', async () => {
    vi.stubEnv('LLM_PROVIDER', 'google')
    vi.stubEnv('GOOGLE_GENERATIVE_AI_API_KEY', 'gemini-server-secret')
    vi.stubEnv('LLM_MODEL', 'gemini-3.5-flash-lite')
    const response = await answerQuestion('What is asset allocation?', 'ai')
    expect(response.aiOutcome).toMatchObject({ providerName: 'google', modelId: 'gemini-3.5-flash-lite', reasonCode: 'ai_ok', answerSource: 'ai' })
    expect(providerMocks.createGoogleGenerativeAI).toHaveBeenCalledWith({ apiKey: 'gemini-server-secret' })
    expect(JSON.stringify(response)).not.toContain('gemini-server-secret')
  })

  it('falls back immediately when the selected provider key is missing', async () => {
    vi.stubEnv('LLM_PROVIDER', 'google')
    vi.stubEnv('GOOGLE_GENERATIVE_AI_API_KEY', '   ')
    const response = await answerQuestion('What is asset allocation?', 'ai')
    expect(response.aiOutcome).toMatchObject({ ran: false, answerSource: 'extractive', reasonCode: 'ai_unavailable_no_credentials', providerName: 'google' })
    expect(response.reason).toBe('AI is off: GOOGLE_GENERATIVE_AI_API_KEY is not set on the server. Showing verified extracts.')
    expect(providerMocks.generateText).not.toHaveBeenCalled()
  })

  it('retries one 503 and succeeds', async () => {
    providerMocks.generateText.mockRejectedValueOnce(makeProviderError(503)).mockResolvedValueOnce({ output: answeredOutput })
    const response = await answerWithFakeTimers()
    expect(response.aiOutcome).toMatchObject({ answerSource: 'ai', reasonCode: 'ai_ok', retries: 1, modelId: 'openai/gpt-4.1-mini' })
    expect(providerMocks.generateText).toHaveBeenCalledTimes(2)
  })

  it('uses the configured fallback model after three 503 retries', async () => {
    vi.stubEnv('LLM_FALLBACK_MODEL', 'provider/backup-model')
    providerMocks.generateText.mockRejectedValueOnce(makeProviderError(503)).mockRejectedValueOnce(makeProviderError(503)).mockRejectedValueOnce(makeProviderError(503)).mockRejectedValueOnce(makeProviderError(503)).mockResolvedValueOnce({ output: answeredOutput })
    const response = await answerWithFakeTimers()
    expect(response.aiOutcome).toMatchObject({ answerSource: 'ai', reasonCode: 'ai_ok', retries: 3, modelId: 'provider/backup-model' })
    expect(providerMocks.generateText).toHaveBeenCalledTimes(5)
  })

  it('unwraps Google SDK retry errors so an exhausted 503 reaches the fallback model', async () => {
    vi.stubEnv('LLM_PROVIDER', 'google')
    vi.stubEnv('GOOGLE_GENERATIVE_AI_API_KEY', 'gemini-server-secret')
    vi.stubEnv('LLM_MODEL', 'gemini-3.8-flash')
    vi.stubEnv('LLM_FALLBACK_MODEL', 'gemini-3.5-flash-lite')
    const retryError = () => Object.assign(new Error('provider retries exhausted'), {
      name: 'AI_RetryError',
      lastError: makeProviderError(503),
      errors: [makeProviderError(503)],
    })
    providerMocks.generateText.mockRejectedValueOnce(retryError()).mockRejectedValueOnce(retryError()).mockRejectedValueOnce(retryError()).mockRejectedValueOnce(retryError()).mockResolvedValueOnce({ output: answeredOutput })
    const response = await answerWithFakeTimers()
    expect(response.aiOutcome).toMatchObject({ answerSource: 'ai', reasonCode: 'ai_ok', retries: 3, providerName: 'google', modelId: 'gemini-3.5-flash-lite' })
    expect(providerMocks.createGoogleGenerativeAI).toHaveBeenCalledWith({ apiKey: 'gemini-server-secret' })
    expect(providerMocks.generateText).toHaveBeenNthCalledWith(1, expect.objectContaining({ maxRetries: 0 }))
    expect(providerMocks.generateText).toHaveBeenCalledTimes(5)
    expect(JSON.stringify(response)).not.toContain('gemini-server-secret')
  })

  it('uses the configured fallback model after a primary request timeout', async () => {
    vi.stubEnv('LLM_FALLBACK_MODEL', 'provider/backup-model')
    providerMocks.generateText.mockRejectedValueOnce(Object.assign(new Error('primary timed out'), { name: 'TimeoutError' })).mockResolvedValueOnce({ output: answeredOutput })
    const response = await answerQuestion('What is asset allocation?', 'ai')
    expect(response.aiOutcome).toMatchObject({ answerSource: 'ai', reasonCode: 'ai_ok', retries: 0, modelId: 'provider/backup-model' })
    expect(providerMocks.generateText).toHaveBeenCalledTimes(2)
  })

  it('makes exactly one attempt with the fallback model', async () => {
    vi.stubEnv('LLM_FALLBACK_MODEL', 'provider/backup-model')
    providerMocks.generateText.mockRejectedValueOnce(makeProviderError(503)).mockRejectedValueOnce(makeProviderError(503)).mockRejectedValueOnce(makeProviderError(503)).mockRejectedValueOnce(makeProviderError(503)).mockResolvedValueOnce({ output: { invalid: true } })
    const response = await answerWithFakeTimers()
    expect(response.aiOutcome).toMatchObject({ answerSource: 'extractive', reasonCode: 'ai_invalid_output', retries: 3, modelId: 'provider/backup-model' })
    expect(providerMocks.generateText).toHaveBeenCalledTimes(5)
  })

  it('returns verified extracts after repeated 503 responses without a fallback model', async () => {
    providerMocks.generateText.mockRejectedValue(makeProviderError(503))
    const response = await answerWithFakeTimers()
    expect(response.aiOutcome).toMatchObject({ answerSource: 'extractive', reasonCode: 'ai_provider_unavailable', retries: 3, httpStatus: 503 })
    expect(response.reason).toBe('AI model busy after 3 retries. Showing verified extracts.')
    expect(providerMocks.generateText).toHaveBeenCalledTimes(4)
    expect(summarizeAiEvaluation([{ response, score: { pass: true } }])).toMatchObject({ aiProducedAnswers: 0, fallbacksByReason: { ai_provider_unavailable: 1 } })
  })

  it('honors a Retry-After header for a 429 and then succeeds', async () => {
    providerMocks.generateText.mockRejectedValueOnce(makeProviderError(429, 'private provider error', { 'Retry-After': '0' })).mockResolvedValueOnce({ output: answeredOutput })
    const response = await answerWithFakeTimers()
    expect(response.aiOutcome).toMatchObject({ answerSource: 'ai', retries: 1 })
    expect(providerMocks.generateText).toHaveBeenCalledTimes(2)
  })

  it.each([400, 401, 403, 404])('does not retry HTTP %i', async (status) => {
    providerMocks.generateText.mockRejectedValue(makeProviderError(status, 'secret raw error'))
    const response = await answerQuestion('What is asset allocation?', 'ai')
    expect(response.aiOutcome).toMatchObject({ answerSource: 'extractive', reasonCode: 'ai_provider_error', httpStatus: status, retries: 0 })
    expect(response.reason).toContain(({400:'provider rejected request',401:'credentials were not accepted',403:'key not permitted',404:'model not found'} as Record<number,string>)[status])
    expect(providerMocks.generateText).toHaveBeenCalledTimes(1)
    expect(JSON.stringify(response)).not.toContain('secret raw error')
  })

  it('does not retry a provider timeout', async () => {
    providerMocks.generateText.mockRejectedValue(Object.assign(new Error('deadline'), { name: 'TimeoutError' }))
    const response = await answerQuestion('What is asset allocation?', 'ai')
    expect(response.aiOutcome).toMatchObject({ reasonCode: 'ai_timeout', answerSource: 'extractive', retries: 0 })
    expect(providerMocks.generateText).toHaveBeenCalledTimes(1)
  })

  it('retries invalid structured output exactly once', async () => {
    providerMocks.generateText.mockResolvedValueOnce({ output: { status: 'unexpected', claims: [] } }).mockResolvedValueOnce({ output: answeredOutput })
    const response = await answerQuestion('What is asset allocation?', 'ai')
    expect(response.aiOutcome).toMatchObject({ answerSource: 'ai', reasonCode: 'ai_ok', retries: 1 })
    expect(providerMocks.generateText).toHaveBeenCalledTimes(2)
  })

  it.each([
    { ...validClaim, quote: 'A sentence absent from the source chunk.' },
    { ...validClaim, chunkId: 'S1-99' },
    { ...validClaim, claim: 'Asset allocation is 99% cash.' },
  ])('rejects claims failing quote, chunk, and numeric checks and uses extracts', async (claim) => {
    setOutput({ status: 'answered', claims: [claim] })
    const response = await answerQuestion('What is asset allocation?', 'ai')
    const rejection = claim.chunkId !== testChunk.chunkId ? 'chunk_not_retrieved' : claim.quote !== validClaim.quote ? 'quote_not_found' : 'number_mismatch'
    expect(response.aiOutcome).toMatchObject({ answerSource: 'extractive', reasonCode: 'ai_claims_rejected', claimsReceived: 1, claimsAccepted: 0, claimsRejected: 1, rejectedByReason: { [rejection]: 1 } })
    expect(response.reason).toContain(`${rejection}: 1`)
    expect(response.reason).toContain('Showing verified extracts.')
  })

  it('recognizes correct model abstention as an AI-produced result', async () => {
    setOutput({ status: 'not_covered', claims: [] })
    const response = await answerQuestion('What is asset allocation?', 'ai')
    expect(response.status).toBe('not_covered')
    expect(response.aiOutcome).toMatchObject({ answerSource: 'ai', reasonCode: 'ai_not_covered', claimsReceived: 0, claimsAccepted: 0, claimsRejected: 0 })
  })

  it('reports connectivity provider metadata without exposing credentials', async () => {
    vi.stubEnv('LLM_PROVIDER', 'google')
    vi.stubEnv('GOOGLE_GENERATIVE_AI_API_KEY', 'gemini-server-secret')
    vi.stubEnv('LLM_MODEL', 'gemini-3.5-flash-lite')
    providerMocks.generateText.mockResolvedValue({ text: 'OK' })
    const result = await runAiConnectivityTest()
    expect(result).toMatchObject({ credentialsPresent: true, providerName: 'google', modelId: 'gemini-3.5-flash-lite', httpStatusClass: '2xx', reasonCode: null })
    expect(result.notActuallyCalled).toBe(false)
    expect(JSON.stringify(result)).not.toContain('gemini-server-secret')
    expect(providerMocks.generateText.mock.calls.at(-1)?.[0].prompt).toBe('Reply with exactly: OK')
  })

  it('never returns thrown provider error messages or credential values', async () => {
    const secret = 'unique-gemini-api-secret-value'
    vi.stubEnv('LLM_PROVIDER', 'google')
    vi.stubEnv('GOOGLE_GENERATIVE_AI_API_KEY', secret)
    providerMocks.generateText.mockRejectedValue(makeProviderError(403, `provider rejected key ${secret}`))
    const answer = await answerQuestion('What is asset allocation?', 'ai')
    const generated = await generateGroundedAnswer('What is asset allocation?', [testChunk])
    expect(JSON.stringify(answer)).not.toContain(secret)
    expect(JSON.stringify(generated)).not.toContain(secret)
    expect(answer.reason).not.toContain('provider rejected key')
    expect(generated.ok).toBe(false)
    recordServerError('/api/test', 500, `unexpected error ${secret}`)
    const recorded = getServerErrors().at(-1)
    expect(recorded?.message).not.toContain(secret)
    const routeResponse = sanitizedErrorResponse(new Error(secret), '/api/test')
    expect(await routeResponse.text()).not.toContain(secret)
  })
})
