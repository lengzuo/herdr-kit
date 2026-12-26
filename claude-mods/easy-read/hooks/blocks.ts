import { hasLink, parseInline, type Span } from './inline'
import { parseTable, type Table } from './table'

export type Tone = 'note' | 'warning'
export type ListItem = { marker: string; depth: number; text: string }

export type Block =
  | { kind: 'title'; spans: Span[] }
  | { kind: 'list'; items: ListItem[] }
  | { kind: 'note'; tone: Tone; label: string; spans: Span[] }
  | { kind: 'prose'; spans: Span[] }
  | { kind: 'table'; table: Table; source: string }
  | { kind: 'markdown'; source: string }

type Chunk = { block: Block | undefined; source: string }

const FENCE = /^ {0,3}(`{3,}|~{3,})/
const TITLE = /^ {0,3}#{1,6}[ \t]+(.+?)(?:[ \t]+#+)?[ \t]*$/
const RULE = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/
const ITEM = /^(\s*)([-*+]|\d{1,9}[.)])[ \t]+(.*)$/
const TABLE_RULE = /^\s*\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?\s*$/
const SETEXT = /^ {0,3}(?:=+|-+)\s*$/
const OPAQUE = /^(?: {0,3}>| {0,3}<[a-z!/?]| {4}|\t| {0,3}\$\$)/i
const REFERENCE = /^ {0,3}\[[^\]]+\]:\s/m
const NOTE = /^(?:(\*\*|__)(Note|Warning)(?::\1|\1:)|(Note|Warning):)(?:\s+|$)/

const isBlank = (line: string | undefined) => line !== undefined && line.trim() === ''
const isTableAt = (lines: readonly string[], at: number) =>
  lines[at]!.includes('|') && (lines[at + 1] ?? '').includes('|') && TABLE_RULE.test(lines[at + 1]!)

const isBlockStart = (lines: readonly string[], at: number) => {
  const line = lines[at]!

  return FENCE.test(line) || TITLE.test(line) || RULE.test(line) || /^ {0,3}(?:[-*+]|1[.)])[ \t]+\S/.test(line) || /^ {0,3}>/.test(line) || isTableAt(lines, at)
}

const fenceEnd = (lines: readonly string[], at: number) => {
  const mark = FENCE.exec(lines[at]!)![1]!
  const isClose = (line: string) => {
    const close = line.trim()

    return close.length >= mark.length && close === mark[0]!.repeat(close.length)
  }
  const end = lines.findIndex((line, index) => index > at && isClose(line))

  return end === -1 ? lines.length : end + 1
}

const blankEnd = (lines: readonly string[], at: number) => {
  let end = at + 1

  while (end < lines.length && !isBlank(lines[end])) {
    end += 1
  }

  return end
}

const paragraphEnd = (lines: readonly string[], at: number) => {
  let end = at + 1

  while (end < lines.length && !isBlank(lines[end]) && !SETEXT.test(lines[end]!) && !isBlockStart(lines, end)) {
    end += 1
  }

  return end
}

const columnsOf = (indent: string) => indent.replace(/\t/g, '    ').length

const markerKind = (line: string) => {
  const mark = ITEM.exec(line)?.[2]

  return mark && /\d/.test(mark) ? mark.at(-1) : mark
}

const startsOtherList = (first: string, line: string) => {
  const indent = (text: string) => columnsOf(/^\s*/.exec(text)![0])

  return ITEM.test(line) && indent(line) < indent(first) + 2 && markerKind(line) !== markerKind(first)
}

const listEnd = (lines: readonly string[], at: number) => {
  let end = at + 1

  while (end < lines.length) {
    const line = lines[end]!

    if (isBlank(line)) {
      const next = lines.findIndex((later, index) => index > end && !isBlank(later))
      const continues = next !== -1 && !startsOtherList(lines[at]!, lines[next]!) && !RULE.test(lines[next]!) && (ITEM.test(lines[next]!) || /^(?: {2,}|\t)/.test(lines[next]!))

      if (!continues) {
        return end
      }
      end = next
      continue
    }
    const isInside = !startsOtherList(lines[at]!, line) && (/^\s/.test(line) || (ITEM.test(line) && !RULE.test(line)) || !isBlockStart(lines, end))

    if (!isInside) {
      return end
    }
    end += FENCE.test(line.trimStart()) ? fenceEnd(lines.map(each => each.trimStart()), end) - end : 1
  }

  return end
}

const listItems = (lines: readonly string[]): ListItem[] | undefined => {
  const items: ListItem[] = []
  const levels: { indent: number; next: number }[] = []

  for (const [index, line] of lines.entries()) {
    const [, indent = '', mark = '', text = ''] = ITEM.exec(line) ?? []
    const body = mark ? text : line.trim()
    const isNested = FENCE.test(body) || TITLE.test(body) || /^[>|]/.test(body) || ITEM.test(body) || isTableAt(lines, index)
    const isLoose = !mark && isBlank(lines[index - 1])

    if (isBlank(line)) {
      continue
    }

    if (isNested || isLoose || (mark && !text)) {
      return undefined
    }

    if (!mark) {
      items.at(-1)!.text += `\n${body}`
      continue
    }
    const column = columnsOf(indent)

    while (levels.length > 0 && column < levels.at(-1)!.indent) {
      levels.pop()
    }

    if (levels.length === 0 || column >= levels.at(-1)!.indent + 2) {
      levels.push({ indent: column, next: Number.parseInt(mark, 10) || 1 })
    }
    const level = levels.at(-1)!
    const isOrdered = /\d/.test(mark)

    items.push({ marker: isOrdered ? `${level.next}.` : '•', depth: levels.length - 1, text })
    level.next += 1
  }

  return items
}

const paragraph = (source: string): Block | undefined => {
  const note = NOTE.exec(source)
  const spans = parseInline(note ? source.slice(note[0].length) : source)

  if (!spans) {
    return undefined
  }

  if (note) {
    const word = note[2] ?? note[3]!

    return { kind: 'note', tone: word === 'Note' ? 'note' : 'warning', label: `${word}:`, spans }
  }

  return hasLink(spans) ? { kind: 'prose', spans } : undefined
}

const readBlock = (lines: readonly string[], at: number): { block: Block | undefined; end: number } => {
  const line = lines[at]!

  if (FENCE.test(line)) {
    return { block: undefined, end: fenceEnd(lines, at) }
  }

  if (RULE.test(line)) {
    return { block: undefined, end: at + 1 }
  }
  const title = TITLE.exec(line)

  if (title) {
    const spans = parseInline(title[1]!)

    return { block: spans && { kind: 'title', spans }, end: at + 1 }
  }

  if (OPAQUE.test(line)) {
    return { block: undefined, end: blankEnd(lines, at) }
  }

  if (isTableAt(lines, at)) {
    const end = blankEnd(lines, at)
    const table = parseTable(lines.slice(at, end))

    return { block: table && { kind: 'table', table, source: lines.slice(at, end).join('\n') }, end }
  }

  if (ITEM.test(line)) {
    const end = listEnd(lines, at)
    const items = listItems(lines.slice(at, end))

    return { block: items && { kind: 'list', items }, end }
  }
  const end = paragraphEnd(lines, at)

  if (end < lines.length && SETEXT.test(lines[end]!)) {
    return { block: undefined, end: end + 1 }
  }

  return { block: paragraph(lines.slice(at, end).join('\n')), end }
}

const readChunks = (text: string): Chunk[] => {
  const lines = text.split('\n')
  const chunks: Chunk[] = []
  let at = 0

  while (at < lines.length) {
    const { block, end } = isBlank(lines[at]) ? { block: undefined, end: at + 1 } : readBlock(lines, at)

    chunks.push({ block, source: lines.slice(at, end).join('\n') })
    at = end
  }

  return chunks
}

const trimBlankLines = (source: string) => source.replace(/^(?:[ \t]*\n)+/, '').trimEnd()

export const parseBlocks = (text: string): Block[] | undefined => {
  if (REFERENCE.test(text)) {
    return undefined
  }
  const chunks = readChunks(text)

  if (chunks.map(chunk => chunk.source).join('\n') !== text) {
    return undefined
  }
  const blocks: Block[] = []
  let unstyled: string[] = []
  const flush = () => {
    const source = trimBlankLines(unstyled.join('\n'))

    unstyled = []
    if (source) {
      blocks.push({ kind: 'markdown', source })
    }
  }

  for (const { block, source } of chunks) {
    if (!block) {
      unstyled.push(source)
      continue
    }
    flush()
    blocks.push(block)
  }
  flush()

  return blocks
}
