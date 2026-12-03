'use client'

import { FormEvent, useState } from 'react'
import { ArrowUpRight, Check, Clipboard, LoaderCircle, MessageCircle, Search, ShieldCheck } from 'lucide-react'
import { EVAL_QUESTIONS } from '@/src/data/eval-questions'
import type { AnswerResponse, Mode } from '@/src/lib/types'

function HighlightedQuote({ quote, query }: { quote: string; query: string }) { const words=new Set(query.toLowerCase().match(/[\p{L}\p{N}]+/gu)?.filter(word=>word.length>2)??[]);return <p className="citation-quote">“{quote.split(/(\s+)/).map((part,index)=>words.has(part.toLowerCase().replace(/[^\p{L}\p{N}]/gu,''))?<mark key={index}>{part}</mark>:part)}”</p> }
export function AskPage({ failedDocuments, aiConfiguration }: { failedDocuments: Array<{id:string;title:string;reason:string}>; aiConfiguration: { providerName: 'google' | 'gateway'; modelId: string; available: boolean } }) {
  const [question, setQuestion] = useState('')
  const [mode, setMode] = useState<Mode>('extractive')
  const [answer, setAnswer] = useState<AnswerResponse | null>(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const [feedback, setFeedback] = useState('')
  const [copied, setCopied] = useState(false)
  function writeAudit(status:string, modeValue:Mode, chunkIds:string[]=[], corpusVersion='') { try { const key='citewise.audit.v1'; const previous=JSON.parse(localStorage.getItem(key)??'[]') as Array<Record<string,unknown>>; previous.push({timestamp:new Date().toISOString(),question,mode:modeValue,status,chunkIds,corpusVersion}); localStorage.setItem(key,JSON.stringify(previous.slice(-250))) } catch { /* Local audit history is optional. */ } }
  function saveFeedback(value:'up'|'down') { setFeedback(value); try { const key='citewise.feedback.v1'; const previous=JSON.parse(localStorage.getItem(key)??'[]') as Array<Record<string,string>>; previous.push({timestamp:new Date().toISOString(),question,feedback:value}); localStorage.setItem(key,JSON.stringify(previous.slice(-250))) } catch { /* Local feedback storage is optional. */ } }
  async function submit(event?: FormEvent) {
    event?.preventDefault()
    setError(''); setAnswer(null); setFeedback('')
    if (!question.trim() || question.length > 300) { setError('Enter a question between 1 and 300 characters.'); return }
    setLoading(true)
    try {
      const response = await fetch('/api/ask', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ question, mode }) })
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || 'The question could not be answered.')
      setAnswer(data as AnswerResponse)
      writeAudit(data.status, data.mode, data.retrieval?.chunkIds ?? [], data.corpusVersion ?? '')
    } catch (reason) { writeAudit('error',mode,[],''); setError(reason instanceof Error ? reason.message : 'The question could not be answered.') }
    finally { setLoading(false) }
  }
  function copyAnswer() {
    if (!answer) return
    const text = `${answer.answerClaims.map((claim) => `${claim.text} ${claim.citationIds.map((id) => `[${id}]`).join(' ')}`).join('\n')}\n\n${answer.citations.map((citation) => `[${citation.id}] ${citation.sourceTitle} — ${citation.url}\n“${citation.quote}”`).join('\n\n')}`
    navigator.clipboard.writeText(text).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1600) }).catch(() => setError('Copy is not available in this browser.'))
  }
  return <>
    <div className="eyebrow"><span className="eyebrow-mark" /> A SOURCE-LOCKED RESEARCH DEMO</div>
    <section className="ask-intro"><div><h1>Answers with<br /><em>receipts.</em></h1><p>Ask a question. Get an answer grounded only in seven public Investor.gov documents—never general model knowledge.</p></div><div className="intro-stamp"><ShieldCheck size={20} /><span>Fixed corpus<br />Verifiable quotes</span></div></section>
    {failedDocuments.length>0&&<div className="warning-panel"><ShieldCheck size={16}/><div><strong>{failedDocuments.length} registered document{failedDocuments.length===1?' is':'s are'} unavailable and excluded from answers.</strong><p>{failedDocuments.map(document=>`${document.id} ${document.title}: ${document.reason}`).join(' · ')} · See Sources for details.</p></div></div>}
    <div className="ask-layout"><section className="ask-column">
      <form className="question-box" onSubmit={(event) => submit(event)}><label htmlFor="question" className="field-label">YOUR QUESTION <span>{question.length}/300</span></label><textarea id="question" maxLength={300} rows={3} value={question} onChange={(event) => setQuestion(event.target.value)} placeholder="What should I know about investment fees?" onKeyDown={(event) => { if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing && event.keyCode !== 229) { event.preventDefault(); void submit() } }} /><div className="question-tools"><div className="mode-picker" role="group" aria-label="Answer mode"><button type="button" aria-pressed={mode === 'extractive'} onClick={() => setMode('extractive')}><Search size={14} /> Extractive</button><button type="button" aria-pressed={mode === 'ai'} onClick={() => setMode('ai')}>Grounded AI</button></div><button disabled={loading || !question.trim()} className="button button-primary ask-button" type="submit">{loading ? <LoaderCircle className="spin" size={16} /> : <ArrowUpRight size={16} />} Ask</button></div>
      </form>
      <div className="mode-explain"><strong>{mode === 'extractive' ? 'No AI generation' : 'AI, constrained by evidence'}</strong><span>{mode === 'extractive' ? 'Returns the best-matching sentences verbatim from the fixed source set.' : `Uses ${aiConfiguration.providerName === 'google' ? 'Google Gemini' : 'Vercel AI Gateway'} (${aiConfiguration.modelId}); ${aiConfiguration.available ? 'available' : 'not available'}. Claims are checked against retrieved excerpts; if any claim fails verification, showing verified extracts.`}</span></div>
      <div className="example-area"><div className="section-caption">TRY A QUESTION <span>FROM THE EVALUATION SET</span></div><div className="example-list">{[0,1,8,10,15,17].map((index) => <button key={EVAL_QUESTIONS[index].id} onClick={() => { setQuestion(EVAL_QUESTIONS[index].question); setAnswer(null) }}>{EVAL_QUESTIONS[index].question}<ArrowUpRight size={13} /></button>)}</div></div>
    </section>
    <section className="answer-column" aria-live="polite">
      {!answer && !loading && !error && <div className="answer-empty"><div className="empty-orbit"><MessageCircle size={22} /></div><strong>Your answer will appear here</strong><span>Each response is checked against the source text before it reaches you.</span></div>}
      {loading && <div className="answer-empty"><LoaderCircle className="spin" size={23} /><strong>Searching the loaded documents</strong><span>Comparing your question against the fixed source corpus.</span><div className="answer-skeleton" aria-hidden="true"><span/><span/><span/></div></div>}
      {error && <div className="result-notice notice-error" role="alert"><strong>Could not answer this question</strong><p>{error}</p></div>}
      {answer && <article className="answer-card">
        <div className="answer-topline"><span className={answer.status === 'answered' ? 'status-label status-good' : 'status-label status-warn'}>{answer.status === 'answered' ? 'ANSWERED FROM SOURCES' : 'NOT COVERED'}</span><span className="answer-time">{answer.latencyMs} ms</span></div>
        {answer.status === 'answered' ? <><h2>Grounded answer</h2><div className="answer-copy">{answer.answerClaims.map((claim, index) => <p key={`${index}-${claim.text}`}>{claim.text} {claim.citationIds.map((id) => <a className="inline-citation" href={`#citation-${id}`} key={id}>[{id}]</a>)}</p>)}</div>{answer.reason && <p className="scope-note" role="status">{answer.reason}</p>}<p className="source-count">Answered from {new Set(answer.citations.map((citation) => citation.sourceId)).size} source{new Set(answer.citations.map((citation) => citation.sourceId)).size === 1 ? '' : 's'}</p>
        {answer.mode === 'ai' && <div className="verification"><strong>Verification</strong><span>{answer.verification}</span><small>Verification confirms each quote exists in the cited source and the numbers match; it cannot fully prove the claim follows from the quote.</small></div>}
        {answer.citations.map((citation) => <section className="citation-card" id={`citation-${citation.id}`} key={`${citation.id}-${citation.chunkId}`}><div className="citation-heading"><span>[{citation.id}]</span><div><h3>{citation.sourceTitle}</h3><p>{citation.headingPath.join(' / ')}</p></div></div><HighlightedQuote quote={citation.quote} query={question} /><div className="citation-meta">U.S. Securities and Exchange Commission, Investor.gov · Retrieved {citation.retrievedAt ? new Date(citation.retrievedAt).toLocaleDateString() : 'date unavailable'}</div><a className="source-link" href={citation.url} target="_blank" rel="noreferrer">Open source <ArrowUpRight size={13} /></a></section>)}
        <div className="answer-actions"><button className="button button-outline" onClick={copyAnswer}>{copied ? <Check size={15} /> : <Clipboard size={15} />}{copied ? 'Copied' : 'Copy answer with citations'}</button><span>Was this useful?</span><button aria-label="Helpful" className={feedback === 'up' ? 'feedback selected' : 'feedback'} onClick={() => saveFeedback('up')}>Yes</button><button aria-label="Not helpful" className={feedback === 'down' ? 'feedback selected' : 'feedback'} onClick={() => saveFeedback('down')}>No</button></div>
        </> : <><h2>The loaded documents do not cover this question</h2><p className="not-covered-copy">{answer.reason === 'out_of_scope' ? 'This is outside the demo’s scope. ' : answer.aiOutcome?.reasonCode === 'ai_not_covered' ? 'The AI could not support an answer from the retrieved excerpts. ' : 'The retrieved passages did not meet the relevance threshold. '}Try rephrasing with terms used in the Investor.gov documents.</p>{answer.aiOutcome?.reasonCode && answer.reason && <p className="scope-note" role="status">{answer.reason}</p>}{answer.note && <p className="scope-note">{answer.note}</p>}<h3 className="closest-title">Closest passages, not an answer</h3>{answer.closestPassages?.map((passage) => <div className="closest-passage" key={passage.chunkId}><strong>{passage.sourceTitle} · {passage.headingPath.join(' / ')}</strong><p>{passage.text}</p></div>)}</>}
      </article>}
    </section></div>
    <div className="assurance-line"><span><Check size={14} /> Fixed registry</span><span><Check size={14} /> Keyword retrieval</span><span><Check size={14} /> Citations from retrieved passages only</span></div>
  </>
}
