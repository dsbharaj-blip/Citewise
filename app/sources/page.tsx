import { SourcesPage } from '@/components/sources-page'
import { getCorpusView } from '@/src/lib/corpus-view'
export const dynamic = 'force-dynamic'
export default async function Page() { const corpus=await getCorpusView(); return <SourcesPage initial={corpus}/> }
