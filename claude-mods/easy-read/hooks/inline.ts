export type Span =
  | { kind: 'text'; text: string }
  | { kind: 'code'; text: string }
  | { kind: 'link'; href: string; children: Span[] }
  | { kind: 'bold' | 'italic' | 'strike'; children: Span[] }

const UNSUPPORTED = /!\[|<\/?[a-z][^>]*>|&(?:#\d+|#x[\da-f]+|[a-z]+\d*);|\]\[|\$\$/i
const WEB_HREF = /^(?:https?|file):\/\//i
const PATTERNS = [
  { kind: 'escape', pattern: /^\\([!-/:-@[-`{-~])/ },
  { kind: 'code', pattern: /^(`+)(?!`)([\s\S]*?[^`])\1(?!`)/ },
  { kind: 'link', pattern: /^\[((?:\\.|`[^`]*`|[^\]\\])+)\]\(\s*<?((?:[^\s()<>]|\([^\s()]*\))+)>?(?:\s+"[^"]*")?\s*\)/ },
  { kind: 'autolink', pattern: /^<((?:https?|file):\/\/[^\s>]+)>/i },
  { kind: 'url', pattern: /^https?:\/\/(?:[^\s<>()*`[\]]|\([^\s()]*\))*[^\s<>()*`[\].,;:!?'"]/i },
  { kind: 'bold', pattern: /^\*\*(?=\S)((?:`[^`]*`|\*(?!\*)|[^*`])+?)(?<=\S)\*\*(?!\*)/ },
  { kind: 'bold', pattern: /^__(?=\S)([^_]+?)(?<=\S)__(?!\w)/, isWordBound: true },
  { kind: 'italic', pattern: /^\*(?=[^\s*])((?:`[^`]*`|\*\*[^*]+\*\*|[^*`])+?)(?<=\S)\*(?!\*)/ },
  { kind: 'italic', pattern: /^_(?=[^\s_])([^_]+?)(?<=\S)_(?!\w)/, isWordBound: true },
  { kind: 'strike', pattern: /^~~(?=\S)([^~]+?)(?<=\S)~~/ },
] as const

type Kind = (typeof PATTERNS)[number]['kind']

class UnsupportedInline extends Error {}

const link = (href: string, children: Span[]): Span => {
  if (!WEB_HREF.test(href)) {
    throw new UnsupportedInline(href)
  }

  return { kind: 'link', href, children }
}

const plain = (text: string): Span => ({ kind: 'text', text })

const codeText = (text: string) => {
  const line = text.replace(/\n/g, ' ')

  return /^ .*[^ ].* $/.test(line) ? line.slice(1, -1) : line
}

const toSpan = (kind: Kind, match: RegExpExecArray): Span => {
  const [whole, first = '', second = ''] = match

  switch (kind) {
    case 'escape':
      return plain(first)
    case 'code':
      return { kind, text: codeText(second) }
    case 'link':
      return link(second, scan(first, false))
    case 'autolink':
      return link(first, [plain(first)])
    case 'url':
      return link(whole, [plain(whole)])
    default:
      return { kind, children: scan(first) }
  }
}

const matchAt = (text: string, at: number, areLinksAllowed: boolean) => {
  const rest = text.slice(at)
  const isInsideWord = /\w/.test(text[at - 1] ?? '')

  for (const entry of PATTERNS) {
    const isLink = ['link', 'autolink', 'url'].includes(entry.kind)
    const needsBoundary = 'isWordBound' in entry || entry.kind === 'url'

    if ((isLink && !areLinksAllowed) || (needsBoundary && isInsideWord)) {
      continue
    }
    const match = entry.pattern.exec(rest)

    if (match) {
      return { span: toSpan(entry.kind, match), length: match[0].length }
    }
  }

  return undefined
}

const scan = (text: string, areLinksAllowed = true): Span[] => {
  const spans: Span[] = []
  let pending = ''
  let at = 0

  while (at < text.length) {
    const found = /[\\`[<*_~h]/i.test(text[at]!) ? matchAt(text, at, areLinksAllowed) : undefined

    if (!found) {
      pending += text[at]
      at += 1
      continue
    }

    if (pending) {
      spans.push(plain(pending))
      pending = ''
    }
    spans.push(found.span)
    at += found.length
  }

  return pending ? [...spans, plain(pending)] : spans
}

const withoutCode = (text: string) => text.replace(/(`+)(?!`)[\s\S]*?[^`]\1(?!`)/g, '')

export const parseInline = (text: string): Span[] | undefined => {
  if (UNSUPPORTED.test(withoutCode(text))) {
    return undefined
  }

  try {
    return scan(text)
  } catch (error) {
    if (error instanceof UnsupportedInline) {
      return undefined
    }
    throw error
  }
}

export const plainText = (spans: readonly Span[]): string =>
  spans.map(span => ('children' in span ? plainText(span.children) : span.text)).join('')

export const hasLink = (spans: readonly Span[]): boolean =>
  spans.some(span => span.kind === 'link' || ('children' in span && hasLink(span.children)))
