import { z } from 'zod'
import { sourceById } from '@/src/data/sources'
import type { Chunk } from './types'

export const ModelAnswerSchema = z.object({ status: z.enum(['answered', 'not_covered']), claims: z.array(z.object({ claim: z.string(), chunkId: z.string(), quote: z.string() })) })
export function normalizeQuote(value: string) {
  return value.toLowerCase().replace(/[“”]/g, '"').replace(/[‘’]/g, "'").replace(/[‐‑‒–—]/g, '-').replace(/\s+/g, ' ').trim().replace(/[.!?,;:]+$/, '')
}
export function normalizeNumbers(value: string) { return value.toLowerCase().replace(/,(?=\d)/g, '').replace(/\s+/g, ' ').trim() }
export type ClaimRejectionReason = 'quote_not_found' | 'chunk_not_retrieved' | 'number_mismatch'
export function inspectClaims(claims: Array<{ claim: string; chunkId: string; quote: string }>, chunks: Chunk[]) {
  const byId = new Map(chunks.map((chunk) => [chunk.chunkId, chunk]))
  const accepted: typeof claims = []
  const rejected: Array<{ claim: typeof claims[number]; reason: ClaimRejectionReason }> = []
  for (const claim of claims) {
    const chunk = byId.get(claim.chunkId)
    if (!chunk || !sourceById(chunk.sourceId)) {
      rejected.push({ claim, reason: 'chunk_not_retrieved' })
      continue
    }
    const quote = normalizeQuote(claim.quote)
    const quoteLength = quote.split(/\s+/).length
    if (quoteLength < 3 || quoteLength > 30 || !normalizeQuote(chunk.text).includes(quote)) {
      rejected.push({ claim, reason: 'quote_not_found' })
      continue
    }
    const numbers = claim.claim.match(/\$?\d[\d,]*(?:\.\d+)?%?/g) ?? []
    const chunkNumbers = normalizeNumbers(chunk.text)
    if (!numbers.every((number) => chunkNumbers.includes(normalizeNumbers(number)))) {
      rejected.push({ claim, reason: 'number_mismatch' })
      continue
    }
    accepted.push(claim)
  }
  return { accepted, rejected }
}
export function verifyClaims(claims: Array<{ claim: string; chunkId: string; quote: string }>, chunks: Chunk[]) {
  return inspectClaims(claims, chunks).accepted
}
export function buildCitationUrl(sourceId: string) {
  const source = sourceById(sourceId)
  if (!source) throw new Error('Unknown source id')
  return source.url
}
