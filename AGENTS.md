# AGENTS.md

Context for agents working in this repo. (Claude Code reads `CLAUDE.md`; symlink or copy this file to that name if needed.)

## What this is

This repo holds **framesrc**, a design format: design files committed next to code. An agent reads them to build UI, and canvas editors edit them. **The format is the source of truth. Editors are views.** There are two editors:

- the owner's own Figma-like canvas editor (separate codebase, not in this repo yet)
- Figma, through the plugin in `plugin/`

Goals, in priority order:

1. A format that is as simple as possible and has no Figma-specific quirks.
2. Easy for LLMs to read and write.
3. Clean git diffs.
4. Lossless round trips through each editor.

## Layout

```
schema/design.schema.json   JSON Schema (2020-12) for component and screen files
schema/config.schema.json   JSON Schema for framesrc.config.json (libraries)
schema/0.1/                 frozen 0.1 schemas, still published at their $id URLs; never edit
lib/                        the npm package "framesrc": functions only, no side effects on import
lib/index.mjs               package entry: re-exports the modules below, plus the schemas
lib/project.mjs             loads a project + its libraries; resolves "alias:name". Shared by validate and render
lib/validate.mjs            validate() -> { ok, errors, warnings, counts }: schema + cross-file checks; formatReport()
lib/render.mjs              render() -> HTML string. Reference renderer; SPEC.md defines meaning, render must match it
lib/serve.mjs               serve(): local HTTP server the Figma plugin talks to (GET /project, POST /files)
lib/format-json.mjs         formatJson(), formatFiles(): canonical JSON formatting; every writer must use it
bin/framesrc.mjs            the framesrc command (validate, render, format, serve); argument handling only
types/                      hand-written .d.ts for design files (design.d.ts) and the API (index.d.ts); keep in sync with schema/ and lib/
test/package.test.mjs       library API, command and server tests
test/types.test.mjs         type-checks the examples against types/, and checks invalid files fail
test/docs.test.mjs          the guides' example design files validate, and their links resolve
docs/agent-guide.md         workflow + compact format reference for agents; shipped in the package and at framesrc.dev/docs/. Keep in sync with SPEC.md
docs/implementing.md        building UI code from designs (tokens -> CSS variables, layout -> CSS)
skills/framesrc/            a Claude skill that points agents at docs/agent-guide.md; evals/ holds its test cases
tools/build-site.mjs        builds framesrc.dev into site/ (README, SPEC, schemas at their $id URLs, rendered examples)
.github/workflows/pages.yml validates, tests, builds the site and deploys it to GitHub Pages on push to main
.github/workflows/publish.yml publishes to npm on a v* tag (trusted publishing, no token); skips versions already on npm
example/                    tokens/, components/, screens/, assets/; must always validate
example-app/                project that uses example/ as library "ds"; must always validate
test/libraries.test.mjs     validator + renderer tests for libraries (npm test at the root)
test/slots.test.mjs         validator + renderer tests for slots (SPEC.md §8.4)
test/render.test.mjs        renderer tests for other rules (instance overrides bound to props)
plugin/                     Figma plugin (TypeScript, esbuild), see plugin/README.md
plugin/PRIVACY.md           the plugin's privacy policy, published at framesrc.dev/privacy/; update it before the plugin handles data differently
SPEC.md                     the format spec (normative, for tool builders). Keep it in sync with schema/, lib/ and types/
CHANGELOG.md                format changes per version, and how to update files
proposals/                  design proposals for format changes (0001-slots.md)
README.md                   short introduction and quick start
```

## Format decisions (settled, don't revisit without asking)

- **JSON**, with one component or one screen per file. A file's `name` matches its path: `forms/button` ↔ `components/forms/button.json`.
- **Tokens use DTCG 2025.10**, unchanged, in `tokens/*.tokens.json`. References use DTCG alias syntax, `{group.token}`. `{props.name}` references a component prop, so `props` is a reserved token group name.
- **Tool-specific data** goes in `$extensions` under reverse-domain keys (`com.figma`, …), on files or nodes. Tools must keep keys they don't understand.
- **Layout vocabulary comes from CSS, not Figma**: flex/grid `layout`, sizing is `hug` | `fill` | fixed, and `padding`/`radius` use CSS shorthand order.
- **Five node types**: `box`, `text`, `image`, `vector`, `instance`. `id` is stable and unique within a file, and editors must keep it unchanged.
- **Slots (0.2)** are a `slot` prop type, not a node type. A component places one with a box's `"children": "{props.name}"`; an instance sets it to an array of nodes, which belong to the instance's file (ids, names, assets, `{props.x}`). Variants can't set or patch slot content. Files that use slots declare `formatVersion: "0.2"` (SPEC.md §8.4).
- **Instances set only declared props.** There are no arbitrary overrides; every customization point is part of the component's API.
- **Variants are patches**, keyed by node id, on top of the base tree. Keys look like `prop=value` or `a=x,b=y`. Every matching patch applies in file order, and each property is replaced whole, never merged. Patches change styles only, never structure.
- **A value is a whole reference or a literal.** There's no string interpolation.
- **Rich text is an array of runs**: `"text": ["a ", { "text": "b", "style": …, "color": … }]`. A run's `style`/`color` replace the node's whole. A run's text is literal, never a reference; its `style` and `color` may be token references (SPEC.md §4.3.1). In Figma they map to styled ranges (`setRange*`, `getStyledTextSegments`); the mock models per-character styles.
- **An instance without its own width/height uses its component root's.** The renderer and the plugin both follow this rule.
- **Libraries**: `framesrc.config.json` maps aliases to other project folders. `ds:forms/button` names a library component. A name without an alias is the project's own. Every name and asset path resolves against the project whose file wrote it, prop values included. Library tokens join one shared DTCG namespace, and a duplicate token is an error.
- **Grid children that hug do not stretch.** This differs from the CSS default, and the renderer overrides CSS to match Figma.

## Figma plugin architecture

- **Pull** (`plugin/src/importer.ts`, `tokens.ts`):
  - DTCG → variables, one collection per token file with a `Default` mode; typography → text styles; shadow → effect styles.
  - Components → components, or component sets when they have enum props or booleans that drive variants. string/boolean/component props become TEXT/BOOLEAN/INSTANCE_SWAP properties.
  - Screens → frames, on any page (`src/pages.ts`). A screen is a top-level frame, or one in a section, with plugin data `design` and `kind: "screen"`. Pull rebuilds each in place and puts new ones on the `Screens` page. Push exports linked frames only: an unlinked frame never becomes a file, even on the `Screens` page. The UI's **Sync selected frames** links frames (named from the layer, `screenName`) and **Stop syncing** unlinks them. The UI lists every linked frame (`syncedFrames`, the `synced` message, refreshed on selection and page changes and after pull and link); clicking a row sends `show`, which selects the frame on its page (`showNode`). Unlinked names go in `unsynced` on the document, so pull doesn't add them back and push doesn't warn that they're missing; linking that name again clears it.
  - Pages are named `Components` and `Screens`. Pull marks them with plugin data `page`, so they can be renamed; a page from an older pull is found by the designs on it, then by name (`findPage` in `pages.ts`). Components are the Components page's top-level nodes and those inside sections (`topNodes`), plus components anywhere else that a synced design uses: push exports those too and marks them with `design`, and pull rebuilds them where they are (`componentNodes`). Figma property names that aren't valid prop names map through `figmaPropName` ("Show image" → `showImage`); pull matches existing properties and variants through it, so Figma keeps its names. Swap values and component-prop defaults count as uses. In a component set made in Figma, each variant has its own layers, so push matches them to the default variant's (`matchVariantIds`: by id, then by layer name and type) and gives them its ids, unless their id is one the default variant uses.
  - Existing nodes are rebuilt **in place**, so instances elsewhere stay linked.
- **Push** (`plugin/src/exporter.ts`): derives JSON from Figma, then overlays the **snapshot**, then normalizes (drops defaults, keeps the original key order). Variant files are rebuilt as diffs against the default variant: single-prop patches first, then multi-prop combinations.
- **Snapshots are the key mechanism.** On pull, every node stores `{original, derived}` in shared plugin data (namespace `framesrc`, key `snap`). On push, any property whose derived value still matches `snap.derived` is written as `snap.original`. That keeps lossy mappings lossless while they're untouched, and limits diffs to real edits. If you change what `deriveNode` returns, snapshots made by older pulls stop matching, so re-pull after deploying.
- **Instances read their main component's plugin data** in real Figma (seen as an instance taking its component's `id`). Push reads `id`, `snap` and `absolute` on instances through `ownData`, which treats an unmarked instance's value that equals its main component's as inherited. Push and pull mark the instances they store data on (plugin data `own`, `markOwn`), since an instance's own id often equals its component's (both come from the layer name). The mock models the inheritance.
- **Other plugin data**: `id` (file node id), `design`, `kind`, `file`, `snapProps`, `image`, `vector`, `absolute`, `slot` (the slot prop a frame places, for slots Figma won't bind); `token`/`type`/`file` on variables and styles; `managedTokens`, `pulledTokens`, `pulled:<path>` and `unsynced` on the document; `pulled` on top-level nodes.
- **Direct instance overrides** (editing a layer inside an instance instead of setting a prop) can't be stored in the format. Real Figma can report a size as overridden when it was only set to the value it already had (seen for an instance in another instance's slot), so push ignores a width or height equal to the source's (`sameSizeAsSource`), and pull doesn't resize a node that already has the size. Push reads `instance.overrides`, ignores changes that the instance's own props drive, and reports the rest as warnings plus `FileChanges.dropped`; no file changes. A prop binding inside a *nested* instance doesn't count, because the outer file can't set it per instance.
- **Libraries** (`src/libraries.ts`): the server's bundle carries library files in `deps`, keyed like `lib/project.mjs` (`ds:`). The importer resolves every name against the project of the design that wrote it, and registers components under global names (`ds:forms/button`). For each library component the project needs, pull links it by the key in `$extensions["com.figma"].key`; without a key, or if the import fails, it builds a local copy on the `Libraries` page (plugin data `library`), and it removes copies that are no longer needed. Push records `comp.key` for components whose publish status isn't `UNPUBLISHED`. Remote components can't carry this plugin's data, so the exporter maps them back to names through those keys (`setLibraryNames`). Library token files get key-prefixed paths (`ds:tokens/base.tokens.json`) and are never exported. Their variables and styles link the same way (`linkLibraryTokens` in `tokens.ts`). A token file records `$extensions["com.figma"] = { collection, styles: { path: key } }` at its root. Pull lists the collection with `teamLibrary.getVariablesInLibraryCollectionAsync`, matches variables by name, and imports them with `importVariableByKeyAsync`; styles come from `importStyleByKeyAsync`. Anything it can't link is copied locally, and copies that are no longer needed are removed. Remote variables are read-only, so pull never sets their values.
- **Pull checks first.** It refuses to overwrite unpushed Figma edits unless forced. That includes dropped overrides, which push can't save but pull would wipe. It compares Figma with what the last pull put there (`src/baseline.ts`), not with the incoming files, so a file that changed in the repo doesn't count as a Figma edit. Pull stores each design file on its top node (plugin data `pulled`) and the token files on the document (`pulled:<path>`, listed in `pulledTokens`). A file over ~90 kB isn't stored (plugin data is capped at 100 kB), and the check falls back to the incoming file, as it does for files pulled by older plugin versions. After **Write files** succeeds, the UI sends `written` with the files the server wrote, and the plugin stores them the same way (`rememberPushed`), so a pull right after a push doesn't take the pushed edits for unpushed ones.
- **Format versions** (`src/versions.ts`, SPEC.md §11): pull refuses the whole project, before anything else and even when forced, if any design file, a library's included, has a `formatVersion` outside `SUPPORTED_VERSIONS`. Push leaves such a repo file out of the changes, with a warning. Add a version there only once the plugin reads and writes everything it adds.
- **Push never deletes** repo files.
- **Push keeps ids unique.** A copied layer can carry the original's plugin data, and so its id. The first layer in the tree keeps the id, and later ones get new ids, with a warning. New ids avoid every id the design already uses (`ctx.reserved`, all variants of a set), not just the ones exported so far. Whether Figma copies plugin data when a layer is duplicated hasn't been checked.
- **The server** sends the project plus its libraries (`deps`, read-only), only writes under `tokens/`, `components/`, `screens/` and `assets/`, listens on 127.0.0.1:4400, runs the validator after each write, and serves an empty folder with a warning, so a new repo can start from Figma: the first push creates the files. Pull of an empty project does nothing (`code.ts`), since pulling it would remove the tokens an earlier pull made. The plugin UI always connects to `http://localhost:4400`, the only address in the manifest's `allowedDomains`; there is no server setting. `serve --port` exists, but the published plugin can't reach another port.

## Commands

```
npm install && npm run validate          # root: validate example/ and example-app/
npm test                                 # root: validator, renderer, package (API, command, server) and types tests
node bin/framesrc.mjs render example -o out.html   # render a project
node bin/framesrc.mjs serve example                # server for the plugin (run from the repo root)
node bin/framesrc.mjs format example --check       # check canonical formatting
npm pack --dry-run                                 # list what the npm package will contain
npm run site                             # build framesrc.dev into site/
cd plugin && npm install
npm run build                            # tsc typecheck + esbuild -> dist/
npm test                                 # round-trip + message-flow tests against the mock Figma API
```

Before finishing any change, run all of these and make sure they pass: `npm run validate`, `npm test` (root), `cd plugin && npm test`, and `npx tsc`.

## Testing caveats

- **`plugin/test/mock-figma.mjs`** is a hand-written stand-in for the plugin API. It stores properties but **does not compute auto layout**, so it can't show how things look.
- **Tests check sizing modes directly**, `layoutSizingHorizontal`/`Vertical` and so on, because the files alone don't show them. A real bug, cards collapsing to hug width, got past file-only tests. When you change the importer, add assertions on the Figma-side properties, not just the round-tripped JSON.
- **Real Figma is the final check.** The plugin type-checks against `@figma/plugin-typings` and has been run in the owner's Figma once (the team screen); the sizing fix came from that run. Treat anything not yet tried in real Figma as unverified, and say so.
- **If you add a Figma API call**, extend the mock to support it, and match real Figma behavior. For example, instances copy their main component's layout and sizing.
- **When you fix a bug, prove the new test catches it**: temporarily revert the fix and watch the test fail.

## Known limitations / open questions

- **Library support in the plugin hasn't been tried in real Figma.** Untested assumptions: that keys stay stable when pull rebuilds a component in place, that imported remote sets expose their variant children, that library variable names match token names after publishing, and how import errors look. Removing a local copy unbinds any layer outside the synced pages that still uses it.
- **Slots are in the 0.2 spec, schema, types, validator, renderer and docs** (`test/slots.test.mjs`; the guide's `layout/panel` example). In the renderer, a slot value is `{ nodes, props }`: the nodes, and the props of the file that wrote them.
- **Slots in the plugin are a first step, mostly tested against the mock** (`plugin/test/slots.mjs`). In real Figma, pull builds `layout/card` and the team screen's `invites` instance with its slot content, and a push right after reports no file changes. They use Figma's native slots: a `SLOT` component property (`allowed` → preferred values), and the placing frame bound with `componentPropertyReferences.slotContentId`. Its children are the default content. Pull builds an instance's slot content in the instance's slot frame with the instance's file context. Push exports a slot frame as `children: "{props.x}"` with its content as the default, and an instance's slot frame as slot content unless its children are still copies of the default (`showsDefault`). A slot passed on to an inner instance binds that instance's slot frame to the outer component's `SLOT` property; push writes `"{props.x}"` for a slot frame bound to a property other than its own component's. An instance's slot frames are found as its copies of the main component's slot frames, by id (`instanceSlotFrames`, `copyOf`), not by binding, since passing on rebinds them. Not done: slots on grid boxes or component roots, which Figma won't bind (warns; plugin data `slot` keeps the file round-tripping). Unverified in Figma: whether an instance's slot frame inside a component can be bound to that component's own `SLOT` property (passing on), whether binding turns a frame into a `SLOT` node, which layers a slot accepts, whether slot edits show up in `instance.overrides` (push ignores overrides inside filled slots), slots in component sets, and the `I…;<source id>` ids `showsDefault` relies on. `example/` uses slots (`layout/card`, filled by the team screen's `invites`), so the round-trip and message tests cover them too.
- Not in the format yet: interaction states (hover/pressed, possibly modeled as enum props), responsive layouts (one file per breakpoint for now), rich text.
- Only the default variable mode syncs. Modes should map to DTCG resolver sets.
- Vector geometry edited in Figma isn't exported for vectors that came from an `.svg` file; `src` is kept. Vectors drawn in Figma export as SVG assets named by layer name and a hash of the SVG (`assets/vectors/vector-1a2b3c4d.svg`), so different designs' layers never share a file and identical icons do. Push leaves out assets the repo already has byte for byte.
- A component whose root is a vector (an icon) is built as the component holding the SVG's shapes (plugin data `vector` on the component). The SVG's shapes get `SCALE` constraints, so a 24×24 path scales to the node's size and to any instance size. Pull removes loose vector frames that older pulls left on the Components page. A text or image root can't be a component in Figma; pull builds it as a box and warns.
- **Swapping through an INSTANCE_SWAP property doesn't keep the nested instance's variant properties** in real Figma (seen: a primary button's inverse icon turned dark when its icon was swapped). Pull therefore sets a swap to the variant of the new set whose variant props match what the component file gives the swapped instance for that instance's props (`swapVariant` in `importer.ts`; worked out from the file, since an attempt that read the nested instance in Figma didn't fix it in real Figma). Pull logs it if Figma then shows another component than the one asked for. The mock swaps the same way.
- A variant without a fill the default variant has is patched with `"fill": "#00000000"`; the format has no "no fill" value.
- Number props exist only in the file (Figma has no number component property). They survive through snapshots.
- **Variants that change the tree in Figma**: push saves a layer deleted in a variant as `visible: false`, and adds a layer that only some variants have to the base tree hidden, with patches that show it (`mergeNew`, `diff` in `exporter.ts`). Moves and reorders go to `FileChanges.dropped` (`checkStructure`). Not tried in real Figma.
- Gradient angles are approximate.
- **Likely next step**: an adapter between this format and the owner's own canvas editor. SPEC.md defines what each property means, and the renderer is the reference implementation. SPEC.md §14 lists where the renderer and the plugin still disagree (borders and layout, radial gradient extent).
