import { describe, expect, test } from 'claude-code/testing'

import { parseBlocks } from '../hooks/blocks'

const kinds = (text: string) => parseBlocks(text)?.map(block => block.kind)

describe('blocks', () => {
  test('reads each element', async () => {
    expect(kinds('Intro.\n\n## Title\n- one\n- two\n\nSee [docs](https://a.dev).\n\nNote: n\n\nWarning: w\n\n```ts\n# not a title\n- not a list\n```\n\n| a | b |\n|---|---|\n| 1 | 2 |'))
      .toEqual(['markdown', 'title', 'list', 'prose', 'note', 'note', 'markdown', 'table'])
  })

  test('keeps an open fence whole', async () => {
    expect(kinds('```ts\n# a\n\n- b')).toEqual(['markdown'])
  })

  test('keeps a longer fence whole', async () => {
    expect(kinds('````md\n```\n# a\n```\n````\n# b')).toEqual(['markdown', 'title'])
  })

  test('nests and numbers a list', async () => {
    expect(parseBlocks('1. a\n   - b\n     more\n1. c')).toEqual([
      {
        kind: 'list',
        items: [
          { marker: '1.', depth: 0, text: 'a' },
          { marker: '•', depth: 1, text: 'b\nmore' },
          { marker: '2.', depth: 0, text: 'c' },
        ],
      },
    ])
  })

  test('splits lists that change their marker', async () => {
    for (const gap of ['\n', '\n\n']) {
      expect(parseBlocks(`- a\n  - b${gap}1. c\n2. d`)).toMatchObject([
        { items: [{ marker: '•' }, { marker: '•', depth: 1 }] },
        { items: [{ marker: '1.' }, { marker: '2.' }] },
      ])
    }
  })

  test('leaves a list that holds code to the engine', async () => {
    expect(parseBlocks('- a\n  ```sh\n  ls\n\n  pwd\n  ```\n- b\n\n# T')).toMatchObject([
      { kind: 'markdown', source: '- a\n  ```sh\n  ls\n\n  pwd\n  ```\n- b' },
      { kind: 'title' },
    ])
  })

  test('leaves quotes, rules, html and underlined titles to the engine', async () => {
    for (const text of ['> quote\nlazy', '---', '* * *', '<details>\nx\n</details>', 'Title\n===', '    code']) {
      expect(kinds(text)).toEqual(['markdown'])
    }
  })

  test('takes bold note labels and only at the start of a line', async () => {
    expect(parseBlocks('**Note:** a')).toMatchObject([{ tone: 'note', label: 'Note:', spans: [{ text: 'a' }] }])
    expect(parseBlocks('**Warning**: a')).toMatchObject([{ tone: 'warning', label: 'Warning:' }])
    expect(kinds('Take Note: a')).toEqual(['markdown'])
  })

  test('leaves a table with wide characters or images to the engine', async () => {
    for (const cell of ['日本', '👍', '![a](https://a.dev/b.png)']) {
      expect(kinds(`| a |b|\n|---|---|\n| ${cell} | c |`)).toEqual(['markdown'])
    }
  })

  test('gives up on reference links', async () => {
    expect(parseBlocks('See [a][b]\n\n[b]: https://a.dev')).toBeUndefined()
  })

  test('leaves links that are not web links to the engine', async () => {
    expect(kinds('See [a](src/a.ts)')).toEqual(['markdown'])
  })

  test('never throws on a reply cut at any character', async () => {
    const text = '# T `c`\n\n1. a\n   - **b** [l](https://a.dev/x_(y))\n\nNote: *n* ~~s~~\n\n| a | b |\n|---|\n\n~~~\nx\n~~~\n\\*z\\* https://b.dev.'

    for (let end = 0; end <= text.length; end += 1) {
      parseBlocks(text.slice(0, end))
    }
    expect(kinds(text)).toEqual(['title', 'list', 'note', 'markdown', 'prose'])
  })
})
