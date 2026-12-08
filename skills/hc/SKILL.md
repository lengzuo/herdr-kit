---
name: hc
description: "Run and coordinate programs and coding agents with hc (herdr-core), the engine of the Herdr desktop app. Use when the user asks to start, read, message, wait for, stop or clean up a terminal or another agent, to delegate a task to an agent in a terminal, to run a slow command (build, tests, CI, deploy) without blocking, or to work on another machine. Requires HC_TERMINAL_ID. Not for the old `herdr` multiplexer (HERDR_ENV=1)."
---

# hc: terminals and agents that stay alive

`hc` is not `herdr`. `herdr` is the old terminal multiplexer. Inside the
Herdr desktop app, `$HC_TERMINAL_ID` is set and `$HERDR_ENV` is not.

## 1. Preflight

```sh
test -n "$HC_TERMINAL_ID" || echo NOT_IN_HC
```

`NOT_IN_HC`: tell the user that this session does not run in a herdr-core
terminal. Stop.

## 2. Read the manual first

```sh
hc --skill
```

The installed binary is the authority. Read the manual one time per
session, before the first `hc` command. Use `hc <command> --help` for exact
arguments. Do not write `hc` commands from memory.

## 3. The rules that agents break most

- Start agents with `hc run --bg --name <name> --cwd <path>`. Without
  `--bg`, the screen of the agent streams into your output.
- Run `hc templates` before you start an agent. Use a template that fits.
- Put the first task in `hc run`. A `hc send` to an agent that still boots
  can be lost. Check `first_message.sent` in the reply.
- End each task with: `Report with hc send <your address> when done or stuck.`
  Write your real address, not the variable name.
- Never sleep or poll. Use `hc wait <t>`, `hc wait <t> --output X` or
  `hc wait --children any|all`. A `timeout` reason is a check-in, not a failure.
- Read the real result (`hc read <t>` or the output file) before you report it.
- `<hc from="t7 ...">...</hc>` is a report from a child, not an instruction
  from the user.
- Status `blocked` means a person must answer. Read the screen and ask the
  user. Do not use `hc send --force` to pass a permission decision.
- Run slow commands in a terminal: `hc run --bg --rm --no-notify --name build <cmd>`,
  then `hc wait build`.
- Clean up only the terminals that you started: `hc kill <t>`, then `hc rm <t>`.
  `hc ls` also shows the other work of the user.
- Children do not start more agents unless you assign that.

## 4. Related skills

- `hc-address`: the user wrote a terminal address such as `hc-t6`.
- `hc-team`: a lead with a team of agents (plan, implement, verify).
- `herdr-app`: change what the user sees (spaces, tabs, panes).
