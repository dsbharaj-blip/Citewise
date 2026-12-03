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
    const segments = sentences.flatMap((sentence) => {
      const sentenceStart = sentence.index ?? 0
      const sentenceWords = [...sentence[0].matchAll(/\S+/g)]
      if (sentenceWords.length <= 160) return [{ start: sentenceStart, end: sentenceStart + sentence[0].length, wordCount: sentenceWords.length }]
      const parts: Array<{ start: number; end: number; wordCount: number }> = []
      for (let wordIndex = 0; wordIndex < sentenceWords.length; wordIndex += 160) {
        const firstWord = sentenceWords[wordIndex]
        const lastWord = sentenceWords[Math.min(wordIndex + 159, sentenceWords.length - 1)]
        parts.push({ start: sentenceStart + (firstWord.index ?? 0), end: sentenceStart + (lastWord.index ?? 0) + lastWord[0].length, wordCount: Math.min(160, sentenceWords.length - wordIndex) })
      }
      return parts
    })
    const groups: Array<{ from: number; to: number; wordCount: number }> = []
    let from = 0
    while (from < segments.length) {
      let to = from
      let count = 0
      while (to < segments.length && count + segments[to].wordCount <= 160) {
        count += segments[to].wordCount
        to++
      }
      if (to === from) {
        count = segments[to].wordCount
        to++
      }
      groups.push({ from, to, wordCount: count })
      from = to
    }
    const lastGroup = groups.at(-1)
    const previousGroup = groups.at(-2)
    if (lastGroup && previousGroup && lastGroup.wordCount < 60 && previousGroup.wordCount + lastGroup.wordCount <= 220) {
      previousGroup.to = lastGroup.to
      previousGroup.wordCount += lastGroup.wordCount
      groups.pop()
    }
    for (const group of groups) {
      const start = section.start + segments[group.from].start
      const end = section.start + segments[group.to - 1].end
      appendChunk(start, end, section.path)
    }
  }
  return result
}
