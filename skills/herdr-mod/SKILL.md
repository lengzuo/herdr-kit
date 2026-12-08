---
name: herdr-mod
description: "Customize the Herdr desktop app through its files in ~/.config/herdr-app: write or change a mod (panel, sidebar, pane header, board, dialog), a layout, key bindings (keys.json), settings.json or a theme. Use when the user asks to add, change, restyle, move or debug a part of the Herdr window, to rebind a Herdr key, or to work on the mods in herdr-kit (briefing, pane-id, spaces-id). Not for the hooks or plugins of Claude Code."
---

# herdr-mod: the interface of the Herdr app is files

Home is `${HERDR_APP_HOME:-$HOME/.config/herdr-app}`. The app redraws from
these files within one second of a save.

## 1. Read the guide first

1. Read `AGENTS.md` in the home folder. The app writes it on each start, so
   it agrees with the installed version. It is long: read the sections that
   your change needs (`grep -n '^## ' AGENTS.md` lists them).
2. Read `AGENTS.local.md` in the same folder if it exists. It holds the notes
   of the user about this machine.
3. For the API of a mod, read `herdr.d.ts` and `gpui-kit.d.ts` in the home
   folder. Never edit these three generated files.

Mods use gpui-kit JavaScript. They have no HTML, no CSS, no Node APIs and no
`setTimeout`.

## 2. Rules

- Shipped mods and layouts belong to Herdr. An update replaces them. Clone
  before you edit: `herdr-app do mod.clone ...` or `herdr-app do layout.clone ...`
  (`herdr-app commands` shows the arguments).
- Make only the change that the user asked for. Do not touch other mods,
  keys or settings.
- Use the colors of the theme. Do not keep a `cx` after its callback returns.
- Guard process side effects in `init()` with `if (checking()) return;`.
- A mod from herdr-kit has its source in the kit folder. Edit the kit copy,
  then run `./install.sh` from the kit, so the two copies agree.

## 3. Verify each change (sandbox off)

```sh
herdr-app check "${HERDR_APP_HOME:-$HOME/.config/herdr-app}/mods/<name>"
herdr-app status                 # "errors" must be empty
herdr-app shot <scratchpad>/mod.png
```

1. `check` must exit 0. A broken save keeps the old version on screen, so a
   screen that still works is not proof.
2. Read the picture from `shot`. Look for clipped text, wrong spacing and
   wrong colors. Correct each visual defect in the same task.
3. Do not report a mod as done without a `check` that passed and a picture
   that you examined.

Never send pointer or key events to the real display of the user.
