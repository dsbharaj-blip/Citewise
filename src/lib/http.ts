import { randomUUID } from 'node:crypto'

type ErrorEntry = { requestId: string; route: string; status: number; message: string; timestamp: string }
const serverErrors: ErrorEntry[] = []
const limits = new Map<string, number[]>()
export function recordServerError(route: string, status: number, message: string) {
  let safeMessage=String(message)
  const secrets=[process.env.DEBUG_TOKEN,process.env.AI_GATEWAY_API_KEY,process.env.GOOGLE_GENERATIVE_AI_API_KEY].filter((value):value is string=>Boolean(value?.trim()));for(const secret of secrets)safeMessage=safeMessage.replaceAll(secret,'[redacted]')
  safeMessage=safeMessage.replace(/(?:sk-|key-)[A-Za-z0-9_-]{12,}/g,'[redacted]').replace(/\b[A-Za-z0-9_-]{32,}\b/g,'[redacted]').replace(/[\r\n]/g,' ').slice(0,180)
  serverErrors.push({ requestId: randomUUID(), route, status, message: safeMessage, timestamp: new Date().toISOString() })
  if (serverErrors.length > 100) serverErrors.shift()
}
export function getServerErrors() { return [...serverErrors] }
export function rateLimit(request: Request, max = 10) {
  const forwarded = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? 'unknown'
  const now = Date.now()
  const recent = (limits.get(forwarded) ?? []).filter((time) => now - time < 60_000)
  if (recent.length >= max) return false
  recent.push(now); limits.set(forwarded, recent); return true
}
export function debugAuthorized(request: Request) {
  if (process.env.NODE_ENV !== 'production') return true
  return Boolean(process.env.DEBUG_TOKEN && request.headers.get('x-debug-token') === process.env.DEBUG_TOKEN)
}
export function sanitizedErrorResponse(error: unknown, route: string) {
  const message = error instanceof Error ? error.message.slice(0, 160) : 'Request could not be completed'
  recordServerError(route, 500, message)
  return Response.json({ error: 'The request could not be completed. Please try again.' }, { status: 500 })
}
