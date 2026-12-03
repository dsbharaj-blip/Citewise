import { generateObject } from 'ai'
import { QuestionSchema } from './validation'
import { EVAL_QUESTIONS } from '@/src/data/eval-questions'
import { sourceById } from '@/src/data/sources'
import { AI_SYSTEM_PROMPT, DEFAULT_MODEL, NOT_COVERED_NOTE } from './config'
import { ingestCorpus } from './ingest'
import { bm25, retrieve } from './retrieve'
import { ModelAnswerSchema, verifyClaims } from './verify'
import type { AnswerResponse, Chunk, Mode } from './types'

export { QuestionSchema }
const sentencePattern = /[^.!?]+[.!?]+(?:\s+|$)|[^.!?]+$/g
function extractive(question: string, chunks: Chunk[]) {
  const candidates = chunks.flatMap((chunk) => {
    const content = chunk.text.replace(/^#{1,3} [^\n]*\n/gm, '')
    return [...content.matchAll(sentencePattern)].map((match) => ({ text: match[0].trim(), chunk }))
  }).filter((item) => item.text.split(/\s+/).length >= 6 && !/^#{1,3}\s/.test(item.text))
  const rankedChunks = bm25(question, candidates.map((item, index) => ({ ...item.chunk, chunkId: `${item.chunk.chunkId}::${index}`, text: item.text, wordCount: item.text.split(/\s+/).filter(Boolean).length })), candidates.length)
  const ranked = rankedChunks.filter((candidate) => candidate.score > 0).slice(0, 4).map((candidate) => {
    const index = Number(candidate.chunkId.slice(candidate.chunkId.lastIndexOf('::') + 2))
    const item = candidates[index]
    return { text: item.text, chunk: item.chunk }
  })
  return ranked.map(({ text, chunk }) => ({ text, chunkId: chunk.chunkId, quote: text }))
}
function buildResponse(input: { status: 'answered' | 'not_covered'; mode: Mode; claims: Array<{ text: string; chunkId: string; quote: string }>; chunks: Chunk[]; retrieval: { topScore: number; queryCoverage: number; chunkIds: string[] }; corpusVersion: string; latencyMs: number; reason?: string; fallback?: boolean }): AnswerResponse {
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
  return { status: input.status, mode: input.mode, answerClaims, citations, closestPassages, retrieval: input.retrieval, corpusVersion: input.corpusVersion, latencyMs: input.latencyMs, reason: input.reason, note: input.reason === 'out_of_scope' ? NOT_COVERED_NOTE : undefined, verification: input.mode === 'ai' && !input.fallback ? `${input.claims.length} of ${input.claims.length} claims verified against source text` : undefined }
}
export async function answerQuestion(rawQuestion: unknown, requestedMode: Mode = 'extractive'): Promise<AnswerResponse> {
  const started = Date.now()
  const question = QuestionSchema.parse(rawQuestion)
  const corpus = await ingestCorpus()
  const found = retrieve(question, corpus.chunks)
  const outOfScope = /\b(should i (buy|invest)|which (fund|stock|bond) should i|current (price|value)|today'?s price|forecast|predict|will .* (rise|fall|return)|price of .* stock|contribution limit in canada)\b/i.test(question)
  const mode: Mode = requestedMode === 'ai' && Boolean(process.env.AI_GATEWAY_API_KEY) ? 'ai' : 'extractive'
  if (!found.covered || outOfScope) return buildResponse({ status: 'not_covered', mode, claims: [], chunks: found.top, retrieval: { topScore: found.topScore, queryCoverage: found.queryCoverage, chunkIds: found.top.map((chunk) => chunk.chunkId) }, corpusVersion: corpus.corpusVersion, latencyMs: Date.now() - started, reason: outOfScope ? 'out_of_scope' : 'low_relevance' })
  if (mode === 'ai') {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const result = await generateObject({ model: process.env.LLM_MODEL || DEFAULT_MODEL, schema: ModelAnswerSchema, temperature: 0, system: AI_SYSTEM_PROMPT, prompt: `Question: ${question}\n\nExcerpts:\n${found.top.map((chunk) => `[${chunk.chunkId}] ${chunk.headingPath.join(' > ')}: ${chunk.text}`).join('\n\n')}` })
        const verified = verifyClaims(result.object.claims, found.top)
        const chunksById = new Map(found.top.map((chunk) => [chunk.chunkId, chunk]))
        const claims = verified.map((claim) => ({ text: claim.claim, chunkId: claim.chunkId, quote: claim.quote }))
        const finalStatus = result.object.status === 'answered' && claims.length ? 'answered' : 'not_covered'
        const withDates = claims.map((claim) => ({ ...claim, date: corpus.documents.find((doc) => doc.id === chunksById.get(claim.chunkId)?.sourceId)?.retrievedAt ?? '' }))
        const response = buildResponse({ status: finalStatus, mode: 'ai', claims: withDates, chunks: found.top, retrieval: { topScore: found.topScore, queryCoverage: found.queryCoverage, chunkIds: found.top.map((chunk) => chunk.chunkId) }, corpusVersion: corpus.corpusVersion, latencyMs: Date.now() - started })
        response.citations = response.citations.map((citation) => ({ ...citation, retrievedAt: corpus.documents.find((doc) => doc.id === citation.sourceId)?.retrievedAt ?? '' }))
        return response
      } catch {
        if (!attempt) continue
      }
    }
    const claims = extractive(question, found.top).slice(0, 4).map((claim) => ({ ...claim, text: claim.text }))
    const response = buildResponse({ status: claims.length ? 'answered' : 'not_covered', mode: 'extractive', claims, chunks: found.top, retrieval: { topScore: found.topScore, queryCoverage: found.queryCoverage, chunkIds: found.top.map((chunk) => chunk.chunkId) }, corpusVersion: corpus.corpusVersion, latencyMs: Date.now() - started, fallback: true })
    response.citations = response.citations.map((citation) => ({ ...citation, retrievedAt: corpus.documents.find((doc) => doc.id === citation.sourceId)?.retrievedAt ?? '' }))
    response.reason = 'AI answer could not be verified; extractive answer shown instead.'
    return response
  }
  const claims = extractive(question, found.top).map((claim) => ({ ...claim, text: claim.text }))
  const response = buildResponse({ status: claims.length ? 'answered' : 'not_covered', mode: 'extractive', claims, chunks: found.top, retrieval: { topScore: found.topScore, queryCoverage: found.queryCoverage, chunkIds: found.top.map((chunk) => chunk.chunkId) }, corpusVersion: corpus.corpusVersion, latencyMs: Date.now() - started })
  response.citations = response.citations.map((citation) => ({ ...citation, retrievedAt: corpus.documents.find((doc) => doc.id === citation.sourceId)?.retrievedAt ?? '' }))
  return response
}
export { EVAL_QUESTIONS }
