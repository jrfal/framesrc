// A Figma file made by hand, never pulled, pushed into an empty project: components anywhere in the file that the
// linked screens use are exported too, and Figma property names become valid prop names. Then pull and push again.
import { readFileSync, mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { join, dirname } from "node:path";
import { tmpdir } from "node:os";
import { installFigma } from "./mock-figma.mjs";
import { validate, formatReport } from "../../lib/index.mjs";

const figma = installFigma();
let resolveNext;
figma.showUI = () => {};
figma.ui = { postMessage: (m) => { if (m.type !== "selection" && m.type !== "synced") resolveNext?.(m); } };
figma.clientStorage = { getAsync: async () => undefined, setAsync: async () => {} };
globalThis.__html__ = "";
new Function(readFileSync("dist/code.js", "utf8"))();
const send = (m) => new Promise((r) => { resolveNext = r; figma.ui.onmessage(m); });

let fail = 0;
const check = (ok, msg) => { console.log(`${ok ? "PASS" : "FAIL"}  ${msg}`); if (!ok) fail++; };
const data = (n, k) => { const v = n.getSharedPluginData("framesrc", k); return v ? JSON.parse(v) : undefined; };
const vec = (svg) => { const v = figma.createVector(); v.name = "Vector"; v._svg = svg; return v; };
const text = (s) => { const t = figma.createText(); t.characters = s; return t; };

await figma.loadFontAsync({ family: "Inter", style: "Regular" });
// one page, as a designer would start: components and screens side by side, nothing named "Components"
const design = figma.root.children[0]; design.name = "Design";
const parts = figma.createPage(); parts.name = "Parts";
// avatars: the card swaps one in; Eli is only ever a swap value
const nina = figma.createComponent(); nina.name = "Avatar Nina"; design.appendChild(nina);
const eli = figma.createComponent(); eli.name = "Avatar Eli"; parts.appendChild(eli);
// a component with a text and a boolean property, named the way designers name them
const card = figma.createComponent(); card.name = "Post card"; design.appendChild(card);
const author = text("Maya"); author.name = "Author"; card.appendChild(author);
const photo = figma.createFrame(); photo.name = "Photo"; card.appendChild(photo);
const authorKey = card.addComponentProperty("Author name", "TEXT", "Maya");
const imageKey = card.addComponentProperty("Show image", "BOOLEAN", true);
author.componentPropertyReferences = { characters: authorKey };
const face = nina.createInstance(); card.appendChild(face);
card.appendChild(vec("heart")); nina.appendChild(vec("face"));
const avatarKey = card.addComponentProperty("Author avatar", "INSTANCE_SWAP", nina.id);
face.componentPropertyReferences = { mainComponent: avatarKey };
photo.componentPropertyReferences = { visible: imageKey };
// a component set with a variant property, nested in a frame on another page
const holder = figma.createFrame(); holder.name = "Buttons"; parts.appendChild(holder);
const small = figma.createComponent(); small.name = "Button size=Small"; small.appendChild(text("Go")); small.appendChild(vec("arrow"));
const large = figma.createComponent(); large.name = "Button size=Large"; large.appendChild(text("Go")); large.appendChild(vec("arrow"));
const button = figma.combineAsVariants([small, large], holder); button.name = "Button";
large.fills = [{ type: "SOLID", color: { r: 1, g: 0, b: 0 }, opacity: 1, visible: true }];
// a layer with a fill only in the default variant
const chip = () => { const f = figma.createFrame(); f.name = "Chip"; return f; };
small.appendChild(chip()); large.appendChild(chip());
small.children[2].fills = [{ type: "SOLID", color: { r: 0, g: 0, b: 1 }, opacity: 1, visible: true }]; large.children[2].fills = [];
// ids an earlier push gave each variant's own layers, before push matched them to the default variant's
const setId = (n, id) => n.setSharedPluginData("framesrc", "id", JSON.stringify(id));
setId(small, "button-size-small"); setId(small.children[0], "go");
setId(large, "button-size-large"); setId(large.children[0], "go-2");
// a screen using both
const feed = figma.createFrame(); feed.name = "Feed"; design.appendChild(feed);
const post = card.createInstance(); feed.appendChild(post);
post.setProperties({ [authorKey]: "Eli", [imageKey]: false, [avatarKey]: eli.id });
const go = small.createInstance(); feed.appendChild(go);
go.setProperties({ "Button size": "Large" });
const go2 = small.createInstance(); feed.appendChild(go2);

figma.currentPage = design; design.selection = [feed];
await send({ type: "link" });
const empty = { root: "/new", tokens: {}, designs: {}, assets: {} };
let r = await send({ type: "push", bundle: empty });
const files = r.changes?.json ?? {};
check(Object.keys(files).sort().join() === "components/avatar-eli.json,components/avatar-nina.json,components/button.json,components/post-card.json,screens/feed.json",
  `push exports the components the screen uses, wherever they are (${Object.keys(files)})`);
const cardFile = files["components/post-card.json"], buttonFile = files["components/button.json"], feedFile = files["screens/feed.json"];
check(JSON.stringify(Object.keys(cardFile?.props ?? {})) === '["authorName","showImage","authorAvatar"]' && JSON.stringify(Object.keys(buttonFile?.props ?? {})) === '["buttonSize"]',
  `Figma property names become prop names (${Object.keys(cardFile?.props ?? {})}; ${Object.keys(buttonFile?.props ?? {})})`);
const insts = feedFile?.root.children ?? [];

check(JSON.stringify(insts[0]?.props) === '{"authorName":"Eli","showImage":false,"authorAvatar":"avatar-eli"}' && JSON.stringify(insts[1]?.props) === '{"buttonSize":"Large"}' && !insts[2]?.props,
  `instance props use the same names (${JSON.stringify(insts.map((i) => i.props))})`);
check(JSON.stringify(cardFile?.root.children.slice(0, 3).map((c) => c.text ?? c.visible ?? c.component)) === '["{props.authorName}","{props.showImage}","{props.authorAvatar}"]',
  `bindings use the same names (${JSON.stringify(cardFile?.root.children.map((c) => c.text ?? c.visible ?? c.component))})`);
check(!r.log.some((l) => /exists only in some variants/.test(l.msg)) && JSON.stringify(buttonFile?.variants) === '{"buttonSize=Large":{"button-size-small":{"fill":"#ff0000"},"chip":{"fill":"#00000000"}}}',
  `a variant's own layers match the default variant's, even with ids an earlier push gave them (${JSON.stringify(buttonFile?.variants)})`);
check(!r.log.some((l) => l.level === "warn" && /isn't a synced component/.test(l.msg)), "no warning about unsynced components");
check(!r.log.some((l) => /has the same id as another layer/.test(l.msg)) && insts[1]?.id !== "button-size-small" && insts[2]?.id !== "button-size-small" && insts[1]?.id !== insts[2]?.id,
  `instances don't take their component's id as their own (${insts.map((i) => i.id)}; ${r.log.filter((l) => /same id/.test(l.msg)).map((l) => l.msg)})`);
const srcs = [cardFile, files["components/avatar-nina.json"]].map((f) => JSON.stringify(f).match(/assets\/vectors\/[^"]+/)?.[0]);
check(srcs[0] && srcs[1] && srcs[0] !== srcs[1] && Object.keys(r.changes.base64).filter((p) => p.startsWith("assets/vectors/")).length === 3,
  `vectors with the same layer name in different designs get different files (${srcs}; ${Object.keys(r.changes.base64)})`);

// the written files form a valid project
const dir = mkdtempSync(join(tmpdir(), "framesrc-made-"));
for (const [p, d] of Object.entries(files)) { mkdirSync(dirname(join(dir, p)), { recursive: true }); writeFileSync(join(dir, p), JSON.stringify(d)); }
for (const [p, b64] of Object.entries(r.changes.base64)) { mkdirSync(dirname(join(dir, p)), { recursive: true }); writeFileSync(join(dir, p), Buffer.from(b64, "base64")); }
const v = validate(dir);
check(v.errors.length === 0, `the pushed files validate (${v.errors.length} errors)${v.errors.length ? "\n" + formatReport(v) : ""}`);
rmSync(dir, { recursive: true, force: true });

// pull them back: the components are rebuilt where they are, keeping their Figma names
const bundle = { root: "/new", tokens: {}, designs: files, assets: r.changes.base64 };
r = await send({ type: "pull", bundle });
const comps = figma.root.children.flatMap((p) => p.findAll((n) => n.type === "COMPONENT" || n.type === "COMPONENT_SET")).filter((n) => n.parent?.type !== "COMPONENT_SET");
const compPage = figma.root.children.find((p) => p.name === "Components");
if (r.type !== "pulled") console.log("      paused for", JSON.stringify(r.files), JSON.stringify(r.dropped));
check(r.type === "pulled" && comps.length === 4 && card.parent === design && button.parent === holder && !(compPage?.children.length),
  `pull rebuilds the components in place, with no copies (${r.type}; ${comps.length} components, ${compPage?.children.length ?? 0} on Components)`);
const defs = Object.keys(card.componentPropertyDefinitions).map((k) => k.split("#")[0]).sort().join();
check(defs === "Author avatar,Author name,Show image" && button.children.map((c) => c.name).sort().join() === "Button size=Large,Button size=Small",
  `Figma keeps its property and variant names (${defs}; ${button.children.map((c) => c.name)})`);
check(post.main === card && go.main.parent === button && go.componentProperties["Button size"]?.value === "Large",
  `instances elsewhere stay linked (${go.componentProperties["Button size"]?.value})`);
// a variant added in the repo is named with the set's Figma property names
const more = structuredClone(bundle);
more.designs["components/button.json"].props.buttonSize.values.push("Huge");
r = await send({ type: "pull", bundle: more });
check(button.children.map((c) => c.name).join() === "Button size=Small,Button size=Large,Button size=Huge" && Object.keys(button.componentPropertyDefinitions).join() === "Button size",
  `a new variant uses the set's property name (${button.children.map((c) => c.name)})`);
r = await send({ type: "pull", bundle, force: true });
r = await send({ type: "push", bundle });
check(r.type === "changes" && Object.keys(r.changes.json).length === 0, `push right after the pull changes nothing (${Object.keys(r.changes?.json ?? {})})`);

console.log(fail ? `\n${fail} failed` : "\nall passed");
process.exit(fail ? 1 : 0);
