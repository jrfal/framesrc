// Slot tests (SPEC.md §8.4): real plugin code against the mock Figma API, on a small inline project.
// The mock models Figma's documented slot API: a SLOT component property, a frame bound to it through
// componentPropertyReferences.slotContentId, and slot frames as the only instance sublayers that take new layers.
// None of this has been tried in real Figma.
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { join, dirname } from "node:path";
import { tmpdir } from "node:os";
import { installFigma } from "./mock-figma.mjs";
import { formatJson } from "../../lib/format-json.mjs";
import { validate, formatReport } from "../../lib/validate.mjs";

const { importProject, exportProject, Log } = await import("./dist/entry.mjs");
let failures = 0;
const check = (ok, msg) => { console.log(`${ok ? "PASS" : "FAIL"}  ${msg}`); if (!ok) failures++; };
const idOf = (n) => JSON.parse(n.getSharedPluginData("framesrc", "id") || "null");
const byId = (figma, id, type) => figma.root.findAll((n) => idOf(n) === id && (!type || n.type === type));
const page = (figma, name) => figma.root.children.find((p) => p.name === name);
const slotKey = (n) => n.componentPropertyReferences?.slotContentId;
// a slot frame inside a component or instance, by slot name (not inside nested instances)
function slotFrame(root, name) {
  const walk = (n) => { for (const c of n.children ?? []) { if (slotKey(c)?.split("#")[0] === name) return c; if (c.type !== "INSTANCE") { const f = walk(c); if (f) return f; } } };
  return walk(root);
}
const changed = (c) => Object.keys(c.json);
const text = (id, t) => ({ id, type: "text", text: t });
const button = (id, label) => ({ id, type: "instance", component: "button", props: { label } });

const designs = {
  "components/button.json": { formatVersion: "0.2", kind: "component", name: "button", props: { label: { type: "string", default: "Button" } },
    root: { id: "root", type: "box", layout: { direction: "row" }, children: [{ id: "label", type: "text", text: "{props.label}" }] } },
  "components/card.json": { formatVersion: "0.2", kind: "component", name: "card",
    props: {
      title: { type: "string", default: "Card" },
      body: { type: "slot", description: "The card's content.", default: [text("placeholder", "Content")] },
      actions: { type: "slot", allowed: ["button"] },
    },
    root: { id: "root", type: "box", layout: { direction: "column" }, children: [
      { id: "title", type: "text", text: "{props.title}" },
      { id: "body", type: "box", layout: { direction: "column" }, children: "{props.body}" },
      { id: "actions", type: "box", layout: { direction: "row" }, children: "{props.actions}" },
    ] } },
  "components/grid-card.json": { formatVersion: "0.2", kind: "component", name: "grid-card", props: { cells: { type: "slot" } },
    root: { id: "root", type: "box", layout: { direction: "grid", columns: ["1fr", "1fr"] }, children: "{props.cells}" } },
  "components/page.json": { formatVersion: "0.2", kind: "component", name: "page", props: { content: { type: "slot", default: [text("page-default", "Page content")] } },
    root: { id: "root", type: "box", layout: { direction: "column" }, children: [{ id: "main", type: "instance", component: "card", props: { title: "Page", body: "{props.content}" } }] } },
  "components/stack.json": { formatVersion: "0.2", kind: "component", name: "stack", props: { items: { type: "slot", default: [text("item", "Item")] } },
    root: { id: "root", type: "box", layout: { direction: "column" }, children: "{props.items}" } },
  "screens/s.json": { formatVersion: "0.2", kind: "screen", name: "s", root: { id: "screen-root", type: "box", width: 600, layout: { direction: "column" }, children: [
    { id: "c1", type: "instance", component: "card", props: { title: "Welcome", body: [text("hello", "Hello"), button("go", "Go")], actions: [button("ok", "OK")] } },
    { id: "c2", type: "instance", component: "card" },
    { id: "c3", type: "instance", component: "card", props: { body: [] } },
    { id: "p1", type: "instance", component: "page", props: { content: [text("from-screen", "From the screen")] } },
    { id: "p2", type: "instance", component: "page" },
  ] } },
};
const bundle = { root: "x", tokens: {}, designs: structuredClone(designs), assets: {}, libraries: {}, deps: {} };

const figma = installFigma();
let log = new Log();
await importProject(bundle, log);
const warns = log.lines.filter((l) => l.level === "warn").map((l) => l.msg);
check(!log.lines.some((l) => l.level === "error"), `pull completes without errors (${log.lines.filter((l) => l.level === "error").map((l) => l.msg).join("; ") || "none"})`);

// ---- the component
const cardComp = page(figma, "Components").children.find((n) => n.name === "card");
const defs = cardComp.componentPropertyDefinitions;
const keyOf = (name) => Object.keys(defs).find((k) => k.split("#")[0] === name);
check(defs[keyOf("body")]?.type === "SLOT" && defs[keyOf("actions")]?.type === "SLOT", `slot props become SLOT properties (${Object.entries(defs).map(([k, d]) => `${k}:${d.type}`).join(", ")})`);
check(defs[keyOf("body")].description === "The card's content.", "a slot's description becomes the property's description");
const buttonComp = page(figma, "Components").children.find((n) => n.name === "button");
check(JSON.stringify(defs[keyOf("actions")].preferredValues) === JSON.stringify([{ type: "COMPONENT", key: buttonComp.key }]), "allowed becomes the slot's preferred values");
const bodyFrame = byId(figma, "body").find((n) => n.parent === cardComp);
check(slotKey(bodyFrame) === keyOf("body"), "the box that places a slot is bound to the SLOT property");
check(bodyFrame.children.length === 1 && idOf(bodyFrame.children[0]) === "placeholder" && bodyFrame.children[0].characters === "Content", "the slot's default content is built in the component's slot frame");

// ---- instances
const inst = (id) => byId(figma, id, "INSTANCE")[0];
const c1Body = slotFrame(inst("c1"), "body");
check(c1Body && c1Body.children.map(idOf).join(",") === "hello,go" && c1Body.children[0].characters === "Hello" && c1Body.children[1].type === "INSTANCE",
  `an instance's slot content is built in its slot frame (${c1Body?.children.map(idOf).join(",")})`);
check(slotFrame(inst("c1"), "actions").children.map(idOf).join(",") === "ok", "each slot gets its own content");
const c2Body = slotFrame(inst("c2"), "body");
check(c2Body.children.length === 1 && c2Body.children[0].id.startsWith("I") && c2Body.children[0].characters === "Content", "an instance that doesn't set a slot shows the default content");
check(slotFrame(inst("c3"), "body").children.length === 0, "an empty slot value empties the slot");

// ---- what pull can't do yet
check(warns.some((w) => w.includes("grid-card>root") && w.includes("can't make a grid frame a slot")), "a slot in a grid box is a warning");
const gridRoot = page(figma, "Components").children.find((n) => n.name === "grid-card");
check(!slotKey(gridRoot) && gridRoot.layoutMode === "GRID", "a grid box that places a slot stays an unbound grid frame");
check(warns.some((w) => w.includes("stack>root") && w.includes(`couldn't bind slotContentId to "items"`)), "a slot Figma won't bind, here on a component's root, is a warning");

// ---- a slot passed on: page places its "content" slot in its card's "body"
const pageComp = page(figma, "Components").children.find((n) => n.name === "page");
const pageKey = Object.keys(pageComp.componentPropertyDefinitions).find((k) => k.startsWith("content#"));
const mainCard = byId(figma, "main", "INSTANCE").find((n) => n.parent === pageComp);
const passed = mainCard && mainCard.findAll((n) => slotKey(n) === pageKey)[0];
check(passed && idOf(passed) === "body", `the inner instance's slot frame is bound to the outer component's slot (${passed ? idOf(passed) : "none"})`);
check(passed?.children.map(idOf).join(",") === "page-default", `it shows the outer slot's default content (${passed?.children.map(idOf).join(",")})`);
const p1Frame = inst("p1").findAll((n) => slotKey(n) === pageKey)[0];
check(p1Frame?.children.map(idOf).join(",") === "from-screen" && p1Frame.children[0].characters === "From the screen", `an instance of the outer component fills the passed-on slot (${p1Frame?.children.map(idOf).join(",")})`);
const p2Frame = inst("p2").findAll((n) => slotKey(n) === pageKey)[0];
check(p2Frame?.children.length === 1 && p2Frame.children[0].characters === "Page content", "an instance that doesn't set it shows the outer default");
check(!warns.some((w) => w.includes("page")), `passing a slot on doesn't warn (${warns.filter((w) => w.includes("page")).join("; ") || "none"})`);

// ---- push
let c = await exportProject(bundle, (log = new Log()));
check(changed(c).length === 0, `push right after pull changes nothing (got: ${changed(c).join(", ") || "none"})`);

// edit slot content in an instance, fill an empty slot, and change a component's default content
await figma.loadFontAsync({ family: "Inter", style: "Regular" });
c1Body.children[0].characters = "Hello again";
const added = figma.createText(); added.name = "Note"; added.characters = "Nothing yet";
slotFrame(inst("c3"), "body").appendChild(added);
bodyFrame.children[0].characters = "Put content here";
p1Frame.children[0].characters = "Edited on the screen";
passed.children[0].characters = "Edited page default";
c = await exportProject(bundle, (log = new Log()));
check(JSON.stringify(changed(c).sort()) === JSON.stringify(["components/card.json", "components/page.json", "screens/s.json"]), `edits touch the card, the page and the screen (${changed(c).join(", ")})`);
check((c.dropped ?? []).length === 0, `edits in slots aren't reported as dropped overrides (${(c.dropped ?? []).join("; ") || "none"})`);
const s = c.json["screens/s.json"], card = c.json["components/card.json"];
const props = (id) => s.root.children.find((n) => n.id === id).props;
check(props("c1").body[0].text === "Hello again" && props("c1").body[1].component === "button", "edited slot content is saved in the screen");
check(props("c3").body?.length === 1 && props("c3").body[0].id === "note" && props("c3").body[0].text === "Nothing yet", `a layer added to a slot is saved with a new id (${JSON.stringify(props("c3").body)})`);
check(props("c2") === undefined, "an instance showing the default content still sets no slot");
check(card.props.body.default[0].text === "Put content here" && card.root.children[1].children === "{props.body}", "edited default content is saved as the slot's default");
const pageFile = c.json["components/page.json"];
check(pageFile?.props.content.default[0].text === "Edited page default" && pageFile.root.children[0].props.body === "{props.content}", "a passed-on slot's default is saved, and the inner instance still passes it on");
check(props("p1").content[0].text === "Edited on the screen" && props("p2") === undefined, "content filled through a passed-on slot is saved in the screen");

// the saved files validate
const tmp = mkdtempSync(join(tmpdir(), "plugin-slots-"));
for (const [p, d] of Object.entries({ ...designs, ...c.json })) { mkdirSync(dirname(join(tmp, p)), { recursive: true }); writeFileSync(join(tmp, p), formatJson(d)); }
const r = validate(tmp);
check(r.ok, `the pushed project validates${r.ok ? "" : "\n" + formatReport(r)}`);
rmSync(tmp, { recursive: true });

// pull again from the pushed files, then push: nothing changes
const b2 = { ...bundle, designs: { ...bundle.designs, ...c.json } };
await importProject(b2, new Log());
c = await exportProject(b2, (log = new Log()));
check(changed(c).length === 0, `pull of the pushed files then push changes nothing (got: ${changed(c).join(", ") || "none"})`);

if (failures) { console.log(`${failures} failed`); process.exit(1); }
