import type { ElementTable, Register, ThemeSetArgs } from 'claude-code'

import { parseBlocks, type Block, type ListItem } from './blocks'
import { hasLink, parseInline, plainText, type Span } from './inline'
import { PALETTES, type Palette } from './palette'
import { columnWidths, tableBorder, tableLine, tableWidth, type Table } from './table'

type Pen = {
  elements: Pick<ElementTable<'terminal'>, 'Box' | 'Text' | 'Link' | 'Markdown'>
  palette: Palette
  isTerminal: boolean
  columns: number
}

const TYPE_SIZES: ThemeSetArgs = {
  style: {
    Heading: { fontSize: 20, fontWeight: 'bold' },
    Text: { fontSize: 16, lineHeight: 26 },
  },
}

const drawSpan = (pen: Pen, span: Span) => {
  const { Text, Link } = pen.elements

  switch (span.kind) {
    case 'text':
      return pen.isTerminal ? span.text : span.text.replace(/\n/g, ' ')
    case 'code':
      return pen.isTerminal ? <Text color="permission">{span.text}</Text> : <Text mono>{span.text}</Text>
    case 'link':
      return (
        <Text color={pen.palette.link} underline>
          <Link href={span.href}>{drawSpans(pen, span.children)}</Link>
        </Text>
      )
    case 'bold':
      return <Text weight="bold">{drawSpans(pen, span.children)}</Text>
    case 'italic':
      return <Text italic>{drawSpans(pen, span.children)}</Text>
    case 'strike':
      return <Text strikethrough>{drawSpans(pen, span.children)}</Text>
  }
}

const NO_BREAK_SPACE = '\u00a0'

// Herdr draws a cell that Claude Code never writes with the style of the cell before it, and Claude Code never writes a plain space.
const endLinkStyle = (span: Span, previous: Span | undefined): Span =>
  span.kind === 'text' && previous?.kind === 'link' ? { ...span, text: span.text.replace(/^ /, NO_BREAK_SPACE) } : span

const drawSpans = (pen: Pen, spans: readonly Span[]): JSX.Element[] =>
  spans.map((span, index) => drawSpan(pen, pen.isTerminal ? endLinkStyle(span, spans[index - 1]) : span) as JSX.Element)

const drawNoteBar = (pen: Pen, color: Palette['note'], longestHeight: number) => {
  const { Box, Text } = pen.elements

  if (!pen.isTerminal) {
    return <Box position="absolute" top={0} bottom={0} left={0} width={0.4} backgroundColor={color} />
  }

  return (
    <Box position="absolute" top={0} bottom={0} left={0} width={1} overflow="hidden">
      <Text color={color}>{Array.from({ length: longestHeight }, () => '█').join('\n')}</Text>
    </Box>
  )
}

const drawTable = (pen: Pen, table: Table, source: string) => {
  const { Box, Text, Markdown } = pen.elements
  const widths = columnWidths(table)

  if (!pen.isTerminal || tableWidth(widths) > pen.columns) {
    return <Markdown text={source} />
  }
  const [header, ...body] = table.rows.map(row => <Text>{drawSpans(pen, tableLine(table, row, widths))}</Text>)

  return (
    <Box flexDirection="column">
      <Text>{tableBorder(widths, ['┌', '┬', '┐'])}</Text>
      {header}
      <Text>{tableBorder(widths, ['├', '┼', '┤'])}</Text>
      {body}
      <Text>{tableBorder(widths, ['└', '┴', '┘'])}</Text>
    </Box>
  )
}

const drawItemText = (pen: Pen, text: string) => {
  const { Text, Markdown } = pen.elements
  const spans = parseInline(text)

  return spans && hasLink(spans) ? <Text>{drawSpans(pen, spans)}</Text> : <Markdown text={text} />
}

const drawItem = (pen: Pen, item: ListItem) => {
  const { Box, Text } = pen.elements

  return (
    <Box flexDirection="row" marginLeft={item.depth * 2}>
      <Box flexShrink={0} width={item.marker.length + 1}>
        <Text color={pen.palette.marker}>{item.marker}</Text>
      </Box>
      <Box flexDirection="column" flexGrow={1} flexShrink={1}>
        {drawItemText(pen, item.text)}
      </Box>
    </Box>
  )
}

const drawBlock = (pen: Pen, block: Block) => {
  const { Box, Text, Markdown } = pen.elements

  switch (block.kind) {
    case 'title':
      return (
        <Text color={pen.palette.title} size="heading" weight="bold">
          {drawSpans(pen, block.spans)}
        </Text>
      )
    case 'list':
      return <Box flexDirection="column">{block.items.map(item => drawItem(pen, item))}</Box>
    case 'note':
      return (
        <Box flexDirection="column" paddingLeft={2}>
          {drawNoteBar(pen, pen.palette[block.tone], plainText(block.spans).length + block.label.length)}
          <Text>
            <Text color={pen.palette[block.tone]} weight="bold">{block.label}</Text> {drawSpans(pen, block.spans)}
          </Text>
        </Box>
      )
    case 'prose':
      return <Text>{drawSpans(pen, block.spans)}</Text>
    case 'table':
      return drawTable(pen, block.table, block.source)
    case 'markdown':
      return <Markdown text={block.source} />
  }
}

const REPLY_DOT = '⏺'
const GUTTER_WIDTH = 2

const drawGutter = (pen: Pen, isFirstOfReply: boolean, reply: JSX.Element) => {
  const { Box, Text } = pen.elements

  return (
    <Box flexDirection="row">
      <Box flexShrink={0} width={GUTTER_WIDTH}>
        <Text>{isFirstOfReply ? REPLY_DOT : ' '}</Text>
      </Box>
      <Box flexDirection="column" flexGrow={1} flexShrink={1}>
        {reply}
      </Box>
    </Box>
  )
}

const gapAbove = (blocks: readonly Block[], index: number) => {
  const previous = blocks[index - 1]
  const isUnderTitle = previous?.kind === 'title' && blocks[index]!.kind !== 'title'

  return previous === undefined || isUnderTitle ? 0 : 1
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    try {
      await $.theme.set(TYPE_SIZES)
    } catch (error) {
      $.ui.log(String(error))
    }

    return next(e)
  })

  on('ui.render', { component: 'AssistantMessage', surface: ['terminal', 'desktop'] }, ($, e, next) => {
    const blocks = e.props.isSummary ? undefined : parseBlocks(e.props.text)

    const isTerminal = e.surface === 'terminal'

    if (!blocks?.some(block => block.kind !== 'markdown' && (isTerminal || block.kind !== 'table'))) {
      return next(e)
    }
    const elements = $.ui.resolve(e)
    const pen: Pen = {
      elements,
      palette: PALETTES[isTerminal ? 'terminal' : 'desktop'],
      isTerminal,
      columns: (e.viewport?.columns ?? 80) - GUTTER_WIDTH * 2,
    }
    const { Box } = elements

    const reply = (
      <Box flexDirection="column">
        {blocks.map((block, index) => (
          <Box flexDirection="column" marginTop={gapAbove(blocks, index)}>
            {drawBlock(pen, block)}
          </Box>
        ))}
      </Box>
    )

    return isTerminal ? drawGutter(pen, e.props.isFirstOfReply, reply) : reply
  }).catch(($, e, next) => next(e))
}
