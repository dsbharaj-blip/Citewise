import { beforeEach, describe, expect, it, vi } from 'vitest'
vi.mock('server-only', () => ({}))
import { buildVectorIndex, clearVectorIndexCache, cosineSimilarity, getCachedVectorIndex, rankVectorIndex, validateEmbeddingVectors, EMBEDDING_BATCH_SIZE } from '../lib/vector-index'
import { passesAbstainGate, retrieve } from '../lib/retrieve'
import type { Chunk } from '../lib/types'

const chunks: Chunk[] = [
  { chunkId: 'S1-02', sourceId: 'S1', headingPath: ['Allocation'], text: 'Risk tolerance reflects an investor’s ability and willingness to lose money.', wordCount: 11 },
  { chunkId: 'S1-01', sourceId: 'S1', headingPath: ['Diversification'], text: 'Diversification spreads money among investments to reduce risk.', wordCount: 8 },
]

describe('vector retrieval primitives', () => {
  beforeEach(() => clearVectorIndexCache())

  it('calculates cosine similarity and returns finite safe scores for invalid vectors', () => {
    expect(cosineSimilarity([1, 0], [1, 0])).toBe(1)
    expect(cosineSimilarity([1, 0], [0, 1])).toBe(0)
    expect(cosineSimilarity([1, 2], [1])).toBe(0)
    expect(cosineSimilarity([0, 0], [1, 2])).toBe(0)
    expect(cosineSimilarity([Number.NaN], [1])).toBe(0)
    expect(Number.isFinite(cosineSimilarity([Number.POSITIVE_INFINITY], [1]))).toBe(true)
  })

  it('builds context-rich vectors in provider-sized batches and keeps chunk mappings', async () => {
    const values: string[][] = []
    const input = Array.from({ length: EMBEDDING_BATCH_SIZE + 1 }, (_, index) => ({ ...chunks[0], chunkId: `S1-${index}` }))
    const index = await buildVectorIndex(input, 'corpus-v1', 'google/test-model', async (batch) => {
      values.push(batch)
      return batch.map((_, row) => [1, row + 1])
    })
    expect(values.map((batch) => batch.length)).toEqual([EMBEDDING_BATCH_SIZE, 1])
    expect(values[0][0]).toContain('Source: Asset Allocation and Diversification')
    expect(values[0][0]).toContain('Heading path: Allocation')
    expect(values[0][0]).toContain(input[0].text)
    expect(index.entries[0].chunk).toEqual(input[0])
    expect(index.entries[0]).not.toHaveProperty('score')
  })

  it('validates vector counts, dimensions, and finite values', () => {
    expect(validateEmbeddingVectors([[1, 2], [3, 4]], 2)).toBe(2)
    expect(() => validateEmbeddingVectors([], 1)).toThrow(/incomplete/)
    expect(() => validateEmbeddingVectors([[1], [1, 2]], 2)).toThrow(/dimensions/)
    expect(() => validateEmbeddingVectors([[Number.NaN]], 1)).toThrow(/non-finite/)
    expect(() => validateEmbeddingVectors([[]], 1)).toThrow(/empty/)
  })

  it('ranks by similarity with deterministic chunk-id tie breaking and retains citations metadata', () => {
    const index = { corpusVersion: 'v1', modelId: 'google/test-model', dimensions: 2, entries: [
      { chunk: chunks[0], embedding: [1, 0] },
      { chunk: chunks[1], embedding: [1, 0] },
      { chunk: { ...chunks[0], chunkId: 'S1-03' }, embedding: [0, 1] },
    ] }
    const ranked = rankVectorIndex([1, 0], index)
    expect(ranked.map(({ chunkId }) => chunkId)).toEqual(['S1-01', 'S1-02', 'S1-03'])
    expect(ranked[0]).toMatchObject({ sourceId: 'S1', headingPath: ['Diversification'], text: chunks[1].text, score: 1 })
    expect(ranked[0]).not.toHaveProperty('embedding')
    expect(() => rankVectorIndex([1], index)).toThrow(/dimensions/)
    expect(() => rankVectorIndex([Number.NaN, 1], index)).toThrow(/dimensions or values/)
  })

  it('caches by corpus and model id and rebuilds on either change', async () => {
    const build = vi.fn(async () => ({ corpusVersion: 'v1', modelId: 'google/m1', dimensions: 0, entries: [] }))
    await getCachedVectorIndex('v1', 'google/m1', build)
    await getCachedVectorIndex('v1', 'google/m1', build)
    await getCachedVectorIndex('v2', 'google/m1', build)
    await getCachedVectorIndex('v2', 'google/m2', build)
    expect(build).toHaveBeenCalledTimes(3)
  })

  it('deduplicates concurrent cache builds and retries failed builds', async () => {
    let finish!: (value: { corpusVersion: string; modelId: string; dimensions: number; entries: [] }) => void
    const build = vi.fn(() => new Promise<{ corpusVersion: string; modelId: string; dimensions: number; entries: [] }>((resolve) => { finish = resolve }))
    const first = getCachedVectorIndex('v1', 'm1', build)
    const second = getCachedVectorIndex('v1', 'm1', build)
    finish({ corpusVersion: 'v1', modelId: 'm1', dimensions: 0, entries: [] })
    await Promise.all([first, second])
    expect(build).toHaveBeenCalledTimes(1)
    await expect(getCachedVectorIndex('v2', 'm1', async () => { throw new Error('provider failed') })).rejects.toThrow('provider failed')
    await expect(getCachedVectorIndex('v2', 'm1', async () => ({ corpusVersion: 'v2', modelId: 'm1', dimensions: 0, entries: [] }))).resolves.toMatchObject({ corpusVersion: 'v2' })
  })

  it('handles empty queries and corpora without embedding calls', async () => {
    await expect(retrieve('what is the', chunks, 'vector')).resolves.toMatchObject({ top: [], topScore: 0, covered: false, mode: 'vector' })
    await expect(retrieve('allocation', [], 'vector')).resolves.toMatchObject({ top: [], topScore: 0, covered: false, mode: 'vector' })
  })

  it('abstains on weak vector relevance and unsupported out-of-scope requests without lexical coverage', () => {
    expect(passesAbstainGate('paraphrased investing concept', [{ ...chunks[0], score: 0.75 }], 'vector')).toBe(true)
    expect(passesAbstainGate('paraphrased investing concept', [{ ...chunks[0], score: 0.695 }], 'vector')).toBe(false)
    expect(passesAbstainGate('asdkjh qwerty zxcv', [{ ...chunks[0], score: 0.5603 }], 'vector')).toBe(false)
    expect(passesAbstainGate('paraphrased investing concept', [{ ...chunks[0], score: 0.2 }], 'vector')).toBe(false)
    expect(passesAbstainGate('What is the current price of Apple stock?', [{ ...chunks[0], score: 0.9 }], 'vector')).toBe(false)
    expect(passesAbstainGate('an empty query', [], 'vector')).toBe(false)
  })
})
