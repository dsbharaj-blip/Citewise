import 'server-only'
import { ingestCorpus } from './ingest'
export async function getCorpusView() {
  const corpus = await ingestCorpus()
  return { ...corpus, documents: corpus.documents.map((doc) => ({ ...doc, text: undefined })) }
}
