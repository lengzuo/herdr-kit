import type { Color } from 'claude-code'

export type Palette = Record<'title' | 'marker' | 'note' | 'warning' | 'link', Color>

const terminalColor = { red: 'ansi256(1)', yellow: 'ansi256(3)', blue: 'ansi256(4)', cyan: 'ansi256(6)', brightBlue: 'ansi256(12)' }

export const PALETTES: Record<'terminal' | 'desktop', Palette> = {
  terminal: {
    title: terminalColor.blue,
    marker: terminalColor.cyan,
    note: terminalColor.yellow,
    warning: terminalColor.red,
    link: terminalColor.brightBlue,
  },
  desktop: { title: 'suggestion', marker: 'success', note: 'warning', warning: 'error', link: 'suggestion' },
}
