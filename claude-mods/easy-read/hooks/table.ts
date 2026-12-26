import { parseInline, plainText, type Span } from './inline'

export type Table = { rows: Span[][][]; aligns: ('left' | 'center' | 'right')[] }

const ONE_CELL_CHARACTERS = /^[\u0020-\u02ff\u0370-\u0482\u048a-\u058f\u2010-\u2027\u2030-\u205e\u20a0-\u20bf\u2190-\u21ff\u2200-\u22ff]*$/

const cellsOf = (line: string) =>
  line
    .trim()
    .replace(/^\|/, '')
    .replace(/(?<!\\)\|$/, '')
    .split(/(?<!\\)\|/)
    .map(cell => cell.trim().replace(/\\\|/g, '|'))

const alignOf = (rule: string) => {
  if (!rule.endsWith(':')) {
    return 'left'
  }

  return rule.startsWith(':') ? 'center' : 'right'
}

export const parseTable = ([header = '', rule = '', ...body]: readonly string[]): Table | undefined => {
  const aligns = cellsOf(rule).map(alignOf)

  if (cellsOf(header).length !== aligns.length) {
    return undefined
  }
  const rows: Span[][][] = []

  for (const line of [header, ...body]) {
    const cells = cellsOf(line)
    const spans = aligns.map((_, column) => parseInline(cells[column] ?? ''))

    if (!spans.every((cell): cell is Span[] => cell !== undefined && ONE_CELL_CHARACTERS.test(plainText(cell)))) {
      return undefined
    }
    rows.push(spans)
  }

  return { rows, aligns }
}

const widthOf = (cell: readonly Span[]) => plainText(cell).length

export const columnWidths = ({ rows, aligns }: Table) =>
  aligns.map((_, column) => Math.max(...rows.map(row => widthOf(row[column]!))))

export const tableWidth = (widths: readonly number[]) => widths.reduce((total, width) => total + width + 3, 1)

export const tableBorder = (widths: readonly number[], [left, middle, right]: readonly [string, string, string]) =>
  left + widths.map(width => '─'.repeat(width + 2)).join(middle) + right

const space = (length: number): Span => ({ kind: 'text', text: ' '.repeat(length) })

export const tableLine = (table: Table, row: readonly Span[][], widths: readonly number[]): Span[] => [
  { kind: 'text', text: '│' },
  ...row.flatMap((cell, column): Span[] => {
    const free = widths[column]! - widthOf(cell)
    const before = { left: 0, center: Math.floor(free / 2), right: free }[table.aligns[column]!]

    return [space(before + 1), ...cell, space(free - before + 1), { kind: 'text', text: '│' }]
  }),
]
