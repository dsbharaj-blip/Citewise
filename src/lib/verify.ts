import { z } from 'zod'
import { sourceById } from '@/src/data/sources'
import type { Chunk } from './types'

export const ModelAnswerSchema = z.object({ status: z.enum(['answered', 'not_covered']), claims: z.array(z.object({ claim: z.string(), chunkId: z.string(), quote: z.string() })) })
export function normalizeQuote(value: string) {
  return value.toLowerCase().replace(/[“”]/g, '"').replace(/[‘’]/g, "'").replace(/[‐‑‒–—]/g, '-').replace(/\s+/g, ' ').trim().replace(/[.!?,;:]+$/, '')
}
export function normalizeNumbers(value: string) { return value.toLowerCase().replace(/,(?=\d)/g, '').replace(/\s+/g, ' ').trim() }
export function verifyClaims(claims: Array<{ claim: string; chunkId: string; quote: string }>, chunks: Chunk[]) {
  const byId = new Map(chunks.map((chunk) => [chunk.chunkId, chunk]))
  return claims.filter((claim) => {
    const chunk = byId.get(claim.chunkId)
    if (!chunk || !sourceById(chunk.sourceId)) return false
    const quote = normalizeQuote(claim.quote)
    if (quote.split(/\s+/).length < 3 || quote.split(/\s+/).length > 30 || !normalizeQuote(chunk.text).includes(quote)) return false
    const nums = claim.claim.match(/\$?\d[\d,]*(?:\.\d+)?%?/g) ?? []
    const chunkNumbers = normalizeNumbers(chunk.text)
    return nums.every((number) => chunkNumbers.includes(normalizeNumbers(number)))
  })
}
export function buildCitationUrl(sourceId: string) {
  const source = sourceById(sourceId)
  if (!source) throw new Error('Unknown source id')
  return source.url
}
