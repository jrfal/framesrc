# framesrc guide for agents

How to create, edit and read framesrc designs: the workflow, and everything a file can contain. It's written for AI agents and is just as useful for people. The [spec](https://framesrc.dev/spec/) (`SPEC.md` in this package) is authoritative; this guide is the part you need while working, and points into the spec for edge cases. To build UI code from designs, see [implementing.md](implementing.md).

## Contents

1. [Projects and the command](#projects-and-the-command)
2. [Working on designs](#working-on-designs)
3. [Design files](#design-files)
4. [Nodes](#nodes)
5. [Values](#values)
6. [Layout and sizing](#layout-and-sizing)
7. [References](#references)
8. [Props and variants](#props-and-variants)
9. [Slots](#slots)
10. [Instances](#instances)
11. [Tokens and libraries](#tokens-and-libraries)
12. [Rules that trip people up](#rules-that-trip-people-up)
13. [Not in the format](#not-in-the-format)
14. [A complete example](#a-complete-example)

## Projects and the command

A framesrc **project** is a folder with some of:

```
tokens/**/*.tokens.json   design tokens (DTCG format): colors, spacing, type, radii, shadows
components/<name>.json    one reusable component per file, with props
screens/<name>.json       one complete page or view per file
assets/**                 images and .svg icons, referenced by path
framesrc.config.json      optional: other projects used as libraries
```

It isn't always the repo root: `design/` is common. The files are the source of truth, and visual editors such as Figma (through the framesrc plugin) are views of them. Whatever you write will be opened in an editor, diffed in pull requests and turned into code, so it should be valid, consistent with the project's design system, and minimal in its changes.

The `framesrc` npm package checks, formats and draws designs. Run it as `npx framesrc …`:

| Command | What it does |
|---|---|
| `npx framesrc validate [dir]` | Checks a project against the spec. Exits 1 on errors; warnings (such as literal colors) don't fail it. |
| `npx framesrc format [paths…]` | Rewrites JSON files in the canonical layout, so diffs stay small. `--check` only reports. |
| `npx framesrc render [dir] [-o out.html]` | Draws every screen, and each component's variants, to one HTML page. |

If the command can't run (no network, or the package can't be installed), don't write your own validator or formatter: it takes a long time and checks less. Check your files by hand against this guide, copy the layout of neighboring files (2-space indent, short objects on one line), and tell the user that validation and formatting didn't run, with the command to run later.

## Working on designs

Work in this order. Each step exists because skipping it causes a typical failure.

1. **Learn the design system before drawing anything.** Read the token files, and list the components with their `description` and `props`. If the project has a `framesrc.config.json`, its libraries' tokens and components are available too (components as `alias:name`). Build new designs from these: an instance of an existing button beats a new box that looks like one, and `{color.text.secondary}` beats `#6b7280`. A design that ignores the system looks fine alone but drifts from everything else.

2. **Read one or two existing designs** similar to what you're making. They show the project's conventions: how screens are framed (a fixed root width such as 1024 or 390), how ids are named, which tokens are used for what.

3. **Write the file**, following the rest of this guide. In particular:
   - A design's `name` matches its path: `screens/settings/profile.json` has `"name": "settings/profile"`.
   - Give every node an `id` that says what it is (`header`, `save-button`). When editing, never change an existing `id`: editors and code generators use ids to track nodes.
   - Use instances for anything that exists as a component, and set only props it declares. If a component has a [slot](#slots), put your content into the slot. If a component can't do what you need, add a prop to it, or tell the user. Don't rebuild it from boxes.
   - Use token references for colors, spacing, radii, type and shadows. If the design needs a value the system lacks, add a token to the project's own token file (never a library's) and say so.
   - When editing, change only what the task asks for. Keep key order, values you didn't mean to change, and every `$extensions` entry: it holds other tools' data, such as Figma links.

4. **Check it:** `npx framesrc validate <dir>`. Fix every error, and any new warning in files you wrote, unless there's a reason not to (say what it is). Leave existing problems in files you didn't touch alone, and mention them.

5. **Format it:** `npx framesrc format <the files you wrote>`.

6. **Look at it:** `npx framesrc render <dir> -o <outside the project>/render.html`. If you can view or screenshot a page (a browser tool, or `chrome --headless --screenshot`), look: validation can't tell you that a card collapsed to the width of its text. If you can't, re-read your layout against [Layout and sizing](#layout-and-sizing), especially `hug` vs `fill`.

7. **Report** what you created or changed, any tokens or props you added, any workaround you used for something the format can't express ([Not in the format](#not-in-the-format)), and the validation result.

Don't edit a library's files from a project that uses it. Change the library itself only when asked, in its own folder.

## Design files

A design file is a component (`components/`) or a screen (`screens/`):

```json
{
  "$schema": "https://framesrc.dev/schema/0.2/design.schema.json",
  "formatVersion": "0.2",
  "kind": "screen",
  "name": "settings/profile",
  "description": "What it is and when to use it.",
  "root": { "id": "root", "type": "box", "...": "..." }
}
```

- `kind`, `name`, `root` are required. `name` is the path without folder and extension: lowercase `a-z`, `0-9`, `-`, segments joined by `/`. It must match the file's location, and be unique across components and screens.
- Components may also have `props` and `variants`. Screens may not.
- `formatVersion` is the framesrc version the file was written for. A file that uses [slots](#slots) must declare `"0.2"`. Files without slots can stay at `"0.1"`, which is also the version of a file without `formatVersion`; don't change it in files you aren't otherwise editing.
- `$extensions` (on files and nodes) holds tool-specific data under reverse-domain keys (`com.figma`). Keep it unchanged when editing.

## Nodes

Every node has `id` (required, `[a-z0-9][a-z0-9-]*`, unique in the file) and `type`. Five types:

| `type` | What | Key properties |
|---|---|---|
| `box` | Container | `layout`, `children` (an array, or `"{props.x}"` for a [slot](#slots)), `fill`, `border`, `radius`, `shadow`, `clip` |
| `text` | Text | `text` (required), `style`, `color`, `textAlign` (`start`/`center`/`end`), `maxLines` |
| `image` | Raster image | `src` (required), `alt`, `fit` (`cover`/`contain`/`fill`), plus `fill`, `border`, `radius`, `shadow`, `clip` |
| `vector` | Icon or shape | exactly one of `src` (an .svg) or `path` (SVG path data in a 24×24 box); `fill`, `stroke`, `strokeWidth`, `alt` |
| `instance` | A use of a component | `component` (required), `props` |

All nodes can also have: `name`, `description`, `visible` (`true`/`false`/a boolean prop reference), `opacity` (0–1), `width`, `height`, `minWidth`, `maxWidth`, `minHeight`, `maxHeight`, `position`, `gridColumn`, `gridRow` (spans), `$extensions`.

Only boxes have children. Instances get theirs from the component, and can fill its [slots](#slots).

**Text.** `text` is a string, a string prop reference (`"{props.label}"`), or an array of runs for mixed styling: `["Signed in as ", { "text": "Ada", "style": "{type.label}" }]`. A run object needs `style` and/or `color`, and each replaces the node's value whole. A run's `style` and `color` can (and should) be token references, but its text must be literal: `"{props.name}"` isn't allowed as a run. A line break is `\n`. Text hugs its content; to make it wrap, give it a width (`"fill"` or a number).

**Vectors.** In an .svg file, `currentColor` takes the node's `fill`, so icons can be recolored. Other colors in the file are drawn as they are.

## Values

| Kind | Written as |
|---|---|
| Dimension | Pixels as a number (`16`), or a dimension token reference (`"{space.4}"`) |
| Color | `"#rrggbb"`, `"#rrggbbaa"`, or a color token reference. Prefer tokens: literal colors are warnings. |
| Paint (`fill` of box/image) | A color, or `{ "type": "linear-gradient", "angle": 90, "stops": [{ "color": "…", "position": 0 }, { "color": "…", "position": 1 }] }` (`radial-gradient` has no angle). Angle as in CSS: 0 up, 90 right, default 180. |
| Spacing (`padding`, border `width`) | One dimension, `[vertical, horizontal]`, or `[top, right, bottom, left]` |
| Radius | One dimension, or `[top-left, top-right, bottom-right, bottom-left]` |
| Border | `{ "width": 1, "color": "{color.border.default}", "style": "solid" \| "dashed", "placement": "inside" \| "center" \| "outside" }` |
| Shadow | A shadow token reference, or `[{ "color", "offsetX", "offsetY", "blur", "spread"?, "inset"? }]` |
| Typography (`style`) | A typography token reference, or `{ "fontFamily", "fontSize", "fontWeight", "lineHeight", "letterSpacing" }` (`lineHeight` is a multiplier, e.g. 1.5) |

## Layout and sizing

A box arranges its children with `layout`:

```json
"layout": { "direction": "row", "gap": "{space.2}", "padding": ["{space.2}", "{space.4}"], "align": "center", "justify": "space-between" }
```

| Property | Values |
|---|---|
| `direction` | `row`, `column`, `grid`. Without it, the box has no layout and its children must be absolutely positioned. |
| `gap` | Space between children (in a grid: between columns, and rows unless `rowGap` is set) |
| `padding` | Spacing |
| `align` | Cross axis: `start` (**default**, not stretch), `center`, `end`, `stretch`, `baseline` |
| `justify` | Main axis: `start` (default), `center`, `end`, `space-between` |
| `wrap` | `true` lets row/column children wrap |
| `columns`, `rows`, `rowGap` | Grid only. Tracks are pixels, `"auto"` or `"1fr"`-style fractions. Children fill cells in order; `gridColumn`/`gridRow` set spans. |

`width` and `height` take:

- **`"hug"`** (the default when absent): as small as the content. A box with no `width` is only as wide as its children.
- **`"fill"`**: take the space the parent's layout gives. On the parent's main axis, fill children share the leftover space equally; across it, they stretch to the parent's inner size; in a grid, to the cell.
- **a dimension**: exactly that size; doesn't shrink.

Min/max limits apply after that.

**Absolute position** takes a node out of layout: `"position": { "type": "absolute", "top": 8, "right": 8 }`. Set at least one offset per axis. With `left` and `right` (or `top` and `bottom`) and no fixed size, the node stretches between them. Use it for badges and overlays, not for general layout.

## References

A reference is a **whole** string in braces. `"Hello {props.name}"` is just literal text.

- `{group.token}`: a token, by its dot path across all token files.
- `{props.name}`: a prop of the component this file defines. Components only.

The token type must fit the property:

| Property | Token `$type` |
|---|---|
| `fill`, `color`, `stroke`, colors in paints, borders, shadows | `color` |
| `style` | `typography` |
| `shadow` | `shadow` |
| `fontFamily` / `fontWeight` | `fontFamily` / `fontWeight` |
| `lineHeight` | `number` |
| everything else that takes a reference | `dimension` |

Prop types must fit too: a boolean prop for `visible`, a string prop for `text` and `src`, a `component` prop for an instance's `component`, and a `slot` prop only for a box's `children` or an instance's slot.

## Props and variants

```json
"props": {
  "variant": { "type": "enum", "values": ["primary", "secondary"], "default": "primary" },
  "label": { "type": "string", "default": "Button" },
  "showIcon": { "type": "boolean", "default": false },
  "icon": { "type": "component", "default": "icons/arrow", "allowed": ["icons/arrow", "icons/plus"] }
}
```

- Types: `string`, `number`, `boolean`, `enum` (needs `values` and a `default` from them), `component` (swaps which component an instance shows), `slot` (nodes the instance passes in; see [Slots](#slots)).
- Prop names: a letter, then letters and digits (`showIcon`, not `show-icon`).
- Give every prop a `default` (a slot's is optional, and empty when absent), and use every prop somewhere, through a reference or a variant key.
- Use a prop through a reference: `"text": "{props.label}"`, `"visible": "{props.showIcon}"`, `"component": "{props.icon}"`.

**Variants** change styles by prop value:

```json
"variants": {
  "variant=secondary": { "root": { "fill": "{color.action.secondary}" }, "label": { "color": "{color.text.primary}" } },
  "variant=secondary,size=small": { "label": { "style": "{type.caption}" } }
}
```

- Keys are `prop=value` conditions joined by `,`, all of which must hold. Only `enum` and `boolean` props (`showIcon=true`).
- Values map node ids to properties. A patch can set any property the node's type accepts, except `id`, `type`, `children`, `component`: variants change styles, never structure. A patch for an instance may set its `props`, but not its slots. Patches can only target the component's own nodes, not slot content.
- Every matching patch applies, in file order. Each property is replaced **whole**: a patch that sets `border` replaces the whole border object. Later patches win.
- To show or hide parts, bind `visible` to a boolean prop rather than writing a variant.

## Slots

A slot lets each instance put its own nodes into part of a component: a card's body, a dialog's actions, a list's rows. Use one when the content varies from use to use. For one swappable part, such as an icon, a `component` prop is simpler.

The component declares a `slot` prop, and a box places it by setting its `children` to the reference (`components/layout/panel.json`):

```json
{
  "$schema": "https://framesrc.dev/schema/0.2/design.schema.json",
  "formatVersion": "0.2",
  "kind": "component",
  "name": "layout/panel",
  "description": "A titled section of a page. Put the section's content in body, and its buttons in actions.",
  "props": {
    "title": { "type": "string", "default": "Section" },
    "body": {
      "type": "slot",
      "description": "The section's content.",
      "default": [{ "id": "body-placeholder", "type": "text", "text": "Content", "style": "{type.body}", "color": "{color.text.secondary}" }]
    },
    "actions": { "type": "slot", "description": "Buttons, right-aligned.", "allowed": ["forms/button"] }
  },
  "root": {
    "id": "root",
    "type": "box",
    "width": "fill",
    "layout": { "direction": "column", "gap": "{space.4}", "padding": "{space.4}" },
    "fill": "{color.surface.raised}",
    "radius": "{radius.lg}",
    "children": [
      {
        "id": "header",
        "type": "box",
        "width": "fill",
        "layout": { "direction": "row", "align": "center", "justify": "space-between" },
        "children": [
          { "id": "title", "type": "text", "text": "{props.title}", "style": "{type.heading}", "color": "{color.text.primary}" },
          { "id": "actions", "type": "box", "layout": { "direction": "row", "gap": "{space.2}" }, "children": "{props.actions}" }
        ]
      },
      { "id": "body", "type": "box", "width": "fill", "layout": { "direction": "column", "gap": "{space.2}" }, "children": "{props.body}" }
    ]
  }
}
```

An instance passes an array of nodes for each slot it fills. The [complete example](#a-complete-example) below puts a grid of cards into a panel's `body`.

- **The box that places a slot lays out its content.** Its `layout`, and the content's own `width`/`height`, work exactly as if the nodes were written there. Give the box `"width": "fill"` and a layout, or the content may collapse.
- **A box has either a slot or an array of children.** To put fixed nodes beside slot content, wrap the slot in a box of its own, like `actions` above.
- **Slot content belongs to the file that writes it.** Its ids must be unique in that file, together with all its other nodes and the content of other instances. Its component names, asset paths and `{props.x}` references resolve in that file too. Ids inside the component don't clash with it.
- **Use each slot once** in its component: place it in one box, or pass it on to one inner instance (`"props": { "body": "{props.content}" }`), not both.
- **`allowed`** limits the top-level nodes to instances of those components. Nodes further down can be anything.
- **`default`** is shown when an instance doesn't set the slot. `[]` sets it to empty. A slot without a default is empty.
- Variants can style the box that places a slot, but they can't set a slot or change slot content.
- A slot's name has no special meaning: `children` is an ordinary name.
- Files that declare, place or fill a slot need `"formatVersion": "0.2"`.

## Instances

```json
{ "id": "save", "type": "instance", "component": "forms/button", "props": { "label": "Save", "variant": "primary" }, "width": "fill" }
```

- `props` may only set props the component declares, with valid values. Unset props take the default.
- An instance can't change nodes inside the component. Every customization point must be a prop, including [slots](#slots), the one way to pass in nodes. If you need something the component doesn't offer, add a prop to the component.
- A slot's value is an array of nodes: `"props": { "body": [{ "id": "intro", "type": "text", "text": "Welcome back." }] }`. Those nodes belong to this file.
- An instance may set its own `width`, `height`, min/max, `position`, `gridColumn`, `gridRow`, `opacity`, `visible`. Without its own `width`/`height`, it uses the component root's.
- In a component, an instance's prop value may be a reference to the outer component's prop, which passes it through: `"props": { "label": "{props.actionLabel}" }`.
- A component can't contain itself, directly or indirectly. Screens can't be instanced.

## Tokens and libraries

Token files are standard DTCG:

```json
{
  "color": {
    "$type": "color",
    "text": { "primary": { "$value": "{palette.gray-900}" } }
  },
  "space": { "$type": "dimension", "4": { "$value": { "value": 16, "unit": "px" } } }
}
```

All token files (the project's and its libraries') form one namespace: `{space.4}` works wherever it's defined, and a name defined twice is an error. `props` can't be a top-level group.

`framesrc.config.json` declares libraries: `{ "libraries": { "ds": "../design-system" } }`. Then `"component": "ds:forms/button"` uses the library's button. An unqualified name always means the project's own component. Asset paths and names resolve against the project whose file contains them, so a path a screen passes to a library card's `avatar` prop points into the screen's own `assets/`. Never edit library files from a project that uses them.

## Rules that trip people up

- `align` defaults to `start`, not `stretch`. A column's children are only as wide as their content unless they set `"width": "fill"` (or the column has `"align": "stretch"`).
- `hug` is the default. A card, header or row that should span its container needs `"width": "fill"`.
- `fill` needs a parent layout. A root with `"width": "fill"` means "as wide as wherever it's used": good for components, but a screen's root needs a fixed width such as `1024` or `390`.
- In a grid, a child that hugs doesn't stretch to its cell (unlike CSS). Use `"width": "fill"` to fill the cell.
- Text doesn't wrap until it has a width. Long text in a `fill`-width column needs `"width": "fill"` itself.
- References are whole values. To combine fixed text with a value, make the whole sentence a string prop.
- A run's text can't be a reference (`["Hi ", "{props.name}"]` is an error). Its `style` and `color` can be tokens, and should be.
- Variant keys can only use `enum` and `boolean` props, and patches can't add, remove or reorder nodes. Put every node in the base tree and toggle it with `visible`.
- Slot content's ids share the file's namespace: two instances can't both have a node `title` in their slots. Use ids that say whose content it is (`users-card-title`).
- `{props.x}` in slot content refers to the props of the component the file defines, not to the component whose slot it fills. In a screen, slot content can't use props at all.
- Ids are forever: keep existing ids when editing, and make new ones from the node's name (`save-button`, `save-button-2` if taken).
- `name` must match the file path, and a screen can't have `props`.
- A box with children but no `layout` draws them at undefined positions unless they're absolutely positioned.

## Not in the format

Use these workarounds, and tell the user when you used one:

| Need | Workaround |
|---|---|
| Hover, pressed, focus, disabled states | An enum prop such as `state` (`default`/`hover`/`pressed`), with variants |
| Responsive layouts | One screen file per breakpoint: `screens/team.json`, `screens/team-mobile.json` |
| Themes, dark mode | Token files (DTCG); designs reference semantic tokens and don't change |
| Changing one node inside one instance | Not possible: add a prop to the component |

## A complete example

A component (`components/display/stat-card.json`) using tokens, props, a variant and an instance.:

```json
{
  "$schema": "https://framesrc.dev/schema/0.2/design.schema.json",
  "formatVersion": "0.2",
  "kind": "component",
  "name": "display/stat-card",
  "description": "One number with a label, for dashboards. Use tone=warning when the number needs attention.",
  "props": {
    "label": { "type": "string", "default": "Active users" },
    "value": { "type": "string", "default": "1,204" },
    "tone": { "type": "enum", "values": ["neutral", "warning"], "default": "neutral" },
    "showAction": { "type": "boolean", "default": false }
  },
  "root": {
    "id": "root",
    "type": "box",
    "layout": { "direction": "column", "gap": "{space.2}", "padding": "{space.4}" },
    "width": "fill",
    "fill": "{color.surface.raised}",
    "border": { "width": 1, "color": "{color.border.default}" },
    "radius": "{radius.lg}",
    "children": [
      { "id": "label", "type": "text", "text": "{props.label}", "style": "{type.body}", "color": "{color.text.secondary}" },
      { "id": "value", "type": "text", "text": "{props.value}", "style": "{type.heading}", "color": "{color.text.primary}" },
      {
        "id": "action",
        "type": "instance",
        "component": "forms/button",
        "props": { "label": "View details", "variant": "secondary" },
        "visible": "{props.showAction}"
      }
    ]
  },
  "variants": {
    "tone=warning": { "root": { "border": { "width": 1, "color": "{color.status.warning}" } }, "value": { "color": "{color.status.warning}" } }
  }
}
```

And a screen (`screens/dashboard.json`) using it in a grid, inside the `body` slot of the `layout/panel` from [Slots](#slots):

```json
{
  "$schema": "https://framesrc.dev/schema/0.2/design.schema.json",
  "formatVersion": "0.2",
  "kind": "screen",
  "name": "dashboard",
  "root": {
    "id": "root",
    "type": "box",
    "width": 1024,
    "fill": "{color.surface.page}",
    "layout": { "direction": "column", "gap": "{space.4}", "padding": "{space.6}" },
    "children": [
      {
        "id": "overview",
        "type": "instance",
        "component": "layout/panel",
        "props": {
          "title": "Overview",
          "actions": [{ "id": "export", "type": "instance", "component": "forms/button", "props": { "label": "Export", "variant": "secondary" } }],
          "body": [
            {
              "id": "stats",
              "type": "box",
              "width": "fill",
              "layout": { "direction": "grid", "columns": ["1fr", "1fr", "1fr"], "gap": "{space.4}" },
              "children": [
                { "id": "users", "type": "instance", "component": "display/stat-card" },
                { "id": "errors", "type": "instance", "component": "display/stat-card", "props": { "label": "Errors today", "value": "37", "tone": "warning", "showAction": true } },
                { "id": "uptime", "type": "instance", "component": "display/stat-card", "props": { "label": "Uptime", "value": "99.98%" } }
              ]
            }
          ]
        }
      }
    ]
  }
}
```

The token names here (`color.status.warning`, `type.heading`) are illustrative: use the ones your project defines.
