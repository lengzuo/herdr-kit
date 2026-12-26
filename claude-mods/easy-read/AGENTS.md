# easy-read

A Claude Code mod that restyles replies in the terminal and in the Desktop Code tab.

- `hooks/blocks.ts` splits a reply into blocks. `hooks/inline.ts` reads the text in a block.
- `hooks/table.ts` lays out terminal tables. A table that is too wide or has wide characters keeps the default look.
- `hooks/palette.ts` holds the colors. Terminal colors are palette numbers (`ansi256(0)` to `ansi256(15)`), so they follow the terminal theme. Names such as `blue` do not: Claude Code sends a fixed color for them.
- `hooks/register.tsx` draws the blocks. Anything it does not style goes to `Markdown` or to `next(e)`.

Checks:

1. `claude plugin validate .`
2. `claude plugin test .`
3. `claude --plugin-dir .`, then ask for a reply with every element.
