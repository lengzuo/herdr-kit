import { describe, expect, test } from 'claude-code/testing'

import { parseInline } from '../hooks/inline'

describe('inline', () => {
  test('reads styles, code and links', async () => {
    expect(parseInline('a **b `**`** *c* `d_e_` [f](https://a.dev/x_(y) "t")')).toEqual([
      { kind: 'text', text: 'a ' },
      { kind: 'bold', children: [{ kind: 'text', text: 'b ' }, { kind: 'code', text: '**' }] },
      { kind: 'text', text: ' ' },
      { kind: 'italic', children: [{ kind: 'text', text: 'c' }] },
      { kind: 'text', text: ' ' },
      { kind: 'code', text: 'd_e_' },
      { kind: 'text', text: ' ' },
      { kind: 'link', href: 'https://a.dev/x_(y)', children: [{ kind: 'text', text: 'f' }] },
    ])
  })

  test('leaves the period outside a bare link', async () => {
    expect(parseInline('https://a.dev/b.')).toEqual([
      { kind: 'link', href: 'https://a.dev/b', children: [{ kind: 'text', text: 'https://a.dev/b' }] },
      { kind: 'text', text: '.' },
    ])
  })

  test('keeps names, sums and escapes as text', async () => {
    const shown = (text: string) => parseInline(text)?.map(span => ('text' in span ? span.text : span.kind)).join('')

    expect(shown('snake_case_name')).toBe('snake_case_name')
    expect(shown('2 * 3 * 4')).toBe('2 * 3 * 4')
    expect(shown('\\*a\\*')).toBe('*a*')
  })

  test('gives up on images and html', async () => {
    expect(parseInline('![a](https://a.dev/b.png)')).toBeUndefined()
    expect(parseInline('a<br>b')).toBeUndefined()
    expect(parseInline('`<br>`')).toBeDefined()
  })
})
