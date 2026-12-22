# Proposal 0001: Slots

**Status:** accepted, in the 0.2 spec and schema; validator, renderer, docs and Figma plugin to do
**Targets:** framesrc 0.2
**Closes:** the slots gap that SPEC 0.1 listed in §14. Specified in [SPEC.md §8.4](../SPEC.md#84-slots)

## Summary

Let a component declare a **slot**: a place in its tree where each instance supplies its own nodes. A card gets a body, a dialog gets content and actions, a list gets items, without a new component for every combination.

A slot is a new prop type, `slot`. Inside the component, a box receives the slot with `"children": "{props.body}"`. An instance passes nodes as the prop's value. Nothing else in the format changes: there are still five node types, instances still set only declared props, and references are still whole values.

```json
{ "id": "body", "type": "box", "layout": { "direction": "column", "gap": "{space.2}" }, "children": "{props.body}" }
```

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

## Motivation

Today the only way to vary what's inside a component is a `component` prop: an instance names another component to show in its place. That works for swapping one icon, but not for content:

- **Every variation needs its own component.** A card whose body is a paragraph and a button needs a `cards/welcome-body` component, used once. A real project would collect hundreds.
- **Content can't come from the screen that uses it.** A dialog's message belongs to the screen that opens the dialog, not to the design system.
- **Lists can't hold a varying number of items.** A list with three rows and one with five are different components today.

People and agents work around this by not using the component: they copy its boxes into the screen and fill them in. The copy then drifts from the design system, which is exactly what components exist to prevent.

Every major UI technology has this concept: React `children` and node props, Vue and Web Components `<slot>`, SwiftUI `@ViewBuilder`, Jetpack Compose content lambdas. Code generated from framesrc can't express these components faithfully without it.

## Design

### 1. Declaring a slot

`slot` joins the prop types of [§8.1](../SPEC.md#81-props):

```json
"props": {
  "title": { "type": "string", "default": "Card title" },
  "body": {
    "type": "slot",
    "description": "The card's content, below the title.",
    "default": [{ "id": "body-placeholder", "type": "text", "text": "Card content", "style": "{type.body}", "color": "{color.text.secondary}" }]
  },
  "actions": { "type": "slot", "allowed": ["forms/button", "ds:forms/button"], "default": [] }
}
```

| Property | Meaning |
|---|---|
| `default` | An array of nodes, shown when an instance doesn't set the prop. `[]` means empty. If absent, the default is empty. |
| `allowed` | Optional. Component names. Every top-level node an instance passes must be an instance of one of them. Use it for lists that only take list items, or action rows that only take buttons. |
| `description` | As for every prop. |

A slot's `default` is part of the component's file: its node ids MUST be unique within that file, together with the component's other nodes.

### 2. Placing a slot in the tree

A box's `children` MAY be a reference to a slot prop instead of an array:

```json
{ "id": "body", "type": "box", "layout": { "direction": "column", "gap": "{space.2}" }, "width": "fill", "children": "{props.body}" }
```

- The box draws the slot's nodes as its children, laid out by its own `layout`. Everything else about the box (fill, padding, border, sizing) works as usual.
- The reference MUST be to a prop of type `slot`, and each slot prop MAY be placed at most once in the component's tree. Showing the same content twice would duplicate node ids.
- A box receives either a slot or a fixed array of children, never both. To put fixed nodes beside slot content, wrap the slot in its own box (see [Alternatives](#a-slot-node-type) for why).
- A slot can be shown or hidden like anything else: bind the box's `visible` to a boolean prop.

### 3. Filling a slot from an instance

An instance sets a slot prop to an array of nodes. Those nodes are part of the **file that contains the instance**:

- their ids MUST be unique within that file, together with all its other nodes, including nodes in other instances' slot content;
- component names and asset paths in them resolve against that file's project, as every value an instance sets already does ([§2.4](../SPEC.md#name-resolution));
- `{props.x}` references in them refer to the props of the component that file defines, not to the slotted component's props.

The last rule is what makes slots composable. A `layout/page` component can place its own `content` slot into a card's body:

```json
{ "id": "main-card", "type": "instance", "component": "layout/card", "props": { "body": "{props.content}" } }
```

A slot prop's value is either an array of nodes or a whole reference to a slot prop of the enclosing component, which passes that content through. This mirrors how other props are forwarded today ([§9](../SPEC.md#9-instances)).

### 4. Layout

Slot content takes part in the receiving box's layout exactly as if it had been written there. `fill`, `hug`, grid spans and absolute position all mean what [§6](../SPEC.md#6-layout-and-sizing) says, relative to that box. The receiving box is the parent for every rule.

### 5. Variants

Variants still change styles only ([§8.3](../SPEC.md#83-variants)):

- A component's variant patches MAY style the box that receives a slot. They MUST NOT target nodes in slot content, which belongs to another file, or in a slot's `default`.
- A patch for an instance MUST NOT set a slot prop. That would change structure, which variants never do.

### 6. What doesn't change

- **Five node types.** No new type; `children` gains one more form.
- **Instances set only declared props.** A slot is a declared prop. The component still decides where content can go; an instance still can't reach into any other node.
- **Whole references.** `"children": "{props.body}"` is a whole value.
- **Existing files.** Nothing that is valid in 0.1 changes meaning. The change is additive, but tools for 0.1 can't read files that use it, so files that use slots declare `"formatVersion": "0.2"` ([§11](../SPEC.md#11-versioning)). Slots ship as part of 0.2, which may bundle other features.

## Validation

A validator MUST additionally report as errors:

- `children` that is a reference to anything other than a `slot` prop of the file's component, and any slot reference in a screen;
- a slot prop placed more than once in the component's tree;
- a slot `default` that isn't an array of valid nodes, or whose ids clash with the component's own;
- an instance value for a slot prop that isn't an array of valid nodes or a reference to a slot prop of the enclosing component;
- slot content whose ids clash with other ids in the containing file;
- top-level slot content that isn't an instance of an `allowed` component, when `allowed` is set;
- a variant patch that targets a node in slot content or a default, or that sets a slot prop on an instance;
- a component that contains itself through slot content, directly or indirectly.

It SHOULD warn about a slot prop that is declared but never placed.

## Schema and types

In `schema/design.schema.json`:

- `propDefinition.type` gains `"slot"`. For `slot`, `default` is an array of nodes and `allowed` lists component names.
- `box.children` becomes `array of node | propRef`.
- `instanceProps.props` values become `string | number | boolean | array of node`.
- `nodePatch.props` keeps scalar values only, so patches can't set slot content.

In `types/design.d.ts`: a `SlotProp` member of `PropDefinition`, `children?: Node[] | PropRef` on `BoxNode`, and `PropValue | Node[]` for instance prop values.

## Tools

**Renderer.** When it renders an instance, it renders the slot's nodes in place of the receiving box's children, with the instance's file as their origin for names, assets and `{props.x}`. The origin tracking already exists for prop values, so this is a small extension. The component sheet shows each component with its slot defaults; a component carries no separate example content.

**Code generation** (see `docs/implementing.md`). Each slot maps to one named content parameter. Slot names carry no special meaning in framesrc: a slot called `children` is an ordinary slot, so in React it naturally becomes the `children` prop.

| Target | A slot named `body` |
|---|---|
| React | a `body: ReactNode` prop |
| Web Components | `<slot name="body">` |
| Vue | a named slot `body` |
| SwiftUI / Compose | a `@ViewBuilder` / content lambda parameter `body` |

**Figma plugin.** This is the part with the most risk, and none of it has been tried in real Figma.

- **Pull:** the box that receives a slot becomes a frame in the component. Each instance's slot content is built inside that frame in the instance, as nested layers.
- **Push:** the plugin reads the children of that frame in each instance and writes them as the slot's value, with their own snapshots, so editing slot content in Figma round-trips. Push must tell these apart from today's unsupported direct overrides: changes inside a slot frame are saved, and changes anywhere else in the instance are still reported and dropped.
- **Figma's own features:** if Figma's API offers native slots, the plugin should map to them; whether and how it does needs checking against the current plugin API before implementation. Without them, layers added inside an instance frame may not be allowed at all, in which case pull would need to detach or rebuild instances that use slots. That would be a significant cost, and the main open question.

## Alternatives considered

### Keep using `component` props

The status quo. It handles "swap one part" well and stays: a `component` prop and a slot complement each other. It can't carry content that belongs to the screen, or a varying number of items, without one component per case.

### A slot node type

A sixth node type, `{ "id": "body", "type": "slot", "prop": "body" }`, placed anywhere in `children` like any node. It allows fixed nodes and slot content side by side in one box, which the proposed design needs a wrapper box for. It was rejected for now because the five node types are a settled decision, every tool would need a new case, and the wrapper box costs little: it's usually there anyway for padding or layout. It could be added later without breaking files that use `children` references.

### Spectacular's model

[Spectacular](https://spectacular.systems/) also has a default slot and named slots. It declares slot props in its component API, binds them with `$slotContent`, and keeps example content in a separate `examples` file. Its specs are extracted from Figma for documentation, so example content describes how a component *can* be used. framesrc files are the design itself, so slot content has to be real nodes with stable ids that editors can change and round-trip. The proposed design keeps Spectacular's idea of declaring slots as part of a component's API, and makes the content first-class.

### Direct overrides

Letting instances change any node inside a component would also cover these cases, but it gives up the rule that every customization point is part of a component's API, which is what keeps designs and code in step ([§9](../SPEC.md#9-instances)).

## Open question

**Figma.** Can the plugin create and read layers inside an instance's slot frame, through native slots or otherwise? This decides whether the plugin can support slots without detaching instances. It needs a spike in real Figma before the spec change is accepted.

## Implementation plan

1. Spike the Figma mapping in real Figma (the open question above). Stop if slot content can't be created in instances without detaching them, and revisit the design.
2. Spec: add slots to SPEC.md (§4.2, §8.1, §9, §12.1), and remove them from §14.
3. Schema and types, with tests that valid and invalid slot files behave as expected.
4. Validator rules, with a test for each error above.
5. Renderer, plus an example: a `layout/card` with `body` and `actions` slots in `example/`, used by the team screen.
6. Agent guide and `docs/implementing.md`.
7. Figma plugin pull and push, with mock tests on the Figma-side layers, then a real-Figma check.
