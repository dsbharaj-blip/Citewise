import type { SourceId } from '@/src/data/sources'

export type Mode = 'extractive' | 'ai'
export type AnswerStatus = 'answered' | 'not_covered'
export type AiReasonCode = 'ai_ok' | 'ai_unavailable_no_credentials' | 'ai_provider_unavailable' | 'ai_rate_limited' | 'ai_provider_error' | 'ai_timeout' | 'ai_invalid_output' | 'ai_claims_rejected' | 'ai_not_covered'
export type AiClaimRejectionReason = 'quote_not_found' | 'chunk_not_retrieved' | 'number_mismatch'
export type AiAnswerSource = 'ai' | 'extractive' | 'abstain_gate'
export type AiConnectivityResult = {
  credentialsPresent: boolean
  providerName: 'google' | 'gateway'
  modelId: string
  httpStatusClass: string | null
  httpStatus: number | null
  latencyMs: number
  reasonCode: AiReasonCode | null
  notActuallyCalled: boolean
  success: boolean
}
export type AiOutcome = {
  ran: boolean
  answerSource: AiAnswerSource
  reasonCode: AiReasonCode | null
  providerName: 'google' | 'gateway'
  modelId: string
  retries: number
  claimsReceived: number
  claimsAccepted: number
  claimsRejected: number
  rejectedByReason: Record<AiClaimRejectionReason, number>
  httpStatus?: number
  safeReason?: string
}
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
  retrieval: { topScore: number; queryCoverage: number; chunkIds: string[]; retrievalMode?: 'vector' | 'bm25' }
  corpusVersion: string; latencyMs: number; reason?: string; note?: string; verification?: string; aiOutcome?: AiOutcome
}
export type Corpus = { documents: DocumentRecord[]; chunks: Chunk[]; corpusVersion: string }
