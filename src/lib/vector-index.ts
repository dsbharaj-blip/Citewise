import 'server-only'
import { createGoogleGenerativeAI } from '@ai-sdk/google'
import { embed, embedMany } from 'ai'
import { sourceById } from '@/src/data/sources'
import type { Chunk, RetrievedChunk } from './types'

export const DEFAULT_EMBEDDING_MODEL_ID = 'gemini-embedding-2-preview'
export const EMBEDDING_BATCH_SIZE = 64
export type IndexedChunk = { chunk: Chunk; embedding: number[] }
export type VectorIndex = { corpusVersion: string; modelId: string; dimensions: number; entries: IndexedChunk[] }
type BatchEmbed = (values: string[]) => Promise<number[][]>

let cachedIndex: { key: string; promise: Promise<VectorIndex> } | null = null

export function cosineSimilarity(left: number[], right: number[]) {
  if (!left.length || left.length !== right.length) return 0
  let dot = 0
  let leftMagnitude = 0
  let rightMagnitude = 0
  for (let index = 0; index < left.length; index += 1) {
    const a = left[index]
    const b = right[index]
    if (!Number.isFinite(a) || !Number.isFinite(b)) return 0
    dot += a * b
    leftMagnitude += a * a
    rightMagnitude += b * b
  }
  if (!leftMagnitude || !rightMagnitude) return 0
  const score = dot / Math.sqrt(leftMagnitude * rightMagnitude)
  return Number.isFinite(score) ? score : 0
}

export function validateEmbeddingVectors(vectors: number[][], expectedCount: number) {
  if (vectors.length !== expectedCount) throw new Error('Embedding provider returned an incomplete vector batch')
  const dimensions = vectors[0]?.length ?? 0
  if (!dimensions) throw new Error('Embedding provider returned an empty vector')
  for (const vector of vectors) {
    if (vector.length !== dimensions) throw new Error('Embedding provider returned inconsistent vector dimensions')
    if (vector.some((value) => !Number.isFinite(value))) throw new Error('Embedding provider returned non-finite vector values')
  }
  return dimensions
}

export function chunkEmbeddingText(chunk: Chunk) {
  const title = sourceById(chunk.sourceId)?.title ?? chunk.sourceId
  return `Source: ${title}\nHeading path: ${chunk.headingPath.join(' > ')}\nVerbatim text:\n${chunk.text}`
}

export async function buildVectorIndex(chunks: Chunk[], corpusVersion: string, modelId: string, batchEmbed: BatchEmbed): Promise<VectorIndex> {
  if (!chunks.length) return { corpusVersion, modelId, dimensions: 0, entries: [] }
  const vectors: number[][] = []
  const values = chunks.map(chunkEmbeddingText)
  for (let start = 0; start < values.length; start += EMBEDDING_BATCH_SIZE) {
    vectors.push(...await batchEmbed(values.slice(start, start + EMBEDDING_BATCH_SIZE)))
  }
  const dimensions = validateEmbeddingVectors(vectors, chunks.length)
  return { corpusVersion, modelId, dimensions, entries: chunks.map((chunk, index) => ({ chunk, embedding: vectors[index] })) }
}

export async function getCachedVectorIndex(corpusVersion: string, modelId: string, build: () => Promise<VectorIndex>) {
  const key = `${corpusVersion}:${modelId}`
  if (cachedIndex?.key === key) return cachedIndex.promise
  const promise = build().catch((error: unknown) => {
    if (cachedIndex?.promise === promise) cachedIndex = null
    throw error
  })
  cachedIndex = { key, promise }
  return promise
}

export function clearVectorIndexCache() {
  cachedIndex = null
}

export function rankVectorIndex(queryEmbedding: number[], index: VectorIndex, limit = 16): RetrievedChunk[] {
  if (!queryEmbedding.length || queryEmbedding.length !== index.dimensions || queryEmbedding.some((value) => !Number.isFinite(value))) {
    throw new Error('Query embedding dimensions or values are invalid')
  }
  return index.entries.map(({ chunk, embedding }) => ({ ...chunk, score: cosineSimilarity(queryEmbedding, embedding) }))
    .sort((left, right) => right.score - left.score || left.chunkId.localeCompare(right.chunkId))
    .slice(0, limit)
}

function getEmbeddingModel() {
  if (process.env.LLM_PROVIDER?.trim().toLowerCase() !== 'google') {
    throw new Error('Vector embeddings require LLM_PROVIDER=google; BM25 remains available as a fallback.')
  }
  const apiKey = process.env.GOOGLE_GENERATIVE_AI_API_KEY?.trim()
  if (!apiKey) throw new Error('Vector embeddings require the server-side GOOGLE_GENERATIVE_AI_API_KEY.')
  const modelId = process.env.VECTOR_EMBEDDING_MODEL?.trim() || DEFAULT_EMBEDDING_MODEL_ID
  return { modelId, model: createGoogleGenerativeAI({ apiKey }).embedding(modelId) }
}

export async function getVectorIndex(chunks: Chunk[], corpusVersion: string) {
  const { modelId, model } = getEmbeddingModel()
  const cacheModelId = `google/${modelId}`
  return getCachedVectorIndex(corpusVersion, cacheModelId, () => buildVectorIndex(chunks, corpusVersion, cacheModelId, async (values) => {
    const { embeddings } = await embedMany({
      model,
      values,
      maxRetries: 1,
      providerOptions: { google: { taskType: 'RETRIEVAL_DOCUMENT' } },
    })
    return embeddings
  }))
}

export async function embedRetrievalQuery(query: string) {
  const { modelId, model } = getEmbeddingModel()
  const { embedding } = await embed({
    model,
    value: query,
    maxRetries: 1,
    providerOptions: { google: { taskType: 'RETRIEVAL_QUERY' } },
  })
  return { modelId: `google/${modelId}`, embedding }
}
