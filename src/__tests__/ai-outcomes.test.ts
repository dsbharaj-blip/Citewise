import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SOURCES } from '../data/sources'
import { answerQuestion } from '../lib/answer'
import { runAiConnectivityTest } from '../lib/ai-provider'
import { summarizeAiEvaluation } from '../lib/evaluation'
import type { Chunk, Corpus, DocumentRecord } from '../lib/types'

const providerMocks = vi.hoisted(() => ({
  createGateway: vi.fn(),
  generateText: vi.fn(),
  ingestCorpus: vi.fn(),
}))

vi.mock('ai', async (importOriginal) => {
  const actual = await importOriginal<typeof import('ai')>()
  return { ...actual, createGateway: providerMocks.createGateway, generateText: providerMocks.generateText }
})
vi.mock('@/src/lib/ingest', () => ({ ingestCorpus: providerMocks.ingestCorpus }))

const sourceText = 'Asset allocation is the mix of stocks, bonds, and cash. Diversification means spreading money among investments to reduce risk. This sentence adds enough context for a stable retrieval fixture.'
const testChunk: Chunk = {
  chunkId: 'S1-01',
  sourceId: 'S1',
  headingPath: ['Asset allocation'],
  text: sourceText,
  wordCount: sourceText.split(/\s+/).length,
}
const testDocument: DocumentRecord = {
  ...SOURCES[0],
  retrievedAt: '2026-01-01T00:00:00.000Z',
  wordCount: testChunk.wordCount,
  status: 'ok',
  contentHash: 'fixture-hash',
  text: sourceText,
}
const noiseChunks: Chunk[] = Array.from({ length: 12 }, (_, index) => ({ chunkId: `S2-${index + 1}`, sourceId: 'S2', headingPath: ['Other topic'], text: `Interest rates and inflation can affect different investments in example ${index}.`, wordCount: 12 }))
const corpus: Corpus = { documents: [testDocument], chunks: [testChunk, ...noiseChunks], corpusVersion: 'fixture-version' }
const validClaim = {
  claim: 'Asset allocation includes stocks, bonds, and cash.',
  chunkId: testChunk.chunkId,
  quote: 'Asset allocation is the mix of stocks, bonds, and cash.',
}
const answeredOutput = { status: 'answered' as const, claims: [validClaim] }

function makeProviderError(status: number) {
  return Object.assign(new Error('private provider response must not be returned'), { statusCode: status })
}

beforeEach(() => {
  vi.stubEnv('AI_GATEWAY_API_KEY', 'test-key')
  vi.stubEnv('VERCEL_OIDC_TOKEN', '')
  vi.stubEnv('LLM_MODEL', '')
  providerMocks.createGateway.mockReset()
  providerMocks.generateText.mockReset()
  providerMocks.ingestCorpus.mockReset()
  providerMocks.createGateway.mockImplementation((options?: { apiKey?: string }) => (modelId: string) => ({ modelId, options }))
  providerMocks.ingestCorpus.mockResolvedValue(corpus)
  providerMocks.generateText.mockResolvedValue({ output: answeredOutput, text: 'OK' })
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

describe('Grounded AI outcomes', () => {
  it('runs the configured model through an explicitly keyed Gateway', async () => {
    vi.stubEnv('LLM_MODEL', 'test/provider-model')
    const response = await answerQuestion('What is asset allocation?', 'ai')
    expect(response.aiOutcome).toMatchObject({ ran: true, answerSource: 'ai', reasonCode: null, claimsReceived: 1, claimsAccepted: 1, claimsRejected: 0 })
    expect(response.mode).toBe('ai')
    expect(providerMocks.createGateway).toHaveBeenCalledWith({ apiKey: 'test-key' })
    expect(providerMocks.generateText.mock.calls[0][0].model).toMatchObject({ modelId: 'test/provider-model' })
    expect(JSON.stringify(response)).not.toContain('test-key')
  })

  it.each([401, 403])('returns a sanitized provider reason for HTTP %i', async (status) => {
    providerMocks.generateText.mockRejectedValue(makeProviderError(status))
    const response = await answerQuestion('What is asset allocation?', 'ai')
    expect(response.aiOutcome).toMatchObject({ ran: true, answerSource: 'extractive', reasonCode: 'ai_provider_error', httpStatus: status })
    expect(response.reason).toBe(`AI provider returned HTTP ${status}`)
    expect(JSON.stringify(response)).not.toContain('private provider response')
  })

  it('returns a sanitized provider reason for HTTP 429', async () => {
    providerMocks.generateText.mockRejectedValue(makeProviderError(429))
    const response = await answerQuestion('What is asset allocation?', 'ai')
    expect(response.aiOutcome).toMatchObject({ reasonCode: 'ai_provider_error', httpStatus: 429, answerSource: 'extractive' })
  })

  it('classifies provider timeouts and invalid structured output', async () => {
    providerMocks.generateText.mockRejectedValue(Object.assign(new Error('deadline'), { name: 'TimeoutError' }))
    const timedOut = await answerQuestion('What is asset allocation?', 'ai')
    expect(timedOut.aiOutcome?.reasonCode).toBe('ai_timeout')

    providerMocks.generateText.mockRejectedValue(Object.assign(new Error('malformed response'), { name: 'AI_NoObjectGeneratedError' }))
    const invalid = await answerQuestion('What is asset allocation?', 'ai')
    expect(invalid.aiOutcome?.reasonCode).toBe('ai_invalid_output')
  })

  it.each([
    { ...validClaim, quote: 'A sentence absent from the source chunk.' },
    { ...validClaim, chunkId: 'S1-99' },
    { ...validClaim, claim: 'Asset allocation is 99% cash.' },
  ])('reports exact claim rejection reasons', async (claim) => {
    providerMocks.generateText.mockResolvedValue({ output: { status: 'answered', claims: [claim] }, text: '' })
    const response = await answerQuestion('What is asset allocation?', 'ai')
    const rejection = claim.chunkId !== testChunk.chunkId ? 'chunk_not_retrieved' : claim.quote !== validClaim.quote ? 'quote_not_found' : 'number_mismatch'
    expect(response.aiOutcome).toMatchObject({
      ran: true,
      answerSource: 'ai',
      reasonCode: 'ai_claims_rejected',
      claimsReceived: 1,
      claimsAccepted: 0,
      claimsRejected: 1,
      rejectedByReason: { quote_not_found: Number(rejection === 'quote_not_found'), chunk_not_retrieved: Number(rejection === 'chunk_not_retrieved'), number_mismatch: Number(rejection === 'number_mismatch') },
    })
    expect(response.reason).toContain(`${rejection}: 1`)
  })

  it('recognizes a correct model abstention without substituting an extractive answer', async () => {
    providerMocks.generateText.mockResolvedValue({ output: { status: 'not_covered', claims: [] }, text: '' })
    const response = await answerQuestion('What is asset allocation?', 'ai')
    expect(response.status).toBe('not_covered')
    expect(response.aiOutcome).toMatchObject({ ran: true, answerSource: 'ai', reasonCode: 'ai_not_covered', claimsReceived: 0, claimsAccepted: 0, claimsRejected: 0 })
    expect(response.mode).toBe('ai')
  })

  it('uses Vercel OIDC credentials when the explicit key is absent', async () => {
    vi.stubEnv('AI_GATEWAY_API_KEY', '')
    vi.stubEnv('VERCEL_OIDC_TOKEN', 'oidc-test')
    const response = await answerQuestion('What is asset allocation?', 'ai')
    expect(response.aiOutcome?.answerSource).toBe('ai')
    expect(providerMocks.createGateway).toHaveBeenCalledWith()
  })

  it('does not call the provider when neither credential source is present', async () => {
    vi.stubEnv('AI_GATEWAY_API_KEY', '   ')
    vi.stubEnv('VERCEL_OIDC_TOKEN', '')
    const response = await answerQuestion('What is asset allocation?', 'ai')
    expect(response.aiOutcome).toMatchObject({ ran: false, answerSource: 'extractive', reasonCode: 'ai_unavailable_no_credentials' })
    expect(response.reason).toBe('No AI credentials configured')
    expect(providerMocks.generateText).not.toHaveBeenCalled()
    expect(summarizeAiEvaluation([{ response, score: { pass: true } }])).toMatchObject({ aiProducedAnswers: 0, accuracy: { passed: 0, total: 0, percent: null }, fallbacks: 1, fallbacksByReason: { ai_unavailable_no_credentials: 1 } })
  })

  it('reports connectivity metadata without exposing credentials', async () => {
    const result = await runAiConnectivityTest()
    expect(result).toMatchObject({ credentialsPresent: true, modelId: 'openai/gpt-4.1-mini', httpStatusClass: '2xx', reasonCode: null })
    expect(result.notActuallyCalled).toBe(true)
    expect(result.success).toBe(false)
    expect(JSON.stringify(result)).not.toContain('test-key')
    expect(providerMocks.generateText.mock.calls.at(-1)?.[0].prompt).toBe('Reply with exactly: OK')
  })
})
