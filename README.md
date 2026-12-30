# framesrc

framesrc is a file format for UI designs that live in your repo, next to the code they describe. Design tokens, components and screens are plain JSON files, so they're easy to review in a pull request, easy for agents to read and write, and easy for any tool to build on. Visual editors, like Figma through the included plugin, edit the files. **The files are the source of truth, and an editor is a view of them.**

The format is defined in **[SPEC.md](SPEC.md)** (version 0.2, draft). To work with framesrc files, start with the **[agent guide](docs/agent-guide.md)**: the workflow and a compact reference, written for AI agents and useful for anyone. [docs/implementing.md](docs/implementing.md) covers building UI code from designs.

## What it looks like

```
tokens/base.tokens.json        design tokens (DTCG 2025.10)
components/forms/button.json   one component per file
screens/team.json              one screen per file
assets/icons/arrow-right.svg   images and icons
framesrc.config.json           optional: other projects used as libraries
```

A component is a tree of nodes with props:

```json
{
  "kind": "component",
  "name": "forms/button",
  "props": {
    "variant": { "type": "enum", "values": ["primary", "secondary"], "default": "primary" },
    "label": { "type": "string", "default": "Button" }
  },
  "root": {
    "id": "root",
    "type": "box",
    "layout": { "direction": "row", "align": "center", "padding": ["{space.2}", "{space.4}"] },
    "fill": "{color.action.primary}",
    "radius": "{radius.md}",
    "children": [
      { "id": "label", "type": "text", "text": "{props.label}", "style": "{type.label}", "color": "{color.text.on-action}" }
    ]
  },
  "variants": {
    "variant=secondary": { "root": { "fill": "{color.action.secondary}" }, "label": { "color": "{color.text.primary}" } }
  }
}
```

A screen uses it through an instance, setting only the props the component declares:

```json
{ "id": "invite", "type": "instance", "component": "forms/button", "props": { "label": "Invite member" } }
```

In short:

- five node types: `box`, `text`, `image`, `vector` and `instance`;
- layout and sizing words from CSS: flex and grid, with `hug`, `fill` or a fixed size;
- values are tokens (`{color.text.primary}`), component props (`{props.label}`) or literals;
- rich text is an array of runs, each with its own style or color;
- variants are style patches on top of the base tree;
- a project can use another project's components and tokens as a library (`ds:forms/button`);
- tool-specific data goes in `$extensions`, which every tool keeps.

See [`example/`](example/) for a small design system with a screen, and [`example-app/`](example-app/) for a project that uses it as a library.

## Tools

The `framesrc` package on npm has a command for working with projects:

```
npx framesrc validate [dir] [--strict]    # check a project
npx framesrc render [dir] [-o out.html]   # render it to HTML/CSS
npx framesrc format [paths...] [--check]  # rewrite JSON files in canonical form
npx framesrc serve [dir]                  # serve it to the Figma plugin
```

- **`validate`** checks the schema and the rules in [SPEC.md §12.1](SPEC.md#121-validators). It exits with code 1 on errors, so it can run in CI or a pre-commit hook. `--strict` makes literal colors an error rather than a warning.
- **`render`** turns a project's screens into static HTML, plus a sheet showing each component's variants. It's the reference for how designs should look.
- **`format`** writes files the canonical way ([SPEC.md §13](SPEC.md#13-canonical-formatting)), so diffs stay small. `--check` only reports, for CI.
- **`serve`** is the local server for the framesrc Figma plugin, which pulls a project into Figma and pushes edits back. Run it in your repo and keep it running while you use the plugin. In a new repo the folder can start empty, and the first push creates the files. It listens on `http://localhost:4400`. See [plugin/README.md](plugin/README.md#using-the-plugin). The plugin sends your designs only to that server; see its [privacy policy](plugin/PRIVACY.md).

The same tools are functions you can import, with TypeScript types for the API and for design files:

```js
import { validate, render, formatJson } from "framesrc";

const { ok, errors } = validate("design");
for (const e of errors) console.log(`${e.file}: ${e.message}`);
```

### For AI agents

The package includes the [agent guide](docs/agent-guide.md), at `node_modules/framesrc/docs/agent-guide.md` once installed and at https://framesrc.dev/docs/agent-guide.md. Point your agent at it, for example from your project's `AGENTS.md` or `CLAUDE.md`. For Claude, [`skills/framesrc/`](skills/framesrc/) is a skill that does this for you: copy it into `.claude/skills/` in your project or home folder.

The JSON Schemas are published at `https://framesrc.dev/schema/0.2/` and included in the package (`framesrc/schema/design.schema.json`). Point a file's `$schema` at `https://framesrc.dev/schema/0.2/design.schema.json` to get validation in your editor. The 0.1 schemas stay at `https://framesrc.dev/schema/0.1/`.

## Status

framesrc is at 0.2. Until 1.0, any release may change the format; [SPEC.md §11](SPEC.md#11-versioning) describes the versioning rules, including what 1.0 will promise. Known gaps, such as interaction states and responsive layouts, are listed in [SPEC.md §14](SPEC.md#14-not-in-02). Changes between versions are in the [changelog](CHANGELOG.md).

## License

Copyright © the framesrc authors.

- The specification ([SPEC.md](SPEC.md)) is licensed under [Creative Commons Attribution 4.0](LICENSE-SPEC) (CC-BY-4.0). You can copy, adapt and republish it, including commercially, as long as you credit it.
- Everything else, including the schemas, tools, Figma plugin and examples, is licensed under the [Apache License 2.0](LICENSE).
