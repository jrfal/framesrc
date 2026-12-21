# Building UI code from framesrc designs

How to turn framesrc files into working UI, or check existing UI against them. Read the [agent guide](agent-guide.md) first if you haven't: you need its sizing rules.

## Approach

1. **Find what already exists.** Look in the codebase for components that correspond to framesrc components (same name, similar props) and for an existing token setup (CSS variables, a Tailwind theme, a theme object). Extend those rather than creating parallel ones.
2. **Tokens first.** Every token reference in a design must become a reference to the same token in code. If the code has no token layer, generate one from the token files.
3. **Components next**, leaves before the components that use them, then screens.
4. **Compare with the render.** `npx framesrc render <dir> -o /tmp/design.html` draws the designs; if you can view pages, compare it with your implementation side by side.

## Tokens

Map each token's dot path to a variable with a predictable name, so the link stays obvious:

| Token | CSS variable |
|---|---|
| `{color.text.primary}` | `var(--color-text-primary)` |
| `{space.4}` | `var(--space-4)` |
| `{radius.lg}` | `var(--radius-lg)` |

DTCG values to CSS:

- color: use `hex` when present (with alpha, `rgba(...)` from `components` and `alpha`);
- dimension: `{ "value": 16, "unit": "px" }` becomes `16px`;
- typography: a composite; emit separate variables (`--type-body-font-size`, etc.) or a class per token;
- shadow: `offsetX offsetY blur spread color`, with `inset` if set; several layers joined by commas;
- aliases (`"$value": "{palette.gray-900}"`): point the variable at the other variable, `var(--palette-gray-900)`, so theming works.

Use the semantic tokens the design uses (`color.text.secondary`), not the palette tokens they alias.

## Components and props

- One code component per framesrc component, named after it (`forms/button` becomes `Button` in `forms/`, or whatever the codebase's convention is).
- Each framesrc prop becomes a prop with the same name, type and default. Enum props become string unions.
- `visible: "{props.x}"` means render the node only when `x` is true; a hidden node takes no space.
- `text: "{props.label}"` renders the prop's value; `src: "{props.avatar}"` uses it as the image source.
- A `component` prop becomes a prop that takes a component (or an element), restricted to `allowed` when it's listed.
- **Variants** become conditional styles: apply each patch whose condition holds, in file order, later ones winning. With CSS this is often a modifier class per condition (`.button--secondary`), in the same order.
- Instances become uses of the component with those props. An instance's own `width`/`height`/`position` become layout styles on the component's root at that place (a `className` or `style` the component accepts, or a wrapper that sizes it).

## Layout to CSS

framesrc layout is CSS flexbox and grid with different defaults. Translate each rule rather than copying property names, or things will stretch and collapse in the wrong places.

| framesrc | CSS |
|---|---|
| `layout.direction: row` / `column` | `display: flex; flex-direction: row / column` |
| `layout.direction: grid` | `display: grid; grid-template-columns: …` (tracks as written; numbers get `px`) |
| `gap` | `gap` (grid: `column-gap`, and `row-gap` from `rowGap` or `gap`) |
| `padding` | `padding` (same order as CSS) |
| `align` (absent) | `align-items: flex-start` — **not** the CSS default of stretch |
| `align: start/center/end/stretch/baseline` | `align-items: flex-start/center/flex-end/stretch/baseline` |
| `justify` | `justify-content` (`start` → `flex-start`, `end` → `flex-end`) |
| `wrap: true` | `flex-wrap: wrap` |
| grid, `align` (absent) | `align-items: start` |

Sizing depends on the parent's direction:

| Node's `width` (same logic for `height`) | Parent is a row (main axis) | Parent is a column (cross axis) | Parent is a grid | No parent layout (root) |
|---|---|---|---|---|
| absent / `hug` | `flex: 0 0 auto` | nothing (it hugs because `align` is start) | `justify-self: start` | `width: fit-content` |
| `fill` | `flex: 1 1 0; min-width: 0` | `align-self: stretch` | `justify-self: stretch` | `width: 100%` |
| number or dimension token | `width: Npx; flex-shrink: 0` | `width: Npx; flex-shrink: 0` | `width: Npx` | `width: Npx` |

- `minWidth` etc. map to `min-width` etc.
- `gridColumn: 2` is `grid-column: span 2`.
- `position: absolute` with offsets is `position: absolute; top: …`; give its parent `position: relative`.
- `clip: true` is `overflow: hidden`.
- `opacity` maps directly.

## Visual properties

| framesrc | CSS |
|---|---|
| `fill` (color) | `background: …` |
| `fill` (linear-gradient, angle A) | `background: linear-gradient(Adeg, color pos%, …)` (default angle 180) |
| `radius` | `border-radius` (same corner order) |
| `border` (`inside`, the default) | `border: W style color` (note: CSS borders take space from content; framesrc leaves this undefined) |
| `border` (`outside`) | `outline: W style color` |
| `shadow` | `box-shadow` (first layer on top, as in CSS) |
| text `style` | `font-family`, `font-size`, `font-weight`, `line-height` (unitless multiplier), `letter-spacing` |
| text `color` | `color` |
| `textAlign: start/center/end` | `text-align: start/center/end` |
| `maxLines: N` | `display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: N; overflow: hidden` |
| text with `\n` | `white-space: pre-wrap` (or `<br>`) |
| text runs | `<span>`s with their own styles; a run's `style` replaces all typography, not just what it lists |
| image `fit` | `object-fit` (`cover` by default) |
| vector `src` (svg) | inline the SVG so `currentColor` picks up `fill` as the CSS `color`; or an icon component |
| vector `path` | `<svg viewBox="0 0 24 24"><path d="…" fill="currentColor"/></svg>` |

## The reference renderer

`lib/render.mjs` in this package (`node_modules/framesrc/lib/render.mjs`, or [on GitHub](https://github.com/jrfal/framesrc/blob/main/lib/render.mjs)) implements every rule above in about 300 lines. When a table here leaves you unsure, read the function for that property (`sizing`, `layoutStyles`, `boxStyles`, `typography`); its output is the expected result.

## Checking code against a design

Go node by node from the root, and for each node check: the token or value used for every visual property, sizing on both axes (the table above), the layout settings, and that every prop and variant exists in the code with the same name and default. Report mismatches with the node id and file, so a person can find both sides.
