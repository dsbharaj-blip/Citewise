import { runAiConnectivityTest } from '@/src/lib/ai-provider'
import { debugAuthorized, rateLimit, recordServerError } from '@/src/lib/http'

export const runtime = 'nodejs'

export async function POST(request: Request) {
  if (!debugAuthorized(request)) return new Response(null, { status: 404 })
  if (!rateLimit(request, 5)) {
    recordServerError('/api/debug/ai-connectivity', 429, 'AI connectivity test rate limit exceeded')
    return Response.json({ error: 'Too many connectivity tests. Please wait a minute and try again.' }, { status: 429 })
  }
  return Response.json(await runAiConnectivityTest())
}

export async function GET() {
  return Response.json({ error: 'Method not allowed.' }, { status: 405, headers: { Allow: 'POST' } })
}
