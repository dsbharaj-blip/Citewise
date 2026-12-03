import { ingestCorpus } from '@/src/lib/ingest'
import { rateLimit, recordServerError } from '@/src/lib/http'
export const runtime = 'nodejs'
export async function POST(request: Request) {
  if (!rateLimit(request, 1)) { recordServerError('/api/reingest',429,'Re-ingest rate limit exceeded'); return Response.json({ error: 'Please wait before requesting another re-ingest.' }, { status: 429 }) }
  try { const corpus = await ingestCorpus(true); return Response.json({ corpusVersion: corpus.corpusVersion, documents: corpus.documents.map((doc) => ({ ...doc, text: undefined })) }) }
  catch { recordServerError('/api/reingest',500,'Re-ingest failed'); return Response.json({ error: 'Re-ingest could not be completed.' }, { status: 500 }) }
}
