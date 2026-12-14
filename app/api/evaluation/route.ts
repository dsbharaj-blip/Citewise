import { NextResponse } from 'next/server'
import { z } from 'zod'
import { EVAL_QUESTIONS } from '@/src/data/eval-questions'
import { answerQuestion } from '@/src/lib/answer'
import { scoreEvaluation, summarizeAiEvaluation } from '@/src/lib/evaluation'
import { rateLimit, recordServerError, sanitizedErrorResponse } from '@/src/lib/http'

export const runtime = 'nodejs'
export const maxDuration = 300

const evaluationRequest = z.object({
  modes: z.array(z.enum(['extractive', 'ai'])).min(1).max(2).refine((modes) => new Set(modes).size === modes.length),
  retrievalModes: z.array(z.enum(['vector', 'bm25'])).min(1).max(2).refine((modes) => new Set(modes).size === modes.length).optional(),
})

export async function POST(request: Request) {
  if (!rateLimit(request)) {
    recordServerError('/api/evaluation', 429, 'Evaluation rate limit exceeded')
    return NextResponse.json({ error: 'Too many evaluation runs. Please wait a minute and try again.' }, { status: 429 })
  }

  let body: unknown
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: 'Please send a valid evaluation request.' }, { status: 400 })
  }

  const parsed = evaluationRequest.safeParse(body)
  if (!parsed.success) return NextResponse.json({ error: 'Choose one or both supported evaluation modes.' }, { status: 400 })

  try {
    const results = []
    for (const mode of parsed.data.modes) {
      for (const retrievalMode of parsed.data.retrievalModes ?? ['vector']) {
        for (const [index, question] of EVAL_QUESTIONS.entries()) {
          if (mode === 'ai' && index > 0) await new Promise((resolve) => setTimeout(resolve, 4_000))
          const response = await answerQuestion(question.question, mode, retrievalMode)
          const score = scoreEvaluation(question, response)
          results.push({ id: question.id, mode, retrievalMode, retrievalModeUsed: response.retrieval.retrievalMode ?? retrievalMode, expectedStatus: question.expectedStatus, response, score: mode === 'ai' && response.aiOutcome?.answerSource !== 'ai' ? { ...score, pass: false } : score })
        }
      }
    }
    const aiResults = results.filter((result) => result.mode === 'ai')
    return NextResponse.json({ results, aiSummary: summarizeAiEvaluation(aiResults), providerName: aiResults.find((result) => result.response.aiOutcome)?.response.aiOutcome?.providerName ?? null, modelId: aiResults.find((result) => result.response.aiOutcome)?.response.aiOutcome?.modelId ?? null })
  } catch (error) {
    return sanitizedErrorResponse(error, '/api/evaluation')
  }
}
