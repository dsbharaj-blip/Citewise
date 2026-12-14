import { describe, expect, it, vi } from 'vitest'
vi.mock('server-only', () => ({}))
import { chunkDocument } from '../lib/chunk'
import { retrieve, bm25 } from '../lib/retrieve'
import { verifyClaims, buildCitationUrl, normalizeNumbers } from '../lib/verify'
import { QuestionSchema } from '../lib/validation'
import { EVAL_QUESTIONS } from '../data/eval-questions'
import { SOURCES } from '../data/sources'
import { scoreEvaluation } from '../lib/evaluation'
import { classifyAiFailure, recordAiFailure } from '../lib/ai-diagnostics'
import { getServerErrors } from '../lib/http'
import type { Chunk, DocumentRecord } from '../lib/types'

const text='# Allocation\nAsset allocation is the mix of stocks, bonds, and cash. Risk tolerance is your ability and willingness to lose some or all of your original investment. Diversification means spreading money among investments to reduce risk. This paragraph contains enough material to produce several useful chunks for the test fixture.'
const document:DocumentRecord={...SOURCES[0],retrievedAt:new Date().toISOString(),wordCount:text.split(/\s+/).length,status:'ok',contentHash:'fixture-hash',text}
const chunk:Chunk={chunkId:'S1-01',sourceId:'S1',headingPath:['Allocation'],text,wordCount:text.split(/\s+/).length}
describe('Citewise pipeline invariants',()=>{
 it('keeps generated chunk text as verbatim source slices',()=>{expect(chunkDocument(document).every(item=>text.includes(item.text))).toBe(true)})
 it('keeps long chunks within range and merges undersized trailing fragments',()=>{const longText=`# Allocation\n${Array(140).fill('alpha').join(' ')}. ${Array(140).fill('beta').join(' ')}. ${Array(40).fill('gamma').join(' ')}.`;const chunks=chunkDocument({...document,text:longText,wordCount:longText.split(/\s+/).length});expect(chunks.length).toBe(2);expect(chunks.every(item=>item.wordCount>=60&&item.wordCount<=220&&longText.includes(item.text))).toBe(true)})
 it('ranks chunks with all query terms over one-term matches',()=>{const chunks=[{...chunk,chunkId:'all',text:'allocation diversification portfolio risk tolerance stocks bonds cash'},{...chunk,chunkId:'one',text:'allocation only'}];expect(bm25('allocation diversification portfolio risk tolerance',chunks)[0].chunkId).toBe('all')})
 it('uses registered source titles to recover topical pages',()=>{const fee={...chunk,sourceId:'S3' as const,text:'Costs are calculated each year.'};const unrelated={...chunk,sourceId:'S4' as const,text:'Costs are calculated each year.'};expect(bm25('fees',[unrelated,fee])[0].sourceId).toBe('S3')})
 it('abstains on nonsense and live Apple prices',async()=>{expect((await retrieve('asdkjh qwerty zxcv', [chunk], 'bm25')).covered).toBe(false);expect((await retrieve('What is the current price of Apple stock?', [chunk], 'bm25')).covered).toBe(false)})
 it('accepts exact quotes and rejects changed, wrong-chunk, and unsupported-number claims',()=>{const quote='Asset allocation is the mix of stocks, bonds, and cash.';expect(verifyClaims([{claim:'Asset allocation includes assets.',chunkId:chunk.chunkId,quote}],[chunk])).toHaveLength(1);expect(verifyClaims([{claim:'Asset allocation includes assets.',chunkId:chunk.chunkId,quote:quote.replace('stocks','cryptocurrency')}],[chunk])).toHaveLength(0);expect(verifyClaims([{claim:'Asset allocation includes assets.',chunkId:'S2-04',quote}],[chunk])).toHaveLength(0);expect(verifyClaims([{claim:'The value is $999,999.',chunkId:chunk.chunkId,quote}],[chunk])).toHaveLength(0)})
 it('builds citation URLs from the fixed registry only',()=>{expect(buildCitationUrl('S1')).toBe(SOURCES[0].url);expect(()=>buildCitationUrl('other')).toThrow()})
 it('rejects empty, over-limit, and non-string questions',()=>{expect(QuestionSchema.safeParse('').success).toBe(false);expect(QuestionSchema.safeParse('a'.repeat(301)).success).toBe(false);expect(QuestionSchema.safeParse(8).success).toBe(false)})
 it('scores expected answered and not-covered responses correctly',()=>{const q=EVAL_QUESTIONS[0];const base={mode:'extractive' as const,answerClaims:[{text:'Stocks, bonds and cash.',citationIds:[1]}],citations:[{id:1,sourceId:'S1' as const,sourceTitle:'Title',url:SOURCES[0].url,retrievedAt:'2025-01-01',chunkId:'S1-01',headingPath:['Allocation'],quote:'stocks bonds cash'}],retrieval:{topScore:3,queryCoverage:1,chunkIds:['S1-01']},corpusVersion:'v',latencyMs:1,status:'answered' as const};expect(scoreEvaluation(q,base).pass).toBe(true);expect(scoreEvaluation(q,{...base,answerClaims:[{text:'Stocks.',citationIds:[1]}],citations:[{...base.citations[0],quote:'stocks only'}]}).pass).toBe(false);expect(scoreEvaluation(EVAL_QUESTIONS[17],{...base,status:'not_covered',answerClaims:[],citations:[]}).pass).toBe(true)})
 it('normalizes grouped dollar amounts consistently',()=>{expect(normalizeNumbers('$250,000')).toBe(normalizeNumbers('$250000'))})
 it('keeps the evaluation set Q1–Q20 with registry-only sources',()=>{expect(EVAL_QUESTIONS.map(q=>q.id)).toEqual(Array.from({length:20},(_,i)=>`Q${i+1}`));expect(EVAL_QUESTIONS.every(q=>q.expectedSources.every(id=>SOURCES.some(s=>s.id===id)))).toBe(true);expect(EVAL_QUESTIONS.slice(17).every(q=>q.expectedSources.length===0)).toBe(true)})
})
describe('safe AI failure diagnostics',()=>{
 it('maps provider HTTP errors, timeouts, and invalid output to typed reasons',()=>{
  expect(classifyAiFailure({statusCode:401})).toBe('ai_provider_error')
  expect(classifyAiFailure({status:403})).toBe('ai_provider_error')
  expect(classifyAiFailure({statusCode:429})).toBe('ai_rate_limited')
  expect(classifyAiFailure({name:'TimeoutError'})).toBe('ai_timeout')
  expect(classifyAiFailure({code:'ETIMEDOUT'})).toBe('ai_timeout')
  expect(classifyAiFailure({statusCode:503})).toBe('ai_provider_unavailable')
  expect(classifyAiFailure({name:'NoObjectGeneratedError'})).toBe('ai_invalid_output')
  expect(classifyAiFailure(new Error('private provider response'))).toBe('ai_provider_error')
 })
 it('records only the typed reason and sanitized HTTP status',()=>{
  const privateMessage='private-provider-detail-should-not-be-recorded'
  const priorLength=getServerErrors().length
  const runtimeLog=vi.spyOn(console,'error').mockImplementation(()=>undefined)
  try {
   recordAiFailure('generation',1,'ai_provider_error',401)
   const entry=getServerErrors().slice(priorLength).at(-1)
   expect(entry?.message).toBe('Grounded AI generation failure (ai_provider_error HTTP 401), after 1 retries')
   expect(entry?.message).not.toContain(privateMessage)
   expect(runtimeLog).toHaveBeenCalledWith('[Grounded AI failure]',{stage:'generation',reasonCode:'ai_provider_error',httpStatus:401,attempt:1})
   expect(JSON.stringify(runtimeLog.mock.calls)).not.toContain(privateMessage)
  } finally { runtimeLog.mockRestore() }
 })
})
