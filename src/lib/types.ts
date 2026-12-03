import type { SourceId } from '@/src/data/sources'

export type Mode = 'extractive' | 'ai'
export type AnswerStatus = 'answered' | 'not_covered'
export type DocumentRecord = {
  id: SourceId; title: string; url: string; publisher: string; retrievedAt: string | null
  wordCount: number; status: 'ok' | 'failed'; contentHash: string | null; reason?: string; text?: string
}
export type Chunk = { chunkId: string; sourceId: SourceId; headingPath: string[]; text: string; wordCount: number }
export type RetrievedChunk = Chunk & { score: number }
export type Citation = { id: number; sourceId: SourceId; sourceTitle: string; url: string; retrievedAt: string; chunkId: string; headingPath: string[]; quote: string }
export type AnswerClaim = { text: string; citationIds: number[] }
export type AnswerResponse = {
  status: AnswerStatus; mode: Mode; answerClaims: AnswerClaim[]; citations: Citation[]
  closestPassages?: Array<{ chunkId: string; headingPath: string[]; text: string; sourceTitle: string }>
  retrieval: { topScore: number; queryCoverage: number; chunkIds: string[] }
  corpusVersion: string; latencyMs: number; reason?: string; note?: string; verification?: string
}
export type Corpus = { documents: DocumentRecord[]; chunks: Chunk[]; corpusVersion: string }
