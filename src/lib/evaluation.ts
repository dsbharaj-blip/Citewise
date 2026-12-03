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

export function summarizeAiEvaluation(results: Array<{ response: AnswerResponse; score: { pass: boolean } }>) {
  const aiProduced = results.filter(({ response }) => response.aiOutcome?.answerSource === 'ai')
  const verifiedAnswers = aiProduced.filter(({ response }) => response.status === 'answered' && (response.aiOutcome?.claimsAccepted ?? 0) > 0)
  const fallbacks = results.filter(({ response }) => response.aiOutcome?.answerSource === 'extractive')
  const fallbacksByReason: Record<string, number> = {}
  for (const { response } of fallbacks) {
    const reason = response.aiOutcome?.reasonCode ?? 'unknown'
    fallbacksByReason[reason] = (fallbacksByReason[reason] ?? 0) + 1
  }
  const passed = aiProduced.filter(({ score }) => score.pass).length
  return {
    providerName: results.find(({ response }) => response.aiOutcome)?.response.aiOutcome?.providerName ?? null,
    modelId: results.find(({ response }) => response.aiOutcome)?.response.aiOutcome?.modelId ?? null,
    questionsAnsweredByAiAndVerified: verifiedAnswers.length,
    aiProducedAnswers: aiProduced.length,
    accuracy: { passed, total: aiProduced.length, percent: aiProduced.length ? Math.round((passed / aiProduced.length) * 100) : null },
    fallbacks: fallbacks.length,
    fallbacksByReason,
  }
}
