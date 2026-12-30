# framesrc for Figma

This plugin syncs a [framesrc](../SPEC.md) project with Figma in both directions:

- **Pull** imports tokens, components and screens from the repo into the current Figma file.
- **Push** exports Figma back to the format and writes only the files that changed.

The files remain the source of truth. Figma is an editor for them.

## Using the plugin

You need [Node.js](https://nodejs.org) 20 or later, the Figma desktop app, and a repo with framesrc design files (`tokens/`, `components/`, `screens/`). If you don't have any yet, the [agent guide](../docs/agent-guide.md#projects-and-the-command) shows how a project is laid out.

1. **Start the server in your repo** and leave it running while you use the plugin:

   ```
   npx framesrc serve            # or: npx framesrc serve path/to/project
   ```

   It serves the project to the plugin on `http://localhost:4400`. It only listens on your computer, and only writes under `tokens/`, `components/`, `screens/` and `assets/`.

   The folder you serve holds `tokens/`, `components/` and `screens/` directly. In a new repo it can start empty: the server warns, pull has nothing to do, and your first push creates the files from the Figma file. Push saves its local variables, text styles and shadow styles, the frames you link with **Sync selected frames**, and the components: those on a page named **Components**, plus any component those screens and components use, wherever it is in the file.

2. **Run the plugin in Figma**: install **framesrc** from the Figma Community, open the Figma file you want to sync, and choose **Plugins → framesrc**.

3. **Pull from repo** builds the project in the Figma file: variables and styles from the tokens, components on a **Components** page, and screens on a **Screens** page. You can rename those pages, move components into sections, and move screens to any page. Pull updates them where they are.

4. **Edit in Figma**, then **Push to repo**. The plugin lists the files that will change and writes them when you confirm. The server then validates the project and shows the result.

5. **Review and commit** the changes with git, like any other change. Pull again whenever the files change in the repo.

Pull won't silently overwrite Figma edits you haven't pushed: it lists them and asks first.

### Choosing which frames sync

A screen in the repo is a frame in Figma, at the top of any page or in a section. Only frames linked to a screen file sync. Pull links the screens it builds. Other frames, like sketches, are never pushed until you link them. The plugin shows whether the selected frames sync:

- **Sync selected frames** links them. Each becomes `screens/<name>.json` on the next push, named after the layer: "Settings / Profile" becomes `screens/settings/profile.json`. If the name is taken, a number is added.
- **Synced frames** lists every linked frame, with its page and file. Click one to select it and scroll to it.
- **Stop syncing** unlinks the selected screens. Their files stay in the repo, and pull won't add them to this Figma file again. To sync one again, select a frame with the same name, choose **Sync selected frames**, and pull.

Components sync without linking. Everything on the **Components** page syncs, and so does any component a synced design uses, on any page. The file name comes from the layer name: "Post card" becomes `components/post-card.json`. Figma property names become prop names: "Show image" becomes `showImage`. Figma keeps its own names when you pull.

### Troubleshooting

- **"Couldn't reach the framesrc server at http://localhost:4400"**: the server isn't running. Start it with `npx framesrc serve` in your project's folder, and keep the terminal open.
- **"port 4400 is already in use"** when starting the server: another `framesrc serve` is probably running, maybe for another project. Stop it first. The plugin only connects to port 4400, so `--port` won't help.
- **"Project: …" shows the wrong folder**: the plugin syncs whatever project the running server serves. Stop it and start it in the right folder.
- **Pull paused with a list of files**: Figma has edits that aren't in the repo. Push first to keep them, or choose **Pull anyway** to replace them with the repo's version.
- **"Pull stopped: … in a framesrc version this plugin doesn't support"**: a design file declares a newer `formatVersion` than the plugin reads (0.1 and 0.2). Update the plugin. Push still works, but leaves those files unchanged.
- **Something in Figma looks wrong after a pull**: the plugin's log lists warnings and errors for each design. Please include those lines when you report a problem.

### Status

The plugin is early. Pull and push of tokens, components, variants and screens have been used in real Figma. Slots, libraries, and variants that change the layer tree are tested mainly against a mock of the Figma API, so check the results when you use them. See [Limitations](#limitations-v01).

## Development

```
cd plugin
npm install
npm run build                            # -> dist/code.js, dist/ui.html
node ../bin/framesrc.mjs serve ../example  # in another terminal; point it at your project
```

In the Figma desktop app, go to **Plugins → Development → Import plugin from manifest…** and pick `plugin/manifest.json`, then run **framesrc**. After `npm run build`, close and reopen the plugin to load the new build.

The manifest allows network access to `http://localhost:4400` only, and the UI always connects there. To use another port, change both `allowedDomains` in `manifest.json` and `SERVER` in `src/ui.html`.

### Publishing

1. **Set the plugin id.** Figma assigns an id when you publish a new plugin (Plugins → Development → Publish). Put it in `manifest.json` in place of `framesrc-dev`, and commit it.
2. **Link the privacy policy and describe network access.** [PRIVACY.md](PRIVACY.md) is published at https://framesrc.dev/privacy/. Give that URL on the Community listing. Say there, and in Figma's security disclosure, that the plugin only talks to `http://localhost:4400`, the `framesrc serve` process on the user's own computer, and sends nothing to outside services. The manifest's `reasoning` says the same. Update the policy before publishing a version that handles data differently.
3. **Build** with `npm run build`. Figma publishes `dist/code.js` and `dist/ui.html`, as named in the manifest.
4. **Test the published version** before announcing it: install it from its Community page, not the development manifest, and pull and push a project. It hasn't been checked yet that Figma accepts `http://localhost:4400` in `allowedDomains` for a published plugin. A private or organization-only release is a good first step.

## What maps to what

| Repo | Figma |
|---|---|
| `tokens/<name>.tokens.json` | variable collection `<name>`, mode `Default` |
| color, dimension, number, fontWeight, fontFamily tokens | variables (aliases stay aliases) |
| typography tokens | text styles |
| shadow tokens | effect styles |
| component without enum props | component on the **Components** page, or anywhere a synced design uses it |
| component with enum props (or booleans that drive variants) | component set, one variant per combination |
| `string` / `boolean` / `component` props | TEXT / BOOLEAN / INSTANCE_SWAP component properties |
| `{props.x}` on `text`, `visible`, instance `component` | component property references |
| screen | linked frame, at the top of any page or in a section (new ones go on the **Screens** page) |
| `box` | frame (row/column → auto layout, grid → grid layout) |
| `text`, `image`, `vector`, `instance` | text, rectangle with image fill, SVG frame, instance |
| token references on sizes, spacing, radius, colors | bound variables |
| text runs (`"text": ["Showing ", { "text": "3 people", "style": … }]`) | styled ranges in one text layer. On push, the style and color used by the most characters become the node's, and the rest become runs. |

Every node stores its file `id` in shared plugin data (namespace `framesrc`). Layer names can change freely.

## How round trips stay clean

On pull, each node stores a snapshot: the original JSON, plus what the exporter produces right after import. On push, a property that still exports the same as that snapshot is written back exactly as the file had it. A property you changed in Figma is exported from Figma.

As a result:

- Untouched designs produce no diff, even where the mapping is lossy (`align: "stretch"`, a root `width: "fill"`, `{props.avatar}` on an image, `rem` units, number props).
- Edits come through as small, targeted diffs. Change a gap in Figma and only that value changes in the file. A gap you set to a raw value becomes a number, and one you bind to a variable becomes a token reference.
- New nodes created in Figma get ids generated from their layer names. New components and linked screens get new files.

Variant components are exported as diffs against the default variant, so the file keeps its patch format.

## Libraries

A project can use another design project as a library (`framesrc.config.json`, see the main README). The server sends the library's files along with the project's, and the plugin never writes them.

**In the library's Figma file**, pull and push work as for any project. Once you publish the library in Figma, the next push records keys:

- each published component's key in its file, under `$extensions["com.figma"].key`;
- in each token file, one block at the file's root: the variable collection's key, and a key for each typography or shadow style: `"$extensions": { "com.figma": { "collection": "…", "styles": { "type.heading": "…" } } }`.

Commit those changes, since they're how other projects find the library's components, variables and styles. Republish in Figma after adding tokens or components, then push again.

**In a project that uses the library**, pull handles each library component it needs like this:

- **If the library file has a key**, pull links to the published component (`importComponentByKeyAsync`). Instances in your file are real library instances, and they update when you accept library updates in Figma.
- **If there's no key yet, or the import fails**, pull builds a local copy on a page named `Libraries`. A failed import usually means the library isn't published or isn't enabled in this file, and pull warns when that happens. Copies are rebuilt on every pull. Once the library links, pull removes them.

Push writes library instances as `ds:forms/button`, whether they point at a linked component or a local copy. It never exports the `Libraries` page or library tokens.

Library tokens work the same way. If the token file records keys, pull links the library's published variables (found by name in the published collection) and styles (by key). Your own layers then bind to them, and your own tokens alias them. A token the published library doesn't have yet, or anything that fails to import, becomes a local copy, with a warning. Copies go into a collection per file, named like `ds / base`. Once tokens link, pull removes their copies, and the collection too when it's empty.

## Safety

- **Pull checks first.** If Figma has edits that aren't in the repo yet, pull lists the affected files and asks before overwriting them.
- **Push shows the file list** and writes nothing until you confirm. The server then runs the validator and shows its output.
- **The server only writes** under `tokens/`, `components/`, `screens/` and `assets/`, and only listens on 127.0.0.1.
- **Pull updates in place.** Components and component sets are updated without being recreated, so instances elsewhere in the Figma file stay linked.
- **Files in a newer format are left alone.** Pull won't build a project that has a design file in a `formatVersion` the plugin doesn't support, since it could misread it. Push never writes over such a file.
- **Nothing is ever deleted from the repo.** If a design exists in the repo but not in Figma, push reports it and leaves the file alone.

## Limitations (v0.1)

- **Only the default mode** of a variable collection is synced. Theme modes would map to DTCG resolver sets, which aren't supported yet.
- **Vector edits in Figma don't sync back** for vectors that came from an `.svg` file: the file keeps pointing to its `src`. Vectors drawn in Figma are exported as new SVG assets.
- **Instance overrides other than props** (for example, recoloring one layer inside an instance) aren't exported. This is intentional, since the format only allows props.
- **A copied layer that keeps the original's id** gets a new id on push, with a warning. The first layer in the tree keeps the old one.
- **A variant can't change the layer tree**, because patches change styles only. Push maps what it can and warns:
  - A layer deleted in a variant is saved as `visible: false` in that variant, so after the next pull it's there but hidden.
  - A layer added to some variants is added to the base tree hidden, and those variants show it.
  - A layer moved to another parent, or children reordered, can't be saved. Push reports these as dropped changes, so pull asks before wiping them.
  - A node whose type differs between variants is skipped.
- **Text bound to a prop** (`{props.label}`) can't have runs. If you style part of it in Figma, push warns and exports the most used style.
- **Runs keep only style and color.** Other per-range settings in Figma, such as underline or links, aren't exported.
- **Gradient angles are approximate**, so a gradient you edit in Figma may come back off by a few degrees.

## Tests

```
npm test
```

The tests run the real importer, exporter and built plugin against an in-memory mock of the Figma API (`test/mock-figma.mjs`). They cover pull/push round trips, in-place re-pulls, edits made in Figma, validation of the result, the pull safety check, and libraries (`test/libraries.mjs`): local copies, publishing and recording keys, linking, and falling back when a library can't be imported. In the mock, a "team library" is just the components of an earlier mock file, so none of the library behavior has been checked against real Figma yet. The mock stores properties but doesn't compute auto-layout, so it can't check how designs look in Figma. Try it on a real file before relying on it.
