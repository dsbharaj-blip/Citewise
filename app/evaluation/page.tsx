import { EvaluationPage } from '@/components/evaluation-page'
export default function Page(){return <EvaluationPage aiModeAvailable={Boolean(process.env.AI_GATEWAY_API_KEY)}/>}
