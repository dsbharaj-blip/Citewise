import 'server-only'
import { load } from 'cheerio'
import { createHash } from 'node:crypto'
import { SOURCES } from '@/src/data/sources'
import type { Corpus, DocumentRecord } from './types'
import { chunkDocument } from './chunk'

let cached: Corpus | null = null
let inflight: Promise<Corpus> | null = null
const wordCount = (text: string) => text.trim().split(/\s+/).filter(Boolean).length
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

export async function ingestCorpus(force = false): Promise<Corpus> {
  if (cached && !force) return cached
  if (inflight && !force) return inflight
  inflight = (async () => {
    const documents: DocumentRecord[] = []
    for (const [index, source] of SOURCES.entries()) {
      if (index) await wait(500)
      const retrievedAt = new Date().toISOString()
      try {
        const response = await fetch(source.url, { headers: { 'User-Agent': 'CitewiseDemo/1.0' }, signal: AbortSignal.timeout(15_000), next: { revalidate: 60 * 60 * 24 * 7 } })
        if (!response.ok) throw new Error(`HTTP ${response.status}`)
        const html = await response.text()
        const $ = load(html)
        let root = $('#main-content').filter((_, element) => $(element).find('h1,h2,h3,p,li,th,td').length > 0).first()
        if (!root.length) root = $('#main-content').closest('#content-wrapper').find('#content').filter((_, element) => $(element).find('h1,h2,h3,p,li,th,td').length > 0).first()
        if (!root.length) root = $('main').filter((_, element) => $(element).find('h1,h2,h3,p,li,th,td').length > 0).first()
        if (!root.length) root = $('article').first()
        if (!root.length) throw new Error('Main article content not found')
        root.find('nav,header,footer,aside,form,script,style,noscript,img,svg').remove()
        root.find('ul,ol').each((_, list) => {
          const items = $(list).children('li')
          const linkedItems = items.toArray().filter((item) => $(item).find('a').length > 0)
          if (items.length > 1 && linkedItems.length / items.length >= 0.8) $(list).remove()
        })
        root.find('p').each((_, paragraph) => {
          const anchors = $(paragraph).find('a').length
          const remainingText = $(paragraph).clone().find('a,br').remove().end().text().replace(/\s+/g, '')
          if (anchors > 1 && remainingText.length === 0) $(paragraph).remove()
        })
        const stopHeadings = root.find('h1,h2,h3,h4').filter((_, el) => /^(featured content|never stop learning about investing!?)/i.test($(el).text().trim()))
        if (stopHeadings.length) {
          const stop = stopHeadings.first()
          stop.nextAll().remove()
          stop.remove()
        }
        const lines: string[] = []
        root.find('h1,h2,h3,p,li,th,td').each((_, el) => {
          const content = $(el).text().replace(/\s+/g, ' ').trim()
          if (!content) return
          const heading = el.tagName.toLowerCase().startsWith('h')
          lines.push(heading ? `${'#'.repeat(Number(el.tagName.slice(1)))} ${content}` : content)
        })
        const text = lines.join('\n')
        const count = wordCount(text)
        if (count < 150) throw new Error(`Only ${count} article words returned`)
        documents.push({ ...source, retrievedAt, wordCount: count, status: 'ok', contentHash: createHash('sha256').update(text).digest('hex'), text })
      } catch (error) {
        const reason = error instanceof Error ? error.message.slice(0, 160) : 'Unknown fetch error'
        documents.push({ ...source, retrievedAt, wordCount: 0, status: 'failed', contentHash: null, reason })
      }
    }
    const chunks = documents.flatMap(chunkDocument)
    const corpusVersion = createHash('sha256').update(documents.map((document) => document.contentHash ?? 'failed').join(':')).digest('hex')
    cached = { documents, chunks, corpusVersion }
    inflight = null
    return cached
  })().catch((error) => { inflight = null; throw error })
  return inflight
}
