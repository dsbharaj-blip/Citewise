import { AskPage } from '@/components/ask-page'
import { getCorpusView } from '@/src/lib/corpus-view'
export const dynamic = 'force-dynamic'
export default async function Page() { const corpus=await getCorpusView();const failedDocuments=corpus.documents.filter(document=>document.status==='failed').map(document=>({id:document.id,title:document.title,reason:document.reason??'Unable to load'}));return <AskPage aiModeAvailable={Boolean(process.env.AI_GATEWAY_API_KEY)} failedDocuments={failedDocuments}/> }
