import { ingestCorpus } from '@/src/lib/ingest'
import { recordServerError } from '@/src/lib/http'
export const runtime = 'nodejs'
export async function GET() {
  try {
    const corpus = await ingestCorpus()
    return Response.json({ ok: corpus.documents.some((doc) => doc.status === 'ok'), corpusVersion: corpus.corpusVersion, docsOk: corpus.documents.filter((doc) => doc.status === 'ok').length, docsFailed: corpus.documents.filter((doc) => doc.status === 'failed').length, aiModeAvailable: Boolean(process.env.AI_GATEWAY_API_KEY), serverTime: new Date().toISOString() })
  } catch { recordServerError('/api/health',503,'Corpus health could not be computed'); return Response.json({ ok: false, corpusVersion: '', docsOk: 0, docsFailed: 7, aiModeAvailable: Boolean(process.env.AI_GATEWAY_API_KEY), serverTime: new Date().toISOString() }, { status: 503 }) }
}
