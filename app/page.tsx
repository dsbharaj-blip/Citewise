import { AskPage } from '@/components/ask-page'
import { getCorpusView } from '@/src/lib/corpus-view'
import { getAiModelId, getProviderName, hasAiCredentials } from '@/src/lib/ai-provider'
export const dynamic = 'force-dynamic'
export default async function Page() { const corpus=await getCorpusView();const failedDocuments=corpus.documents.filter(document=>document.status==='failed').map(document=>({id:document.id,title:document.title,reason:document.reason??'Unable to load'}));return <AskPage failedDocuments={failedDocuments} aiConfiguration={{ providerName: getProviderName(), modelId: getAiModelId(), available: hasAiCredentials() }}/> }
