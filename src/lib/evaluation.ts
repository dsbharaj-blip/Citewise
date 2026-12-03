import type { AnswerResponse } from './types'
import { SOURCES } from '@/src/data/sources'
import type { EvalQuestion } from '@/src/data/eval-questions'
import { normalizeNumbers } from './verify'
export function scoreEvaluation(question: EvalQuestion, response: AnswerResponse) {
  const text = normalizeNumbers(`${response.answerClaims.map((claim) => claim.text).join(' ')} ${response.citations.map((citation) => citation.quote).join(' ')}`)
  const expectedStatus = response.status === question.expectedStatus
  const sourceHit = question.expectedSources.length === 0 || question.expectedSources.some((source) => response.citations.some((citation) => citation.sourceId === source))
  const facts = question.expectedAll.every((fact) => text.includes(normalizeNumbers(fact)))
  const validCitations = response.citations.every((citation) => SOURCES.some((source) => source.url === citation.url))
  return { pass: expectedStatus && (question.expectedStatus !== 'answered' || (sourceHit && facts && validCitations)), expectedStatus, sourceHit, facts, validCitations }
}
