import { describe, expect, test } from 'claude-code/testing'

import { PALETTES } from '../hooks/palette'

const REPLY = {
  plugin: 'easy-read',
  component: 'AssistantMessage',
  requestId: 'reply',
} as const
const TEXT = 'Intro.\n\n## Title\n- one\n- two\n\nSee [docs](https://a.dev).\n\nNote: n\n\nWarning: w\n\n```ts\nlet a\n```\n\n| a | b |\n|---|---|\n| 1 | 2 |'
const props = (text: string) => ({ text, isFirstOfReply: true })

describe('reply', () => {
  for (const surface of ['terminal', 'desktop'] as const) {
    test(`draws each element on ${surface}`, async $ => {
      const ui = await $.ui.mount({ ...REPLY, surface, props: props(TEXT) })
      const palette = PALETTES[surface]
      const propsOf = async (type: string, text: string | RegExp) => (await ui.find({ type, text }))?.props

      expect(await propsOf('Text', /^Title$/)).toMatchObject({ color: palette.title, weight: 'bold' })
      expect(await propsOf('Text', /^•$/)).toMatchObject({ color: palette.marker })
      expect((await ui.findAll({ type: 'Text' })).filter(text => text.props.underline)).toMatchObject([
        { props: { color: palette.link } },
      ])
      expect(await propsOf('Link', 'docs')).toMatchObject({ href: 'https://a.dev' })
      expect(await propsOf('Text', /^Note:$/)).toMatchObject({ color: palette.note })
      expect(await propsOf('Text', /^Warning:$/)).toMatchObject({ color: palette.warning })
      expect(await propsOf('Markdown', '```ts\nlet a\n```')).toBeDefined()
      await ui.unmount()
    })
  }

  test('draws a terminal table with no lines between its rows', async $ => {
    const table = '| File | Tries |\n|---|--:|\n| a.png | 1 |\n| b | 30 |'
    const rowsAt = async (columns: number) => {
      const ui = await $.ui.mount({ ...REPLY, surface: 'terminal', props: props(table), viewport: { columns, rows: 40 } })
      const texts = (await ui.findAll({ type: 'Text', text: /^[┌│├└]/ })).map(text => text.text)

      await ui.unmount()

      return texts
    }

    expect(await rowsAt(80)).toEqual(['┌───────┬───────┐', '│ File  │ Tries │', '├───────┼───────┤', '│ a.png │     1 │', '│ b     │    30 │', '└───────┴───────┘'])
    expect(await rowsAt(20)).toEqual([])
  })

  test('ends the link style before the next word', async $ => {
    const ui = await $.ui.mount({ ...REPLY, surface: 'terminal', props: props('A [b](https://a.dev) c') })

    expect(await ui.find({ type: 'Text', text: '\u00a0c' })).toBeDefined()
    await ui.unmount()
  })

  test('keeps the reply dot in the terminal only', async $ => {
    const hasDot = async (surface: 'terminal' | 'desktop', isFirstOfReply: boolean) => {
      const ui = await $.ui.mount({ ...REPLY, surface, props: { ...props('# T'), isFirstOfReply } })
      const dot = await ui.find({ type: 'Text', text: '⏺' })

      await ui.unmount()

      return dot !== undefined
    }

    expect(await hasDot('terminal', true)).toBe(true)
    expect(await hasDot('terminal', false)).toBe(false)
    expect(await hasDot('desktop', true)).toBe(false)
  })

  test('shows the original where it styles nothing', async ($, on) => {
    on('ui.render', ($, e) => {
      const { Text } = $.ui.resolve(e)

      return <Text>engine</Text>
    })

    for (const reply of [
      { surface: 'desktop', props: props('Plain words.') },
      { surface: 'terminal', props: props('# T\n\n[a][b]\n\n[b]: https://a.dev') },
      { surface: 'terminal', props: { ...props('# T'), isSummary: true } },
      { surface: 'mobile', props: props('# T') },
    ] as const) {
      const ui = await $.ui.mount({ ...REPLY, ...reply })

      expect((await ui.find({ type: 'Text' }))?.text).toBe('engine')
      await ui.unmount()
    }
  })

  test('sets the Desktop type sizes', async ($, on) => {
    const styles: unknown[] = []

    on('theme.set', (_, e) => {
      styles.push(e.style)

      return { value: { isDrawn: true, requestId: 'theme' } }
    })
    on('session.start', (_, e) => ({ cwd: e.cwd }))
    await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })

    expect(styles).toEqual([{ Heading: { fontSize: 20, fontWeight: 'bold' }, Text: { fontSize: 16, lineHeight: 26 } }])
  })
})
