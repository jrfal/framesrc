---
name: framesrc
description: Create, edit, read and implement UI designs stored as framesrc files (JSON design tokens, components and screens that live in a repo next to the code). Use this whenever a project has framesrc files (a framesrc.config.json, *.tokens.json under tokens/, or component and screen JSON under components/ and screens/), whenever the user asks to design, mock up, lay out or change a screen, page or component in such a project, and whenever they ask to build UI code from those designs or to check code against them. Also use it when someone mentions framesrc by name.
---

# framesrc

framesrc keeps UI designs in a repo as plain JSON: tokens in `tokens/`, components in `components/`, screens in `screens/`, often under a folder such as `design/`. The files are the source of truth, and editors such as Figma are views of them.

Before you write, edit or implement a design, read the framesrc agent guide. It has the workflow (learn the design system, write, validate, format, render, report) and a compact reference to everything a file can contain:

- `node_modules/framesrc/docs/agent-guide.md` if the project has the `framesrc` package installed;
- otherwise https://framesrc.dev/docs/agent-guide.md.

To build UI code from designs, also read `docs/implementing.md` from the same place.

Check your work with the `framesrc` command: `npx framesrc validate <dir>`, then `npx framesrc format <files>`, then `npx framesrc render <dir> -o <outside the project>/render.html` and look at the result if you can view pages. If the command can't run, say so in your report instead of writing your own validator.
