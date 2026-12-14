import { MIN_COVERAGE, MIN_SCORE, RETRIEVAL_MODE, VECTOR_MIN_SIMILARITY } from './config'
import { sourceById } from '@/src/data/sources'
import type { Chunk, RetrievedChunk } from './types'
import { embedRetrievalQuery, getVectorIndex, rankVectorIndex } from './vector-index'

export type RetrievalMode = 'vector' | 'bm25'
export type RetrievalResult = { top: RetrievedChunk[]; topScore: number; queryCoverage: number; covered: boolean; mode: RetrievalMode }

const STOP_WORDS = new Set('a an and are as at be but by for from how i in is it of on or that the this to was what when where which who why with you your do does did should may might can could will would have has had mean sec'.split(' '))
export function terms(value: string) {
  return value.toLowerCase().replace(/[^\p{L}\p{N}%$]+/gu, ' ').trim().split(/\s+/).filter((word) => word && !STOP_WORDS.has(word)).map((word) => {
    if (word.length > 6 && word.endsWith('ing')) {
      const root = word.slice(0, -3)
      return /([^aeiou])\1$/.test(root) && !root.endsWith('ll') ? root.slice(0, -1) : root
    }
    if (word.length > 5 && word.endsWith('ed')) return word.slice(0, -2)
    return word.length > 4 && word.endsWith('s') ? word.slice(0, -1) : word
  })
}
export function bm25(query: string, chunks: Chunk[], limit = 6): RetrievedChunk[] {
  const q = [...new Set(terms(query))]
  if (!q.length || !chunks.length) return []
  const docs = chunks.map((chunk) => terms(`${sourceById(chunk.sourceId)?.title ?? ''} ${chunk.headingPath.join(' ')} ${chunk.text}`))
  const avg = docs.reduce((sum, doc) => sum + doc.length, 0) / docs.length || 1
  const k1 = 1.5, b = 0.75
  const scored = chunks.map((chunk, index) => {
    const doc = docs[index]
    let score = 0
    for (const term of q) {
      const frequency = doc.filter((token) => token === term).length
      if (!frequency) continue
      const df = docs.filter((candidate) => candidate.includes(term)).length
      const idf = Math.log(1 + (docs.length - df + 0.5) / (df + 0.5))
      score += idf * (frequency * (k1 + 1)) / (frequency + k1 * (1 - b + b * doc.length / avg))
    }
    return { ...chunk, score }
  })
  return scored.sort((a, b) => b.score - a.score).slice(0, limit)
}
export function getQueryCoverage(query: string, chunks: RetrievedChunk[]) {
  const q = [...new Set(terms(query))]
  if (!q.length) return 0
  const corpus = new Set(chunks.flatMap((chunk) => terms(chunk.text)))
  return q.filter((term) => corpus.has(term)).length / q.length
}
export function passesAbstainGate(query: string, chunks: RetrievedChunk[], mode: RetrievalMode = 'bm25') {
  const outOfScope = /\b(should i (buy|invest)|which (fund|stock|bond) should i|current (price|value)|today'?s price|forecast|predict|will .* (rise|fall|return)|price of .* stock|contribution limit in canada)\b/i.test(query)
  const relevant = mode === 'vector' ? chunks[0]?.score >= VECTOR_MIN_SIMILARITY : chunks[0]?.score >= MIN_SCORE && getQueryCoverage(query, chunks) >= MIN_COVERAGE
  return !outOfScope && !!chunks.length && relevant
}

export async function retrieve(query: string, chunks: Chunk[], mode: RetrievalMode = RETRIEVAL_MODE, corpusVersion?: string): Promise<RetrievalResult> {
  if (!terms(query).length || !chunks.length) return { top: [], topScore: 0, queryCoverage: 0, covered: false, mode }
  let top: RetrievedChunk[]
  if (mode === 'bm25') {
    top = bm25(query, chunks, 16)
  } else {
    const indexVersion = corpusVersion ?? chunks.map((chunk) => `${chunk.chunkId}:${chunk.text}`).join('|')
    const index = await getVectorIndex(chunks, indexVersion)
    const { modelId, embedding } = await embedRetrievalQuery(query)
    if (index.modelId !== modelId) throw new Error('Embedding model changed while the vector index was being queried')
    top = rankVectorIndex(embedding, index)
  }
  const queryCoverage = getQueryCoverage(query, top)
  return { top, topScore: top[0]?.score ?? 0, queryCoverage, covered: passesAbstainGate(query, top, mode), mode }
}
