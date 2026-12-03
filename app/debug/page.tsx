import { notFound } from 'next/navigation'
import { DebugPage } from '@/components/debug-page'
export const dynamic = 'force-dynamic'
export default function Page(){if(process.env.NODE_ENV==='production'&&!process.env.DEBUG_TOKEN)notFound();return <DebugPage aiModeAvailable={Boolean(process.env.AI_GATEWAY_API_KEY)}/>}
