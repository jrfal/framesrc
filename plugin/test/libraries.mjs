// Library tests: example-app uses example/ as library "ds". Real plugin code against the mock Figma API.
// A: the library isn't published -> local copies on the Libraries page.
// B: the library's Figma file is published and pushed (recording keys) -> the app links to it.
import { readFileSync, readdirSync, statSync, existsSync, writeFileSync, mkdirSync, mkdtempSync, cpSync, rmSync } from "node:fs";
import { join, relative, sep, dirname } from "node:path";
import { tmpdir } from "node:os";
import { execFileSync } from "node:child_process";
import { installFigma, publish } from "./mock-figma.mjs";
import { formatJson } from "../../lib/format-json.mjs";
import { loadProjects } from "../../lib/project.mjs";

const repo = join(dirname(new URL(import.meta.url).pathname), "../..");
const { importProject, exportProject, Log } = await import("./dist/entry.mjs");

// same shape as GET /project in lib/serve.mjs
const walk = (dir, test) => !existsSync(dir) ? [] : readdirSync(dir).flatMap((f) => { const p = join(dir, f); return statSync(p).isDirectory() ? walk(p, test) : test(p) ? [p] : []; });
function files(dir) {
  const r = (p) => relative(dir, p).split(sep).join("/");
  const read = (p) => JSON.parse(readFileSync(p, "utf8"));
  return {
    tokens: Object.fromEntries(walk(join(dir, "tokens"), (p) => p.endsWith(".tokens.json")).map((p) => [r(p), read(p)])),
    designs: Object.fromEntries(["components", "screens"].flatMap((d) => walk(join(dir, d), (p) => p.endsWith(".json")).map((p) => [r(p), read(p)]))),
    assets: Object.fromEntries(walk(join(dir, "assets"), () => true).map((p) => [r(p), readFileSync(p).toString("base64")])),
  };
}
function bundle(root) {
  const { projects: [own, ...libs] } = loadProjects(root);
  const aliases = (p) => Object.fromEntries(Object.entries(p.libraries).map(([a, l]) => [a, l.key]));
  return { root, ...files(root), libraries: aliases(own), deps: Object.fromEntries(libs.map((p) => [p.key, { ...files(p.dir), libraries: aliases(p) }])) };
}
function writeChanges(dir, c) {
  for (const [p, d] of Object.entries(c.json)) { mkdirSync(dirname(join(dir, p)), { recursive: true }); writeFileSync(join(dir, p), formatJson(d)); }
  for (const [p, b] of Object.entries(c.base64)) { mkdirSync(dirname(join(dir, p)), { recursive: true }); writeFileSync(join(dir, p), Buffer.from(b, "base64")); }
}
const validate = (dir) => { try { execFileSync("node", [join(repo, "bin/framesrc.mjs"), "validate", dir], { stdio: "pipe" }); return ""; } catch (e) { return e.stdout.toString(); } };

let failures = 0;
const check = (ok, msg) => { console.log(`${ok ? "PASS" : "FAIL"}  ${msg}`); if (!ok) failures++; };
const changed = (c) => [...Object.keys(c.json), ...Object.keys(c.base64)];
const errors = (log) => log.lines.filter((l) => l.level === "error").map((l) => l.msg);
const page = (figma, name) => figma.root.children.find((p) => p.name === name);
const byId = (root, id) => root.findAll((n) => n.getSharedPluginData("framesrc", "id") === JSON.stringify(id))[0];
const designOf = (n) => JSON.parse(n.getSharedPluginData("framesrc", "design") || "null");
const mainOf = (inst) => inst.main.parent?.type === "COMPONENT_SET" ? inst.main.parent : inst.main;

const tmp = mkdtempSync(join(tmpdir(), "plugin-libs-"));
cpSync(join(repo, "example"), join(tmp, "example"), { recursive: true });
cpSync(join(repo, "example-app"), join(tmp, "example-app"), { recursive: true });
const app = join(tmp, "example-app"), lib = join(tmp, "example");

// ---- A. unpublished library: local copies
{
  const figma = installFigma();
  const b = bundle(app);
  let log = new Log();
  await importProject(b, log);
  check(errors(log).length === 0, `A: pull completes without errors (${errors(log).join("; ") || "none"})`);
  const libPage = page(figma, "Libraries");
  const copies = (libPage?.children ?? []).map(designOf).sort();
  check(JSON.stringify(copies) === JSON.stringify(["ds:display/user-card", "ds:forms/button"]), `A: the library components the app uses are copied to the Libraries page (${copies.join(", ")})`);
  check(log.lines.some((l) => l.msg.includes("ds:forms/button: no Figma key")), "A: the log says why they're copies");
  const home = page(figma, "Screens").children[0];
  check(designOf(mainOf(byId(home, "card-linus"))) === "ds:display/user-card", "A: library instances on a screen use the copies");
  const topBar = page(figma, "Components").children.find((n) => designOf(n) === "nav/top-bar");
  check(mainOf(byId(topBar, "action"))?.name === "ds:forms/button" && byId(topBar, "action").main.variantProperties.variant === "secondary",
    "A: a local component's swap default links to the copied library set, in the right variant");
  const vars = await figma.variables.getLocalVariableCollectionsAsync();
  check(vars.some((c) => c.name === "ds / base") && vars.some((c) => c.name === "app"), `A: library tokens get their own collection (${vars.map((c) => c.name).join(", ")})`);

  let c = await exportProject(b, (log = new Log()));
  check(changed(c).length === 0, `A: push right after pull changes nothing, and writes no library files (got: ${changed(c).join(", ") || "none"})`);

  // edits in the app file: a library instance's prop, a new library instance, a library token value
  const ada = byId(home, "card-ada");
  ada.setProperties({ [Object.keys(ada.componentProperties).find((k) => k.startsWith("online"))]: true });
  const extra = libPage.children.find((n) => designOf(n) === "ds:display/user-card").createInstance();
  extra.name = "Card Extra";
  byId(home, "cards").appendChild(extra);
  const ink = (await figma.variables.getLocalVariablesAsync()).find((v) => v.name === "color/text/primary");
  ink.setValueForMode(Object.keys(ink.valuesByMode)[0], { r: 1, g: 0, b: 0, a: 1 });
  c = await exportProject(b, (log = new Log()));
  const cards = c.json["screens/home.json"]?.root.children[1].children[1].children ?? [];
  check(JSON.stringify(changed(c)) === JSON.stringify(["screens/home.json"]), `A: edits change only the app's own files (${changed(c).join(", ")})`);
  check(cards.find((n) => n.id === "card-ada")?.props?.online === undefined && cards.find((n) => n.id === "card-ada")?.component === "ds:display/user-card",
    "A: a prop edit on a library instance keeps the ds: name (online=true is the default, so it's dropped)");
  check(cards.find((n) => n.id === "card-extra")?.component === "ds:display/user-card", "A: a new instance of a library copy exports as ds:display/user-card");
  writeChanges(app, c);
  const v = validate(app);
  check(v === "", `A: the edited app validates ${v}`);

  // pull again: copies rebuilt in place, not duplicated
  const before = libPage.children.map((n) => n.id).join();
  await importProject(bundle(app), (log = new Log()));
  check(libPage.children.map((n) => n.id).join() === before, "A: a second pull rebuilds the copies in place");
}

// ---- B. published library: link by key
let libNodes;
{
  // the library's own Figma file: pull, publish, push -> files record component, collection and style keys
  const figma = installFigma();
  const lb = bundle(lib);
  await importProject(lb, new Log());
  libNodes = [
    ...page(figma, "Components").children,
    ...await figma.variables.getLocalVariableCollectionsAsync(), ...await figma.variables.getLocalVariablesAsync(),
    ...await figma.getLocalTextStylesAsync(), ...await figma.getLocalEffectStylesAsync(),
  ];
  let c = await exportProject(lb, new Log());
  check(changed(c).length === 0, "B: pushing an unpublished library records no keys");
  publish(libNodes);
  c = await exportProject(lb, new Log());
  const keys = Object.fromEntries(Object.entries(c.json).filter(([p]) => p.startsWith("components/")).map(([p, d]) => [p, d.$extensions?.["com.figma"]?.key]));
  const libComponents = Object.keys(lb.designs).filter((p) => p.startsWith("components/")).sort();
  check(JSON.stringify(Object.keys(keys).sort()) === JSON.stringify(libComponents) && Object.values(keys).every(Boolean),
    `B: after publishing, push records each component's key (${JSON.stringify(keys)})`);
  const tk = c.json["tokens/base.tokens.json"]?.$extensions?.["com.figma"];
  check(!!tk?.collection && JSON.stringify(Object.keys(tk.styles ?? {})) === JSON.stringify(["shadow.card", "type.body", "type.heading", "type.label"]),
    `B: the token file records its collection key and one key per style, once, at its root (${JSON.stringify(tk)})`);
  const tokenDiff = Object.keys(c.json["tokens/base.tokens.json"] ?? {}).filter((k) => JSON.stringify(c.json["tokens/base.tokens.json"][k]) !== JSON.stringify(lb.tokens["tokens/base.tokens.json"][k]));
  check(JSON.stringify(tokenDiff) === JSON.stringify(["$extensions"]), `B: recording keys changes nothing else in the token file (${tokenDiff.join(", ")})`);
  writeChanges(lib, c);
  const v = validate(lib);
  check(v === "", `B: the library with keys validates ${v}`);
  c = await exportProject(bundle(lib), new Log());
  check(changed(c).length === 0, `B: pushing again changes nothing (got: ${changed(c).join(", ") || "none"})`);
}
{
  // a fresh app file, with the library published and its files carrying keys: pull links to it
  const figma = installFigma({ library: libNodes });
  const b = bundle(app);
  let log = new Log();
  await importProject(b, log);
  check(errors(log).length === 0 && !log.lines.some((l) => l.level === "warn"), `B: pull links without warnings (${log.lines.filter((l) => l.level !== "info").map((l) => l.msg).join("; ") || "none"})`);
  const home = page(figma, "Screens").children[0];
  const card = mainOf(byId(home, "card-linus"));
  check(card.remote === true && card._published === true, "B: library instances use the published (remote) component");
  const topBar = page(figma, "Components").children.find((n) => designOf(n) === "nav/top-bar");
  check(mainOf(byId(topBar, "action")).remote && byId(topBar, "action").main.variantProperties.variant === "secondary", "B: a swap default links to the remote set, in the right variant");
  check(!(page(figma, "Libraries")?.children.length), "B: no local copies when everything links");
  const collections = (await figma.variables.getLocalVariableCollectionsAsync()).map((x) => x.name);
  const styles = [...await figma.getLocalTextStylesAsync(), ...await figma.getLocalEffectStylesAsync()].map((x) => x.name);
  check(JSON.stringify(collections) === JSON.stringify(["app"]) && styles.length === 0, `B: no local copies of library variables or styles (collections: ${collections.join(", ")}; styles: ${styles.join(", ") || "none"})`);
  const title = byId(topBar, "title");
  const fillVar = await figma.variables.getVariableByIdAsync(title.fills[0].boundVariables?.color?.id);
  const textStyle = await figma.getStyleByIdAsync(title.textStyleId);
  check(fillVar?.remote && fillVar.name === "color/text/primary" && textStyle?.remote && textStyle.name === "type/heading",
    `B: the app's own layers bind to the library's variables and styles (${fillVar?.name} remote=${fillVar?.remote}, ${textStyle?.name} remote=${textStyle?.remote})`);
  const mark = (await figma.variables.getLocalVariablesAsync()).find((x) => x.name === "color/brand/mark");
  const target = await figma.variables.getVariableByIdAsync(Object.values(mark.valuesByMode)[0].id);
  check(target?.remote && target.name === "palette/blue-600", `B: an app token aliasing a library token aliases the library's variable (${target?.name} remote=${target?.remote})`);
  let c = await exportProject(b, new Log());
  check(changed(c).length === 0, `B: push right after a linked pull changes nothing (got: ${changed(c).join(", ") || "none"})`);
  // a new instance of a remote component: no snapshot, so its name has to come from the recorded key
  const extra = card.createInstance();
  extra.name = "Card New";
  byId(home, "cards").appendChild(extra);
  log = new Log();
  c = await exportProject(b, log);
  const added = c.json["screens/home.json"]?.root.children[1].children[1].children.find((n) => n.id === "card-new");
  check(added?.component === "ds:display/user-card" && !log.lines.some((l) => l.level === "warn"), `B: a new instance of a linked component exports as ds:display/user-card (${added?.component})`);
}
{
  // copies made before publishing are removed once the library links
  const figma = installFigma({ library: libNodes });
  const b = bundle(app);
  const noKeys = structuredClone(b);
  for (const d of Object.values(noKeys.deps["ds:"].designs)) delete d.$extensions;
  for (const t of Object.values(noKeys.deps["ds:"].tokens)) delete t.$extensions;
  await importProject(noKeys, new Log());
  const counts = async () => [page(figma, "Libraries")?.children.length ?? 0, (await figma.variables.getLocalVariableCollectionsAsync()).length, (await figma.getLocalTextStylesAsync()).length].join("/");
  const before = await counts();
  const log = new Log();
  await importProject(b, log);
  const after = await counts();
  check(before === "2/2/3" && after === "0/1/0", `B: copies (components/collections/text styles) are removed once the library links (${before} -> ${after})`);
  check(errors(log).length === 0, `B: relinking runs without errors (${errors(log).join("; ") || "none"})`);
  const c = await exportProject(b, new Log());
  check(changed(c).length === 0, `B: push after relinking changes nothing (got: ${changed(c).join(", ") || "none"})`);
}
{
  // a token added to the library since it was published: that one token is copied, the rest link
  const gray = libNodes.find((n) => n.name === "palette/gray-50");
  gray._published = false;
  const figma = installFigma({ library: libNodes });
  const log = new Log();
  await importProject(bundle(app), log);
  const local = (await figma.variables.getLocalVariablesAsync()).filter((v) => !v.name.startsWith("color/brand")).map((v) => v.name);
  check(log.lines.some((l) => l.level === "warn" && l.msg.includes("{palette.gray-50}: not in the published library")) && JSON.stringify(local) === JSON.stringify(["palette/gray-50"]),
    `B: a token missing from the published library is copied, with a warning (local: ${local.join(", ")})`);
  gray._published = true;
}
{
  // keys recorded, but the library isn't available in this file: warn and fall back to copies
  const figma = installFigma();
  const log = new Log();
  await importProject(bundle(app), log);
  check(log.lines.some((l) => l.level === "warn" && l.msg.includes("couldn't import from the Figma library")) && page(figma, "Libraries")?.children.length === 2,
    "B: if the library can't be imported, pull warns and uses local copies");
  check(log.lines.some((l) => l.level === "warn" && l.msg.includes("couldn't load the library's variables")) && (await figma.variables.getLocalVariableCollectionsAsync()).some((x) => x.name === "ds / base"),
    "B: ... and local copies of its tokens");
}

rmSync(tmp, { recursive: true, force: true });
console.log(failures ? `\n${failures} failed` : "\nall passed");
process.exit(failures ? 1 : 0);
