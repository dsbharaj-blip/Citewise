import { generateGroundedAnswer, getAiModelId, getProviderName } from './ai-provider'
import { QuestionSchema } from './validation'
import { EVAL_QUESTIONS } from '@/src/data/eval-questions'
import { sourceById } from '@/src/data/sources'
import { NOT_COVERED_NOTE, RETRIEVAL_MODE } from './config'
import { ingestCorpus } from './ingest'
import { bm25, retrieve, terms, type RetrievalMode, type RetrievalResult } from './retrieve'
import { recordServerError } from './http'
import { inspectClaims } from './verify'
import { recordAiFailure } from './ai-diagnostics'
import type { AiClaimRejectionReason, AiOutcome, AnswerResponse, Chunk, Mode } from './types'

export { QuestionSchema }
const sentencePattern = /[^.!?]+[.!?]+(?:\s+|$)|[^.!?]+$/g
function extractive(question: string, chunks: Chunk[]) {
  const asksForQuestionList = /\bwhat questions?\b/i.test(question) && /\bask/i.test(question)
  const asksForRiskTypes = /\btypes? of risk\b/i.test(question)
  const candidates = chunks.flatMap((chunk) => {
    const headings = [...chunk.text.matchAll(/^#{1,3}\s+([^\n]+)\n/gm)]
    if (!headings.length) return [...chunk.text.matchAll(sentencePattern)].map((match) => ({ text: match[0].trim(), heading: chunk.headingPath.at(-1) ?? '', chunk }))
    const sections: Array<{ heading: string; content: string }> = []
    if ((headings[0].index ?? 0) > 0) sections.push({ heading: chunk.headingPath[0] ?? '', content: chunk.text.slice(0, headings[0].index) })
    headings.forEach((match, index) => sections.push({ heading: match[1].trim(), content: chunk.text.slice((match.index ?? 0) + match[0].length, headings[index + 1]?.index ?? chunk.text.length) }))
    return sections.flatMap((section) => [...section.content.matchAll(sentencePattern)].map((match) => ({ text: match[0].trim(), heading: section.heading, chunk })))
  }).filter((item) => item.text.split(/\s+/).length >= 6 && !/^#{1,3}\s/.test(item.text))
  const riskHeadings = asksForRiskTypes ? candidates.map((item) => item.heading).filter((heading) => /\brisk\b/i.test(heading)).join(' ') : ''
  const rankingQuestion = asksForQuestionList
    ? `${question.replace(/\b(?:what|questions?|does|the|sec|suggest|asking|ask)\b/gi, ' ')} question`
    : `${question} ${riskHeadings}`
  const rankedChunks = bm25(rankingQuestion, candidates.map((item, index) => ({ ...item.chunk, chunkId: `${item.chunk.chunkId}::${index}`, text: `${item.text}${asksForQuestionList && /\?\s*$/.test(item.text) ? ' question' : ''}`, wordCount: item.text.split(/\s+/).filter(Boolean).length })), candidates.length)
  const ranked = rankedChunks.filter((candidate) => candidate.score > 0).map((candidate) => {
    const index = Number(candidate.chunkId.slice(candidate.chunkId.lastIndexOf('::') + 2))
    return { ...candidates[index], score: candidate.score }
  })
  const preferred: typeof ranked = []
  if (asksForQuestionList) {
    const questions = ranked.filter((item) => /\?\s*$/.test(item.text))
    const topicTerms = terms(question).filter((term) => !['question', 'ask', 'suggest', 'sec'].includes(term))
    const coverage = (item: typeof ranked[number]) => topicTerms.filter((term) => terms(sourceById(item.chunk.sourceId)?.title ?? '').includes(term)).length
    const bestCoverage = Math.max(0, ...questions.map(coverage))
    preferred.push(...questions.filter((item) => coverage(item) === bestCoverage))
  }
  if (asksForRiskTypes) {
    const headings = new Set<string>()
    for (const item of ranked) {
      const key = item.heading.toLowerCase()
      if (!/\brisk\b/i.test(item.heading) || !terms(item.heading).some((term) => term !== 'risk') || headings.has(key)) continue
      headings.add(key)
      preferred.push(item)
    }
    const diversification = ranked.find((item) => /\bdiversification\b/i.test(item.text) && /\bspread(?:ing)?\b/i.test(item.text))
    if (diversification) preferred.push(diversification)
  }
  const preferredRiskHeadings = new Set(preferred.filter((item) => /\brisk\b/i.test(item.heading)).map((item) => item.heading.toLowerCase()))
  const rankedTail = asksForRiskTypes ? ranked.filter((item) => !preferredRiskHeadings.has(item.heading.toLowerCase())) : ranked
  const seen = new Set<string>()
  const selected = [...preferred, ...rankedTail].filter((item) => {
    const normalized = item.text.toLowerCase().replace(/\s+/g, ' ').trim()
    if (seen.has(normalized)) return false
    seen.add(normalized)
    return true
  }).slice(0, asksForQuestionList ? 12 : 6)
  const riskTerms = new Set(terms(riskHeadings))
  return selected.map(({ text, heading, chunk }) => {
    const label = asksForRiskTypes && heading && terms(heading).some((term) => riskTerms.has(term) && !terms(text).includes(term))
    return { text: label ? `${heading}: ${text}` : text, chunkId: chunk.chunkId, quote: text }
  })
}
const rejectionReasons: AiClaimRejectionReason[] = ['quote_not_found', 'chunk_not_retrieved', 'number_mismatch']
function emptyRejectionCounts(): Record<AiClaimRejectionReason, number> { return { quote_not_found: 0, chunk_not_retrieved: 0, number_mismatch: 0 } }
function formatAiReason(outcome: AiOutcome) {
  switch (outcome.reasonCode) {
    case 'ai_ok': return undefined
    case 'ai_unavailable_no_credentials': return outcome.providerName === 'google' ? 'AI is off: GOOGLE_GENERATIVE_AI_API_KEY is not set on the server' : 'AI is off: AI_GATEWAY_API_KEY is not set on the server'
    case 'ai_provider_unavailable': return `AI model busy after ${outcome.retries} retries`
    case 'ai_rate_limited': return `AI model rate limited after ${outcome.retries} retries`
    case 'ai_provider_error': return `AI provider returned HTTP ${outcome.httpStatus ?? 'error'}: ${outcome.safeReason ?? 'provider request failed'}`
    case 'ai_timeout': return 'AI request timed out'
    case 'ai_invalid_output': return 'AI returned invalid output after one retry'
    case 'ai_claims_rejected': return `AI claims rejected: ${outcome.claimsReceived} received, ${outcome.claimsAccepted} accepted, ${outcome.claimsRejected} rejected (${rejectionReasons.map((reason) => `${reason}: ${outcome.rejectedByReason[reason]}`).join(', ')})`
    case 'ai_not_covered': return 'AI determined that the retrieved excerpts do not cover this question'
    default: return undefined
  }
}
function buildResponse(input: { status: 'answered' | 'not_covered'; mode: Mode; claims: Array<{ text: string; chunkId: string; quote: string }>; chunks: Chunk[]; retrieval: { topScore: number; queryCoverage: number; chunkIds: string[]; retrievalMode?: RetrievalMode }; corpusVersion: string; latencyMs: number; reason?: string; fallback?: boolean; aiOutcome?: AiOutcome }): AnswerResponse {
  const unique = new Map<string, number>()
  const citations = input.claims.flatMap((claim) => {
    const chunk = input.chunks.find((item) => item.chunkId === claim.chunkId)
    const source = chunk && sourceById(chunk.sourceId)
    if (!chunk || !source) return []
    const key = `${chunk.chunkId}:${claim.quote}`
    if (!unique.has(key)) unique.set(key, unique.size + 1)
    return [{ id: unique.get(key)!, sourceId: chunk.sourceId, sourceTitle: source.title, url: source.url, retrievedAt: '', chunkId: chunk.chunkId, headingPath: chunk.headingPath, quote: claim.quote }]
  })
  const answerClaims = input.claims.map((claim) => ({ text: claim.text, citationIds: [unique.get(`${claim.chunkId}:${claim.quote}`)!].filter(Boolean) }))
  const corpusChunks = input.chunks
  const closestPassages = input.status === 'not_covered' ? corpusChunks.slice(0, 3).map((chunk) => ({ chunkId: chunk.chunkId, headingPath: chunk.headingPath, text: chunk.text.slice(0, 320), sourceTitle: sourceById(chunk.sourceId)?.title ?? chunk.sourceId })) : undefined
  return { status: input.status, mode: input.mode, answerClaims, citations, closestPassages, retrieval: input.retrieval, corpusVersion: input.corpusVersion, latencyMs: input.latencyMs, reason: input.reason, note: input.reason === 'out_of_scope' ? NOT_COVERED_NOTE : undefined, verification: input.mode === 'ai' && !input.fallback ? `${input.aiOutcome?.claimsAccepted ?? input.claims.length} of ${input.aiOutcome?.claimsReceived ?? input.claims.length} claims verified against source text` : undefined, aiOutcome: input.aiOutcome }
}
export async function answerQuestion(rawQuestion: unknown, requestedMode: Mode = 'extractive', retrievalMode?: RetrievalMode): Promise<AnswerResponse> {
  const started = Date.now()
  const question = QuestionSchema.parse(rawQuestion)
  const corpus = await ingestCorpus()
  const selectedRetrievalMode = retrievalMode ?? RETRIEVAL_MODE
  let found: RetrievalResult
  try {
    found = await retrieve(question, corpus.chunks, selectedRetrievalMode, corpus.corpusVersion)
  } catch {
    if (selectedRetrievalMode !== 'vector') throw new Error('BM25 retrieval failed')
    recordServerError('/api/ask', 502, 'Vector embedding retrieval failed; BM25 fallback used')
    found = await retrieve(question, corpus.chunks, 'bm25', corpus.corpusVersion)
  }
  const asksForRiskTypes = /\btypes? of risk\b/i.test(question)
  const riskSourceChunks = asksForRiskTypes ? corpus.chunks.filter((chunk) => /\brisk\b/i.test(sourceById(chunk.sourceId)?.title ?? '')) : []
  const contextChunks = asksForRiskTypes ? [...new Map([...found.top, ...bm25(question, riskSourceChunks, riskSourceChunks.length)].map((chunk) => [chunk.chunkId, chunk])).values()] : found.top
  const outOfScope = /\b(should i (buy|invest)|which (fund|stock|bond) should i|current (price|value)|today'?s price|forecast|predict|will .* (rise|fall|return)|price of .* stock|contribution limit in canada)\b/i.test(question)
  const mode: Mode = requestedMode === 'ai' ? 'ai' : 'extractive'
  if (!found.covered || outOfScope) {
    const aiOutcome: AiOutcome | undefined = mode === 'ai' ? { ran: false, answerSource: 'abstain_gate', reasonCode: null, providerName: getProviderName(), modelId: getAiModelId(), retries: 0, claimsReceived: 0, claimsAccepted: 0, claimsRejected: 0, rejectedByReason: emptyRejectionCounts() } : undefined
    return buildResponse({ status: 'not_covered', mode, claims: [], chunks: contextChunks, retrieval: { topScore: found.topScore, queryCoverage: found.queryCoverage, chunkIds: contextChunks.map((chunk) => chunk.chunkId), retrievalMode: found.mode }, corpusVersion: corpus.corpusVersion, latencyMs: Date.now() - started, reason: outOfScope ? 'out_of_scope' : 'low_relevance', aiOutcome })
  }
  if (mode === 'ai') {
    const generated = await generateGroundedAnswer(question, contextChunks)
    if (!generated.ok) {
      if (generated.reasonCode !== 'ai_unavailable_no_credentials') recordAiFailure('generation', generated.retries, generated.reasonCode, generated.httpStatus)
      const aiOutcome: AiOutcome = {
        ran: generated.aiRan,
        answerSource: 'extractive',
        reasonCode: generated.reasonCode,
        providerName: generated.providerName,
        modelId: generated.modelId,
        retries: generated.retries,
        claimsReceived: 0,
        claimsAccepted: 0,
        claimsRejected: 0,
        rejectedByReason: emptyRejectionCounts(),
        ...(generated.httpStatus ? { httpStatus: generated.httpStatus } : {}),
        ...(generated.safeReason ? { safeReason: generated.safeReason } : {}),
      }
      const claims = extractive(question, contextChunks).slice(0, 4)
      const response = buildResponse({ status: claims.length ? 'answered' : 'not_covered', mode: 'ai', claims, chunks: contextChunks, retrieval: { topScore: found.topScore, queryCoverage: found.queryCoverage, chunkIds: contextChunks.map((chunk) => chunk.chunkId), retrievalMode: found.mode }, corpusVersion: corpus.corpusVersion, latencyMs: Date.now() - started, fallback: true, reason: `${formatAiReason(aiOutcome)}. Showing verified extracts.`, aiOutcome })
      response.citations = response.citations.map((citation) => ({ ...citation, retrievedAt: corpus.documents.find((doc) => doc.id === citation.sourceId)?.retrievedAt ?? '' }))
      return response
    }

    const inspected = inspectClaims(generated.output.claims, contextChunks)
    if (generated.output.status === 'answered' && generated.output.claims.length === 0) {
      const failureOutcome: AiOutcome = { ran: true, answerSource: 'extractive', reasonCode: 'ai_invalid_output', providerName: generated.providerName, modelId: generated.modelId, retries: generated.retries, claimsReceived: 0, claimsAccepted: 0, claimsRejected: 0, rejectedByReason: emptyRejectionCounts() }
      const claims = extractive(question, contextChunks).slice(0, 4)
      const response = buildResponse({ status: claims.length ? 'answered' : 'not_covered', mode: 'ai', claims, chunks: contextChunks, retrieval: { topScore: found.topScore, queryCoverage: found.queryCoverage, chunkIds: contextChunks.map((chunk) => chunk.chunkId), retrievalMode: found.mode }, corpusVersion: corpus.corpusVersion, latencyMs: Date.now() - started, fallback: true, reason: `${formatAiReason(failureOutcome)}. Showing verified extracts.`, aiOutcome: failureOutcome })
      response.citations = response.citations.map((citation) => ({ ...citation, retrievedAt: corpus.documents.find((doc) => doc.id === citation.sourceId)?.retrievedAt ?? '' }))
      return response
    }

    const rejectedByReason = emptyRejectionCounts()
    for (const rejected of inspected.rejected) rejectedByReason[rejected.reason] += 1
    const rejectedClaims = inspected.rejected.length > 0
    const aiOutcome: AiOutcome = {
      ran: true,
      answerSource: rejectedClaims ? 'extractive' : 'ai',
      reasonCode: rejectedClaims ? 'ai_claims_rejected' : generated.output.status === 'not_covered' ? 'ai_not_covered' : 'ai_ok',
      providerName: generated.providerName,
      modelId: generated.modelId,
      retries: generated.retries,
      claimsReceived: generated.output.claims.length,
      claimsAccepted: inspected.accepted.length,
      claimsRejected: inspected.rejected.length,
      rejectedByReason,
    }
    if (rejectedClaims) {
      const claims = extractive(question, contextChunks).slice(0, 4)
      const response = buildResponse({ status: claims.length ? 'answered' : 'not_covered', mode: 'ai', claims, chunks: contextChunks, retrieval: { topScore: found.topScore, queryCoverage: found.queryCoverage, chunkIds: contextChunks.map((chunk) => chunk.chunkId), retrievalMode: found.mode }, corpusVersion: corpus.corpusVersion, latencyMs: Date.now() - started, fallback: true, reason: `${formatAiReason(aiOutcome)}. Showing verified extracts.`, aiOutcome })
      response.citations = response.citations.map((citation) => ({ ...citation, retrievedAt: corpus.documents.find((doc) => doc.id === citation.sourceId)?.retrievedAt ?? '' }))
      return response
    }
    const claims = inspected.accepted.map((claim) => ({ text: claim.claim, chunkId: claim.chunkId, quote: claim.quote }))
    const chunksById = new Map(contextChunks.map((chunk) => [chunk.chunkId, chunk]))
    const finalStatus = generated.output.status === 'answered' && claims.length ? 'answered' : 'not_covered'
    const withDates = claims.map((claim) => ({ ...claim, date: corpus.documents.find((doc) => doc.id === chunksById.get(claim.chunkId)?.sourceId)?.retrievedAt ?? '' }))
    const response = buildResponse({ status: finalStatus, mode: 'ai', claims: withDates, chunks: contextChunks, retrieval: { topScore: found.topScore, queryCoverage: found.queryCoverage, chunkIds: contextChunks.map((chunk) => chunk.chunkId), retrievalMode: found.mode }, corpusVersion: corpus.corpusVersion, latencyMs: Date.now() - started, reason: formatAiReason(aiOutcome), aiOutcome })
    response.citations = response.citations.map((citation) => ({ ...citation, retrievedAt: corpus.documents.find((doc) => doc.id === citation.sourceId)?.retrievedAt ?? '' }))
    return response
  }
  const claims = extractive(question, contextChunks).map((claim) => ({ ...claim, text: claim.text }))
  const response = buildResponse({ status: claims.length ? 'answered' : 'not_covered', mode: 'extractive', claims, chunks: contextChunks, retrieval: { topScore: found.topScore, queryCoverage: found.queryCoverage, chunkIds: contextChunks.map((chunk) => chunk.chunkId), retrievalMode: found.mode }, corpusVersion: corpus.corpusVersion, latencyMs: Date.now() - started })
  response.citations = response.citations.map((citation) => ({ ...citation, retrievedAt: corpus.documents.find((doc) => doc.id === citation.sourceId)?.retrievedAt ?? '' }))
  return response
}
export { EVAL_QUESTIONS }
