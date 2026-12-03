import { getCorpusView } from '@/src/lib/corpus-view'
import { sanitizedErrorResponse } from '@/src/lib/http'
export const runtime = 'nodejs'
export async function GET() {
  try { return Response.json(await getCorpusView()) } catch (error) { return sanitizedErrorResponse(error, '/api/sources') }
}
