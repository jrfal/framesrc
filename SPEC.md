# framesrc 0.2

**Status: draft.** framesrc is pre-1.0: any 0.x release may change the format, as described in [Versioning](#11-versioning).

Copyright © the framesrc authors. This specification is licensed under [CC-BY-4.0](LICENSE-SPEC). The JSON Schemas and the reference implementation are licensed under [Apache-2.0](LICENSE).

framesrc is a file format for UI designs that live in a code repository, next to the code they describe. A project holds design tokens, components and screens as JSON files. People and agents read and write those files directly, and visual editors edit them. The files are the source of truth, and an editor is a view of them.

This document defines the format for people who build tools that read, write or edit it: validators, renderers, code generators, editors and editor plugins. The JSON Schemas in [`schema/`](schema/) check the structure of files. This document defines what files mean, and the rules a schema can't express.

## Contents

1. [Conventions](#1-conventions)
2. [Projects](#2-projects)
3. [Design files](#3-design-files)
4. [Nodes](#4-nodes)
5. [Values](#5-values)
6. [Layout and sizing](#6-layout-and-sizing)
7. [References](#7-references)
8. [Components: props and variants](#8-components-props-and-variants)
9. [Instances](#9-instances)
10. [Extensions](#10-extensions)
11. [Versioning](#11-versioning)
12. [Conformance](#12-conformance)
13. [Canonical formatting](#13-canonical-formatting)
14. [Not in 0.2](#14-not-in-02)

## 1. Conventions

The key words MUST, MUST NOT, SHOULD, SHOULD NOT and MAY are used as described in [RFC 2119](https://www.rfc-editor.org/rfc/rfc2119) and [RFC 8174](https://www.rfc-editor.org/rfc/rfc8174) when they appear in capitals.

- A **project** is a folder of framesrc files ([§2](#2-projects)).
- A **design file** is a component or a screen ([§3](#3-design-files)).
- A **tool** is any program that reads or writes framesrc files. An **editor** is a tool that reads files, lets a person change them, and writes them back.
- All lengths are in CSS pixels.

The [reference implementation](#reference-implementation) is the validator, renderer and canonical formatter in [`lib/`](lib/), published on npm as `framesrc`. Where this document and the reference renderer disagree, this document wins, and the disagreement is a bug to report.

## 2. Projects

### 2.1 Layout

A project is a folder with this layout. Every part is optional, but a project with no tokens, components or screens is empty.

| Path | Contents |
|---|---|
| `tokens/**/*.tokens.json` | Design tokens in the [DTCG 2025.10](https://www.designtokens.org/) format |
| `components/**/*.json` | One component per file |
| `screens/**/*.json` | One screen per file |
| `assets/**` | Images and SVG files, referenced by path |
| `framesrc.config.json` | Project settings, currently only libraries ([§2.4](#24-libraries)) |

Paths in files (asset `src` values) are relative to the project folder and use `/` as the separator.

### 2.2 Names

Every design file has a `name`: lowercase segments of `a-z`, `0-9` and `-`, separated by `/`, such as `forms/button`.

- A component named `N` MUST be stored at `components/N.json`, and a screen named `N` at `screens/N.json`.
- Names MUST be unique within a project, across components and screens.

### 2.3 Tokens

Token files follow DTCG 2025.10 without changes. Tools MUST treat all token files of a project, plus those of its libraries ([§2.4](#24-libraries)), as one token set: a token's name is its dot path (`color.text.primary`) regardless of which file defines it.

- A token name MUST NOT be defined more than once in that set.
- `props` MUST NOT be used as a top-level token group, because `{props.…}` refers to component props ([§7](#7-references)).
- A token file MAY have `$extensions` at its root, as DTCG allows on any group. Tools use it for data about the file as a whole ([§10](#10-extensions)).

### 2.4 Libraries

A project can use components and tokens from other projects, called libraries. It declares them in `framesrc.config.json` ([schema](schema/config.schema.json)):

```json
{ "libraries": { "ds": "../design-system" } }
```

- Each key is an **alias**, matching `[a-z0-9][a-z0-9-]*`. Each value is the path to the library's project folder, relative to the config file. That folder MUST exist.
- A library can declare its own libraries. Tools MUST load a library that is reached more than once only once, and MUST report a cycle as an error.
- Tools MUST NOT write to a library's files on behalf of a project that uses it.
- Pinning a library's version is outside this format. Use a package manager or a git submodule.

#### Name resolution

A component name MAY be qualified with an alias: `ds:forms/button` names the component `forms/button` of the library `ds`. An unqualified name always names the project's own component, even if a library has a component with the same name.

**Every name and asset path resolves against the project whose file contains it.** A library's own files use unqualified names and their own `assets/` paths, and they mean the same thing whether you open the library itself or a project that uses it. This also applies to prop values ([§8](#8-components-props-and-variants)):

- a prop's default resolves against the project of the component that declares it;
- a value an instance sets resolves against the project of the file that contains the instance.

For example, a library card's default avatar path refers to the library's `assets/`. An avatar path that a project's screen passes to that card refers to the project's `assets/`.

Library screens can't be referenced, just like the project's own screens.

## 3. Design files

A design file is a JSON object ([schema](schema/design.schema.json)):

| Property | Required | Meaning |
|---|---|---|
| `kind` | yes | `"component"` or `"screen"` |
| `name` | yes | See [§2.2](#22-names) |
| `root` | yes | The root [node](#4-nodes) |
| `formatVersion` | no | The framesrc version the file was written for, e.g. `"0.2"` ([§11](#11-versioning)) |
| `$schema` | no | A URL or relative path to the JSON Schema, for editors that validate as you type |
| `description` | no | What the design is and when to use it. Written for people and agents. |
| `props` | components only | The component's inputs ([§8](#8-components-props-and-variants)) |
| `variants` | components only | Style patches selected by prop values ([§8.3](#83-variants)) |
| `$extensions` | no | Tool-specific data ([§10](#10-extensions)) |

A **screen** is a complete page or view. It MUST NOT have `props` or `variants`.

A **component** is a reusable part. Other designs use it through [instances](#9-instances).

## 4. Nodes

A design is a tree of nodes. There are five node types:

| `type` | What it is | Children |
|---|---|---|
| `box` | A container: background, border and layout of its children | yes: an array, or a [slot](#84-slots) |
| `text` | A run of text in one style | no |
| `image` | A raster image | no |
| `vector` | An icon or shape | no |
| `instance` | A use of a component | no (the component provides them, and the instance can fill its [slots](#84-slots)) |

### 4.1 Properties of every node

| Property | Meaning |
|---|---|
| `id` | Required. Matches `[a-z0-9][a-z0-9-]*`, unique within the file, including nodes in [slot content](#84-slots). |
| `type` | Required. One of the five types. |
| `name` | A readable label. Defaults to the `id`. |
| `description` | Notes for people and agents. |
| `visible` | `true` (default), `false`, or a boolean prop reference. An invisible node MUST NOT be drawn and MUST NOT take part in layout. |
| `opacity` | 0 to 1, default 1. Applies to the node and everything inside it. |
| `width`, `height` | `"hug"`, `"fill"`, or a fixed [dimension](#52-dimensions). See [§6.2](#62-sizing). |
| `minWidth`, `maxWidth`, `minHeight`, `maxHeight` | Dimensions that limit the size the node would otherwise get. |
| `position` | Takes the node out of its parent's layout ([§6.4](#64-absolute-position)). |
| `gridColumn`, `gridRow` | In a grid, the number of columns or rows the node spans. Default 1. |
| `$extensions` | Tool-specific data ([§10](#10-extensions)). |

`id` identifies a node for its whole life. Tools MUST NOT change an existing node's `id`. They MUST NOT derive ids from their own internal identifiers. A tool that creates a node SHOULD derive the new `id` from the node's name, made unique within the file.

### 4.2 `box`

| Property | Meaning |
|---|---|
| `layout` | How children are arranged ([§6.1](#61-layout)). Without it, children SHOULD be absolutely positioned ([§6.4](#64-absolute-position)). |
| `children` | An array of nodes, drawn in order: later children paint over earlier ones. In a component, it MAY instead be a reference to a `slot` prop ([§8.4](#84-slots)). |
| `fill` | A [paint](#54-paint) for the background. |
| `border` | A [border](#55-border). |
| `radius` | Corner radius: one dimension, or four in CSS order (top-left, top-right, bottom-right, bottom-left). |
| `shadow` | A [shadow](#56-shadow). |
| `clip` | `true` hides any part of a child that extends outside the box. Default `false`. |

### 4.3 `text`

| Property | Meaning |
|---|---|
| `text` | Required. A literal string, a reference to a string prop, or an array of [runs](#431-runs). |
| `style` | [Typography](#57-typography). |
| `color` | A [color](#53-colors). |
| `textAlign` | `start` (default), `center` or `end`. |
| `maxLines` | Text beyond this many lines is cut off with an ellipsis. |

A text node hugs its content unless it sets a `width`. With a fixed or `fill` width, text wraps at that width. A line break in the text is written `\n`.

#### 4.3.1 Runs

To give parts of a text different styles, write `text` as an array of runs:

```json
{
  "id": "summary",
  "type": "text",
  "style": "{type.body}",
  "color": "{color.text.secondary}",
  "text": ["Showing ", { "text": "3 people", "style": "{type.label}", "color": "{color.text.primary}" }, " in your team"]
}
```

- A run is a string, or an object with `text` (a string) and either or both of `style` and `color`.
- The node's text is the runs' text joined in order.
- A run is drawn with the node's `style` and `color`, except where the run sets its own. Each property a run sets replaces the node's value for that property **whole**: a run's `style` replaces the node's entire typography, not just the parts it mentions.
- A run's text MUST be a literal. References aren't allowed in runs ([§14](#14-not-in-02)), so a run that is only a reference, such as `"{props.name}"`, is an error.
- The array MUST have at least one run. Writers SHOULD use a plain string when every run would have the node's style, and SHOULD merge neighboring runs that have the same style.

The node's other properties, including `textAlign` and `maxLines`, apply to the whole text.

### 4.4 `image`

| Property | Meaning |
|---|---|
| `src` | Required. Path to an image file in the project, or a reference to a string prop holding one. |
| `alt` | A text description. |
| `fit` | How the image fills the node's box: `cover` (default) fills the box and crops; `contain` fits inside the box; `fill` stretches to the box. |
| `fill`, `border`, `radius`, `shadow`, `clip` | As for `box`. `fill` paints behind the image. |

An image has no layout and no children.

### 4.5 `vector`

A vector has exactly one of:

- `src`: path to an `.svg` file in the project, or a reference to a string prop holding one;
- `path`: SVG path data, drawn in a 24×24 coordinate space scaled to the node's size.

| Property | Meaning |
|---|---|
| `fill` | A color. In an SVG file, `currentColor` takes this color, so icons can be recolored. For `path`, it fills the shape. |
| `stroke`, `strokeWidth` | For `path`: stroke color and width. |
| `alt` | A text description. |

Colors written into an SVG file other than `currentColor` are drawn as they are.

### 4.6 `instance`

| Property | Meaning |
|---|---|
| `component` | Required. A component name ([§2.4](#name-resolution)), or a reference to a `component` prop. |
| `props` | Values for the component's props. A `slot` prop's value is an array of nodes ([§8.4](#84-slots)). |

An instance MAY also set the sizing and position properties of [§4.1](#41-properties-of-every-node): `width`, `height`, the min and max limits, `position`, `gridColumn`, `gridRow`, `opacity` and `visible`. See [§9](#9-instances).

## 5. Values

Wherever this section allows a token reference, a prop reference is also allowed ([§7](#7-references)).

### 5.1 Whole values

A string value is either a whole reference, such as `"{color.text.primary}"`, or a literal. Tools MUST NOT interpret references inside a longer string: `"Hello {props.name}"` is the literal text `Hello {props.name}`.

### 5.2 Dimensions

A dimension is a number of pixels, or a reference to a `dimension` token.

### 5.3 Colors

A color is `#RRGGBB`, `#RRGGBBAA`, or a reference to a `color` token. Files SHOULD use tokens. The reference validator warns about literal colors.

### 5.4 Paint

A paint is a color or a gradient:

```json
{ "type": "linear-gradient", "angle": 90, "stops": [{ "color": "{palette.blue-600}", "position": 0 }, { "color": "#ffffff", "position": 1 }] }
```

- `type`: `linear-gradient` or `radial-gradient`.
- `angle`: linear only. Degrees, as in CSS: 0 points up, 90 points right. Default 180 (top to bottom).
- `stops`: two or more, each with a `color` and a `position` from 0 to 1.

A radial gradient is centered in the node. How far it extends isn't defined yet ([§14](#14-not-in-02)).

### 5.5 Border

```json
{ "width": 1, "color": "{color.border.default}", "style": "solid", "placement": "inside" }
```

- `width`: one dimension, `[vertical, horizontal]`, or four in CSS order (top, right, bottom, left).
- `color`: a color.
- `style`: `solid` (default) or `dashed`.
- `placement`: `inside` (default), `center` or `outside` the node's edge. A border doesn't change the node's size. Whether an inside border takes space from the node's children isn't defined yet ([§14](#14-not-in-02)).

### 5.6 Shadow

A reference to a DTCG `shadow` token, or an array of shadows. Each has `color`, `offsetX`, `offsetY`, `blur`, and optionally `spread` (default 0) and `inset` (default `false`), with the meanings DTCG gives them. Shadows are drawn in array order, the first on top.

### 5.7 Typography

A reference to a DTCG `typography` token, or an object with any of `fontFamily`, `fontSize`, `fontWeight` (1 to 1000), `lineHeight` (a multiple of the font size, as in DTCG) and `letterSpacing`. Each of these MAY itself be a reference.

## 6. Layout and sizing

framesrc layout follows CSS flexbox and grid, with the differences this section states. A renderer that maps it to CSS gets the same result, apart from those differences.

### 6.1 Layout

A box's `layout` arranges its children (other than absolutely positioned ones):

| Property | Meaning |
|---|---|
| `direction` | `row`, `column` or `grid`. Without it, the box has no layout ([§4.2](#42-box)). |
| `gap` | Space between children. In a grid, the space between columns, and between rows unless `rowGap` is set. |
| `rowGap` | Grid only: space between rows. |
| `padding` | Space inside the box's edges: one dimension, `[vertical, horizontal]`, or four in CSS order. |
| `align` | Row and column: alignment across the main axis, like CSS `align-items`: `start` (default), `center`, `end`, `stretch` or `baseline`. Grid: alignment of children in their cells, vertically. |
| `justify` | Row and column: alignment along the main axis, like CSS `justify-content`: `start` (default), `center`, `end` or `space-between`. Not used by grids yet. |
| `wrap` | Row and column: `true` lets children wrap onto more lines. Default `false`. |
| `columns`, `rows` | Grid only: track sizes. Each is a number of pixels, `"auto"`, or a fraction such as `"1fr"`. |

Grid children fill the cells in order, row by row. A child spans `gridColumn` columns and `gridRow` rows.

**Difference from CSS:** `align` defaults to `start`, not `stretch`.

### 6.2 Sizing

`width` and `height` each take one of:

- **A dimension:** the node has exactly that size, and doesn't shrink when space is short.
- **`"hug"`** (the default when the property is absent): the node is as small as its content allows. For a box, that is its laid-out children plus padding. For text, the text itself.
- **`"fill"`:** the node takes the space its parent's layout gives it:
  - along the parent's main axis (width in a row, height in a column), it shares the space left after the other children, split equally among the children that fill;
  - across the main axis, it stretches to the parent's inner size;
  - in a grid, it stretches to its cell.

**Difference from CSS:** in a grid, a child that hugs keeps its content size, aligned to the start of its cell. It doesn't stretch to the cell.

`fill` needs a parent layout to fill. A root node's `fill` means "as large as wherever this design is used": for a component, the space its instance gets. A tool that shows a design by itself MAY pick a preview size.

The min and max limits apply after the size above is worked out, as `min-width` and `max-width` do in CSS.

### 6.3 Instances

An instance that doesn't set `width` (or `height`, or one of the limits) takes it from its component's root node. A card component whose root is `"width": "fill"` therefore fills its parent wherever it's used, unless the instance says otherwise.

### 6.4 Absolute position

```json
"position": { "type": "absolute", "top": 8, "right": 8 }
```

An absolutely positioned node doesn't take part in its parent's layout. It is placed by offsets from its parent's edges: `top`, `right`, `bottom` and `left`, each a dimension. With both `left` and `right` (or `top` and `bottom`), and no fixed size on that axis, it stretches between them. A node SHOULD set at least one offset on each axis: without one, its position on that axis isn't defined yet. Use absolute position sparingly, for things like badges and overlays.

## 7. References

A reference is a whole string value in braces ([§5.1](#51-whole-values)):

- **`{group.token}`** refers to a token by its dot path, using DTCG alias syntax. Tools resolve aliases between tokens as DTCG defines.
- **`{props.name}`** refers to a prop of the component the file defines. It is only allowed in component files, and only for declared props.

A token reference MUST resolve to a token of the type the property expects:

| Property | Token type |
|---|---|
| `fill`, `color`, `stroke`, and colors in paints, borders and shadows | `color` |
| `style` | `typography` |
| `shadow` | `shadow` |
| `fontFamily` | `fontFamily` |
| `fontWeight` | `fontWeight` |
| `lineHeight` | `number` |
| everything else that takes a reference | `dimension` |

A prop reference MUST refer to a prop whose type fits the value: a boolean prop for `visible`, a string prop for `text` and `src`, a `component` prop for an instance's `component`, a `slot` prop for a box's `children` or an instance's slot value ([§8.4](#84-slots)), and so on. References aren't allowed in the runs of a text ([§4.3.1](#431-runs)).

## 8. Components: props and variants

### 8.1 Props

`props` declares a component's inputs. Each key is a prop name, a letter followed by letters and digits:

```json
"props": {
  "variant": { "type": "enum", "values": ["primary", "secondary"], "default": "primary" },
  "label": { "type": "string", "default": "Button" },
  "showIcon": { "type": "boolean", "default": false }
}
```

| `type` | Values | Notes |
|---|---|---|
| `string` | strings | |
| `number` | numbers | |
| `boolean` | `true`, `false` | |
| `enum` | one of `values` | `values` and `default` are required. |
| `component` | component names ([§2.4](#name-resolution)) | Swaps the component an instance shows. `allowed` MAY list the components it can be. |
| `slot` | arrays of nodes | Content the instance passes in ([§8.4](#84-slots)). `allowed` MAY list the components its top-level nodes can be instances of. |

A prop SHOULD have a `default`, except a `slot`, whose default is empty when absent. Every prop MAY have a `description`. Defaults MUST be valid values of the prop's type. An `enum` default MUST be one of its `values`.

### 8.2 Using props

A component uses its props through references: `"text": "{props.label}"`, `"visible": "{props.showIcon}"`, `"component": "{props.icon}"`, `"children": "{props.body}"`. A prop SHOULD be used somewhere, through a reference or a variant key.

### 8.3 Variants

`variants` changes styles depending on prop values. Each key is a condition, and each value is a patch:

```json
"variants": {
  "variant=secondary":            { "root": { "fill": "{color.action.secondary}" }, "label": { "color": "{color.text.primary}" } },
  "variant=secondary,size=small": { "label": { "style": "{type.caption}" } }
}
```

- **Keys** are `prop=value` conditions, joined by `,`. All of them must hold for the patch to apply. Only `enum` and `boolean` props can be used, with the values written as text (`showIcon=true`).
- **Patches** map node ids to properties for those nodes. They MAY set any property a node of that type accepts except `id`, `type`, `children` and `component`, so a variant can't change the tree's structure. A patch for an instance MAY set its `props`, except `slot` props. Patches apply to the component's own tree: nodes in slot content, including a slot's `default`, can't be patched.

To get the tree for a set of prop values, start from `root` and apply every patch whose condition holds, in the order the keys appear in the file. Each property in a patch replaces the node's value for that property **whole**: a patch that sets `border` replaces the entire border object, and nothing is merged. Later patches win.

To show or hide parts of a component, bind `visible` to a boolean prop instead of using a variant.

### 8.4 Slots

A `slot` prop lets each instance supply nodes for part of a component, such as a card's body or a dialog's actions. The component declares the slot and places it in a box:

```json
"props": {
  "title": { "type": "string", "default": "Card title" },
  "body": {
    "type": "slot",
    "default": [{ "id": "body-placeholder", "type": "text", "text": "Card content", "style": "{type.body}" }]
  },
  "actions": { "type": "slot", "allowed": ["forms/button"] }
}
```

```json
{ "id": "body", "type": "box", "width": "fill", "layout": { "direction": "column", "gap": "{space.2}" }, "children": "{props.body}" }
```

An instance fills it with nodes:

```json
{
  "id": "welcome",
  "type": "instance",
  "component": "layout/card",
  "props": {
    "title": "Welcome",
    "body": [
      { "id": "welcome-text", "type": "text", "text": "You're all set.", "style": "{type.body}" },
      { "id": "welcome-start", "type": "instance", "component": "forms/button", "props": { "label": "Get started" } }
    ]
  }
}
```

- **Placing.** A box receives a slot by setting `children` to a reference to a `slot` prop. It draws the slot's nodes as its children, and lays them out with its own `layout`, exactly as if they had been written there ([§6](#6-layout-and-sizing)). A box has either a slot or an array of children, not both: to put fixed nodes beside slot content, wrap the slot in a box of its own. Each slot prop MUST be used at most once in the component's file, counting both placing it and passing it on, since its content would otherwise appear twice with the same `id`s.
- **Values.** A slot's value is an array of nodes, or a reference to a `slot` prop of the component that contains the instance, which passes that content through. `[]` is empty. A slot without a value or `default` is empty.
- **Ownership.** Slot content belongs to the file that wrote it: a `default` to the component's file, and an instance's value to the file that contains the instance. Its node `id`s MUST be unique within that file, together with all the file's other nodes. Component names and asset paths in it resolve against that file's project ([§2.4](#name-resolution)). Prop references in it refer to the props of the component that file defines, so a screen's slot content can't contain them.
- **Allowed.** If the prop has `allowed`, every top-level node of its value, and of its `default`, MUST be an instance of one of those components. Nodes further down aren't restricted.
- **Names.** Slot names have no special meaning. A slot named `children` is an ordinary slot.

Slot content is a prop value, so it doesn't break the rule that instances set only declared props ([§9](#9-instances)): the component decides where content can go, and an instance still can't change any other node inside it.

## 9. Instances

An instance shows its component with the instance's prop values:

- Each value in `props` MUST be for a prop the component declares, and MUST be a valid value for it.
- A prop the instance doesn't set takes the component's `default`.
- A value MAY be a reference to a prop of the component that contains the instance, which passes that value through.
- A value for a `slot` prop is an array of nodes that belong to the file containing the instance ([§8.4](#84-slots)).
- For a `component` prop with `allowed`, the value MUST be one of the allowed components. Names on both sides resolve against their own files' projects ([§2.4](#name-resolution)).

**Instances set only declared props.** There is no way to change a node inside an instance directly. Every way a component can vary is part of its declared props. Tools MUST NOT write per-instance changes to nodes inside a component. An editor that allows such changes MUST NOT save them silently ([§12.4](#124-editors)).

An instance's own `width`, `height`, limits, `position`, grid spans, `opacity` and `visible` apply to the component's root in that place. Other root properties come from the component ([§6.3](#63-instances)).

Components MUST NOT contain instances of themselves, directly, through other components, or through slot content, including slot defaults.

## 10. Extensions

`$extensions` holds data that belongs to one tool rather than to the format: editor canvas positions, keys that link to another system, and so on. It can appear on a design file, on any node, and at the root of a token file.

- Keys MUST be reverse-domain names of the tool that owns the data, such as `com.figma` or `dev.myeditor`.
- A tool MUST keep, unchanged, every key it doesn't own when it writes a file.
- The format's meaning MUST NOT depend on `$extensions`. A tool that ignores all of them still reads the design correctly.

For example, the framesrc Figma plugin records published component keys under `com.figma` so projects can link to a library in Figma.

## 11. Versioning

This document is framesrc **0.2**. A file declares the version it was written for in `formatVersion`. A file without it is read as 0.1. A file that uses a feature added after 0.1, such as [slots](#84-slots), MUST declare `"formatVersion": "0.2"`. Every 0.1 file is also a valid 0.2 file with the same meaning.

**Before 1.0:** any 0.x release MAY change the format in incompatible ways. Each release lists its changes, and how to update files, in the [changelog](CHANGELOG.md). Tools:

- MUST reject, or open read-only, a file whose `formatVersion` they don't support;
- MUST NOT write a file with a `formatVersion` they don't support, since they could drop or misread its contents.

**From 1.0:** releases follow these rules:

- A **minor** version (1.1, 1.2, …) only adds optional properties, values or file types. It doesn't change what existing files mean, so every valid 1.x file stays valid and keeps its meaning in later 1.y versions.
- A **major** version (2.0) MAY change anything, and comes with a migration tool.
- A tool that supports 1.x SHOULD read a 1.y file (y > x), MAY warn about properties it doesn't know, and MUST keep those properties unchanged if it edits the file.

The schemas are published per version, at `https://framesrc.dev/schema/<version>/`.

## 12. Conformance

A tool can conform as one or more of these classes.

### 12.1 Validators

A validator MUST report as errors:

- a file that fails the schema;
- a `name` that doesn't match the file's path ([§2.2](#22-names)), and duplicate names;
- duplicate node `id`s within a file, counting slot content ([§8.4](#84-slots));
- token or prop references that don't resolve, or tokens of the wrong type ([§7](#7-references));
- references in the runs of a text ([§4.3.1](#431-runs));
- token aliases that don't resolve, and tokens defined more than once ([§2.3](#23-tokens));
- `enum` defaults not in `values`;
- variant keys that use unknown props, values outside an `enum`, or props that aren't `enum` or `boolean`; patches for ids that aren't in the component's own tree; patch properties that don't apply to the node's type; and patches that set an instance's `slot` props ([§8.3](#83-variants));
- instances of components that don't exist, of screens, or with props that aren't declared or values that aren't valid ([§9](#9-instances));
- slot problems: `children` that refers to anything but a `slot` prop, a `slot` prop referenced anywhere but a box's `children` or an instance's slot value, a slot used more than once, slot values and defaults that aren't arrays of valid nodes or references to a `slot` prop, and top-level nodes that `allowed` doesn't permit ([§8.4](#84-slots));
- components that contain themselves, including through slot content;
- files that use a feature added after 0.1 without declaring `"formatVersion": "0.2"` ([§11](#11-versioning));
- asset files that don't exist;
- library problems: unknown aliases, missing library folders, and cycles ([§2.4](#24-libraries)).

A validator SHOULD warn about literal colors and props that are never used. When it checks a project that uses libraries, it MUST check the library files the project depends on, SHOULD report their errors, and MAY leave out their warnings.

### 12.2 Readers and renderers

A renderer, code generator or other reader MUST give designs the meaning sections 4 to 9 define. It MUST NOT depend on `$extensions` to do so ([§10](#10-extensions)).

### 12.3 Writers

A tool that writes files:

- MUST write files that pass validation, or report that they don't;
- MUST keep existing node `id`s, and every `$extensions` key it doesn't own;
- SHOULD write [canonical formatting](#13-canonical-formatting);
- SHOULD change only what was edited: keep the order of keys, and the spelling of values whose meaning didn't change (a token reference stays a reference, `16` doesn't become `16.0`), so diffs show the edit and nothing else.

### 12.4 Editors

An editor is a reader and a writer. In addition:

- Opening a file and saving it without changes MUST produce the same file, byte for byte, if the file was canonically formatted.
- An editor MUST NOT save changes the format can't express, such as a direct change to a node inside an instance ([§9](#9-instances)), without telling the user they won't be saved.
- An editor MUST NOT delete files the user didn't delete.
- An editor working on a project MUST NOT write to its libraries' files ([§2.4](#24-libraries)).

## 13. Canonical formatting

So that every tool produces the same bytes for the same content, and diffs stay small, files SHOULD be written like this:

- UTF-8, 2-space indentation, and a final newline.
- An object or array is written on one line if it fits within 100 columns, counting its indentation and key, unless it contains a node tree. An object with `children` or `root`, or an array containing such an object, always spans several lines.
- Keys keep their order, except: `$schema`, `$type`, `$value` and `$description` come first, in that order, and `$extensions` comes last.

The reference formatter is [`lib/format-json.mjs`](lib/format-json.mjs); `framesrc format` runs it.

## 14. Not in 0.2

These are known gaps. Proposals are welcome.

- **Interaction states** such as hover, pressed and focus. For now, use an enum prop (`state=hover`).
- **Responsive layouts.** For now, use one screen file per breakpoint (`screens/team.json`, `screens/team-mobile.json`).
- **Themes and modes.** These belong to DTCG (its resolver module and multiple token files). Design files only reference semantic tokens, so they shouldn't need changes.
- **References inside rich text**, such as `["Signed in as ", "{props.name}"]`. For now, pass the whole sentence as one string prop. That also works better for translation, since word order differs between languages. Allowing it later wouldn't break existing files.
- **Layout of a box's children without `layout`** that aren't absolutely positioned. This version doesn't define where they go.
- **Borders and layout:** whether an inside border takes space from a box's children. CSS borders do; Figma strokes don't by default. The reference renderer and the Figma plugin differ today.
- **Radial gradient extent:** whether a radial gradient reaches the node's edges or its corners. The reference renderer and the Figma plugin differ today.
- **Absolute position without offsets** on an axis.

## Reference implementation

The repository that holds this document also holds:

- [`schema/`](schema/): JSON Schemas for design files and `framesrc.config.json`;
- [`lib/validate.mjs`](lib/validate.mjs): a validator for [§12.1](#121-validators);
- [`lib/render.mjs`](lib/render.mjs): a renderer to static HTML and CSS;
- [`lib/format-json.mjs`](lib/format-json.mjs): the canonical formatter;
- [`bin/framesrc.mjs`](bin/framesrc.mjs): the `framesrc` command, which runs them;
- [`types/`](types/): TypeScript types for design files and the library API;
- [`plugin/`](plugin/): a Figma plugin that edits framesrc projects in Figma;
- [`example/`](example/) and [`example-app/`](example-app/): example projects, the second using the first as a library.
