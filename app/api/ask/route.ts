import { answerQuestion, QuestionSchema } from '@/src/lib/answer'
import { rateLimit, recordServerError, sanitizedErrorResponse } from '@/src/lib/http'
import { z } from 'zod'

export const runtime = 'nodejs'
export async function POST(request: Request) {
  if (!rateLimit(request)) { recordServerError('/api/ask',429,'Rate limit exceeded'); return Response.json({ error: 'Too many requests. Please wait a minute and try again.' }, { status: 429 }) }
  try {
    let body: unknown
    try { body = await request.json() } catch { recordServerError('/api/ask',400,'Malformed JSON payload'); return Response.json({ error: 'Please send a valid JSON question.' }, { status: 400 }) }
    const parsed = z.object({ question: QuestionSchema, mode: z.enum(['extractive', 'ai']).optional() }).safeParse(body)
    if (!parsed.success) { recordServerError('/api/ask',400,'Invalid question payload'); return Response.json({ error: 'Enter a question from 1 to 300 characters.' }, { status: 400 }) }
    const result = await Promise.race([answerQuestion(parsed.data.question, parsed.data.mode ?? 'extractive'), new Promise<never>((_, reject) => setTimeout(() => reject(new Error('Request timed out')), 30_000))])
    return Response.json(result)
  } catch (error) {
    if (error instanceof z.ZodError) return Response.json({ error: 'Enter a question from 1 to 300 characters.' }, { status: 400 })
    return sanitizedErrorResponse(error, '/api/ask')
  }
}
export async function GET() { return Response.json({ error: 'Method not allowed.' }, { status: 405, headers: { Allow: 'POST' } }) }
