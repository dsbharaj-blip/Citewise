import type { Chunk, DocumentRecord } from './types'

const words = (text: string) => text.trim().split(/\s+/).filter(Boolean)

export function chunkDocument(document: DocumentRecord): Chunk[] {
  const text = document.text ?? ''
  if (!text || document.status !== 'ok') return []
  const matches = [...text.matchAll(/^(?:#{1,3} )[^\n]+/gm)]
  const sections: Array<{ heading: string; path: string[]; start: number; end: number }> = []
  if (!matches.length) sections.push({ heading: document.title, path: [document.title], start: 0, end: text.length })
  else {
    if (matches[0].index! > 0) sections.push({ heading: document.title, path: [document.title], start: 0, end: matches[0].index! })
    matches.forEach((match, index) => {
      const heading = match[0].replace(/^#+\s*/, '')
      sections.push({ heading, path: [heading], start: match.index!, end: matches[index + 1]?.index ?? text.length })
    })
  }
  const merged: typeof sections = []
  for (const section of sections) {
    const count = words(text.slice(section.start, section.end)).length
    const previous = merged.at(-1)
    if (count < 60) {
      if (previous) {
        previous.end = section.end
        previous.path.push(section.heading)
      } else merged.push(section)
      continue
    }
    if (previous && words(text.slice(previous.start, previous.end)).length < 60) {
      section.start = previous.start
      section.path = [...previous.path, ...section.path]
      merged.pop()
    }
    merged.push(section)
  }
  const result: Chunk[] = []
  const appendChunk = (start: number, end: number, path: string[]) => {
    const raw = text.slice(start, end)
    const first = raw.search(/\S/)
    const last = raw.trimEnd().length
    if (first < 0 || last <= first) return
    const slice = text.slice(start + first, start + last)
    const count = words(slice).length
    if (!count) return
    result.push({ chunkId: `${document.id}-${String(result.length + 1).padStart(2, '0')}`, sourceId: document.id, headingPath: path, text: slice, wordCount: count })
  }
  for (const section of merged) {
    const sectionText = text.slice(section.start, section.end)
    const sectionWords = words(sectionText)
    if (sectionWords.length <= 220) {
      appendChunk(section.start, section.end, section.path)
      continue
    }
    const sentences = [...sectionText.matchAll(/[^.!?]+[.!?]+(?:\s+|$)|[^.!?]+$/g)]
    let from = 0
    while (from < sentences.length) {
      let to = from
      let count = 0
      while (to < sentences.length && count + words(sentences[to][0]).length <= 200) {
        count += words(sentences[to][0]).length
        to++
      }
      if (to === from) to++
      const start = section.start + (sentences[from].index ?? 0)
      const end = section.start + (sentences[to - 1].index ?? 0) + sentences[to - 1][0].length
      appendChunk(start, end, section.path)
      if (to >= sentences.length) break
      from = Math.max(from + 1, to - 1)
    }
  }
  return result
}
