// Validator and renderer tests for slots (SPEC.md §8.4). Builds small projects in a temp folder.
// Usage: node test/slots.test.mjs
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { join, dirname } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { validate, formatReport } from "../lib/validate.mjs";
import { render } from "../lib/render.mjs";

const tmp = mkdtempSync(join(tmpdir(), "framesrc-slots-"));
let fail = 0;
const check = (ok, msg, detail = "") => { console.log(`${ok ? "PASS" : "FAIL"}  ${msg}`); if (!ok) { fail++; if (detail) console.log(detail.replace(/^/gm, "      ")); } };

const write = (path, data) => { const p = join(tmp, path); mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, JSON.stringify(data, null, 2)); };
const text = (id, t = "Text") => ({ id, type: "text", text: t });
const button = (id, label = "OK") => ({ id, type: "instance", component: "button", props: { label } });

// a fresh project: a button, a card with two slots, and whatever the test adds
function project({ card = {}, files = {} } = {}) {
  rmSync(join(tmp, "components"), { recursive: true, force: true });
  rmSync(join(tmp, "screens"), { recursive: true, force: true });
  write("components/button.json", { formatVersion: "0.2", kind: "component", name: "button", props: { label: { type: "string", default: "OK" } }, root: { id: "root", type: "text", text: "{props.label}" } });
  write("components/card.json", {
    formatVersion: "0.2", kind: "component", name: "card",
    props: { body: { type: "slot", default: [text("placeholder", "Content")] }, actions: { type: "slot", allowed: ["button"] } },
    root: { id: "root", type: "box", children: [{ id: "body", type: "box", children: "{props.body}" }, { id: "actions", type: "box", children: "{props.actions}" }] },
    ...card,
  });
  for (const [path, data] of Object.entries(files)) write(path, data);
  const r = validate(tmp);
  return { ...r, out: formatReport(r) };
}
const screen = (children, extra = {}) => ({ "screens/s.json": { formatVersion: "0.2", kind: "screen", name: "s", root: { id: "root", type: "box", children }, ...extra } });
const card = (id, props) => ({ id, type: "instance", component: "card", props });
const has = (r, s) => r.errors.some((e) => e.message.includes(s));

let r = project({ files: screen([card("c", { body: [text("hello"), { id: "row", type: "box", children: [button("go")] }], actions: [button("ok"), button("cancel", "Cancel")] })]) });
check(r.ok && r.warnings.length === 0, "a component with slots, and a screen that fills them, validate cleanly", r.out);

r = project({ files: screen([card("c", {})]) });
check(r.ok, "an instance can leave its slots unset", r.out);

// passing a slot on
const page = (content, extra = {}) => ({ "components/page.json": { formatVersion: "0.2", kind: "component", name: "page", props: { content: { type: "slot" } }, root: { id: "root", type: "box", children: [card("main", { body: content })] }, ...extra } });
r = project({ files: page("{props.content}") });
check(r.ok && r.warnings.length === 0, "a component can pass its own slot on to an instance's slot", r.out);
r = project({ files: page([{ id: "wrap", type: "box", children: "{props.content}" }]) });
check(r.ok, "a component can place its own slot inside slot content it passes on", r.out);

// formatVersion
r = project({ files: screen([card("c", { body: [text("hello")] })], { formatVersion: undefined }) });
check(has(r, `uses slots, so it must declare "formatVersion": "0.2"`), "a file with slot content must declare 0.2", r.out);
r = project({ card: { formatVersion: "0.1" } });
check(has(r, `uses slots, so it must declare "formatVersion": "0.2"`), "a file that declares slots must declare 0.2", r.out);

// placing
r = project({ card: { props: { body: { type: "string", default: "x" }, actions: { type: "slot" } } } });
check(has(r, `{props.body} is a string prop; children needs a slot prop`), "children must refer to a slot prop", r.out);
r = project({ files: screen([{ id: "b", type: "box", children: "{props.body}" }]) });
check(has(r, `screens have no props ({props.body})`), "a screen can't place a slot", r.out);
r = project({ card: { root: { id: "root", type: "box", children: [{ id: "a", type: "box", children: "{props.body}" }, { id: "b", type: "box", children: "{props.body}" }, { id: "actions", type: "box", children: "{props.actions}" }] } } });
check(has(r, `slot "body" is already used at root>a.children`), "a slot can't be placed twice", r.out);
r = project({ files: page("{props.content}", { root: { id: "root", type: "box", children: [card("main", { body: "{props.content}" }), { id: "again", type: "box", children: "{props.content}" }] } }) });
check(has(r, `slot "content" is already used`), "a slot can't be both passed on and placed", r.out);
r = project({ card: { root: { id: "root", type: "box", visible: "{props.body}", children: [{ id: "actions", type: "box", children: "{props.actions}" }] } } });
check(has(r, `{props.body} is a slot; use it as a box's children`), "a slot prop can't be used as an ordinary value", r.out);
r = project({ card: { props: { body: { type: "slot" }, actions: { type: "slot" } }, root: { id: "root", type: "box", children: [{ id: "body", type: "box", children: "{props.body}" }] } } });
check(r.ok && r.warnings.some((w) => w.message === `prop "actions" is never used`), "an unplaced slot is a warning", r.out);

// values
r = project({ files: screen([card("c", { body: "Hello" })]) });
check(has(r, `slot "body" needs an array of nodes or a slot prop reference`), "a slot value must be nodes", r.out);
r = project({ files: screen([{ id: "b", type: "instance", component: "button", props: { label: [text("x")] } }]) });
check(has(r, `prop "label" is a string prop, not a slot; it can't take nodes`), "only slot props take nodes", r.out);
r = project({ files: page("{props.content}", { props: { content: { type: "string", default: "x" } } }) });
check(has(r, `{props.content} is a string prop; passing a slot on needs a slot prop`), "only a slot prop can be passed on to a slot", r.out);
r = project({ files: { "components/p.json": { formatVersion: "0.2", kind: "component", name: "p", props: { content: { type: "slot" } }, root: { id: "root", type: "box", children: [{ id: "b", type: "instance", component: "button", props: { label: "{props.content}" } }, { id: "x", type: "box", children: "{props.content}" }] } } } });
check(has(r, `prop "label" is a string prop; it can't take slot {props.content}`), "a slot can't be passed to a non-slot prop", r.out);
r = project({ card: { props: { body: { type: "slot", default: "Content" }, actions: { type: "slot" } } } });
check(!r.ok && r.out.includes("/props/body/default"), "a slot default must be nodes (schema)", r.out);

// ownership: ids, names and props resolve in the file that wrote the content
r = project({ files: screen([text("hello"), card("c", { body: [text("hello")] })]) });
check(has(r, `duplicate node id "hello"`), "slot content shares its file's ids", r.out);
r = project({ files: screen([card("a", { body: [text("x")] }), card("b", { body: [text("x")] })]) });
check(has(r, `duplicate node id "x"`), "slot content in two instances shares the file's ids", r.out);
r = project({ files: screen([card("c", { body: [text("body")] })]) });
check(r.ok, "slot content ids don't clash with ids inside the component", r.out);
r = project({ card: { props: { body: { type: "slot", default: [text("actions")] }, actions: { type: "slot" } } } });
check(has(r, `duplicate node id "actions"`), "a slot default shares the component's ids", r.out);
r = project({ files: screen([card("c", { body: [{ id: "x", type: "instance", component: "nope" }] })]) });
check(has(r, `component "nope" not found`), "component names in slot content are checked", r.out);
r = project({ files: screen([card("c", { body: [text("x", "{props.name}")] })]) });
check(has(r, `screens have no props ({props.name})`), "prop references in a screen's slot content are errors", r.out);
r = project({ files: screen([card("c", { body: [{ id: "i", type: "image", src: "assets/missing.png" }] })]) });
check(has(r, `asset "assets/missing.png" not found`), "assets in slot content are checked", r.out);

// allowed
r = project({ files: screen([card("c", { actions: [text("t")] })]) });
check(has(r, `slot "actions" of "card" only allows instances of button`), "allowed limits top-level nodes", r.out);
r = project({ files: screen([card("c", { actions: [{ id: "row", type: "box", children: [button("ok")] }] })]) });
check(has(r, `only allows instances of button`), "a box isn't an allowed instance, even if it holds one", r.out);
r = project({ card: { props: { body: { type: "slot" }, actions: { type: "slot", allowed: ["button"], default: [text("t")] } } } });
check(has(r, `prop "actions" default[0]: slot "actions" only allows instances of button`), "allowed applies to defaults", r.out);
r = project({ card: { props: { body: { type: "slot" }, actions: { type: "slot", allowed: ["missing"] } } } });
check(has(r, `prop "actions" allowed: component "missing" not found`), "allowed components must exist", r.out);

// variants
r = project({ card: { props: { body: { type: "slot", default: [text("placeholder")] }, actions: { type: "slot" }, dim: { type: "boolean", default: false } }, variants: { "dim=true": { placeholder: { opacity: 0.5 } } } } });
check(has(r, `"placeholder" is slot content; variants can only patch the component's own tree`), "variants can't patch a slot default", r.out);
r = project({ card: { props: { body: { type: "slot" }, actions: { type: "slot" }, dim: { type: "boolean", default: false } }, variants: { "dim=true": { body: { opacity: 0.5 } } } } });
check(r.ok, "variants can style the box that holds a slot", r.out);
r = project({ files: page("{props.content}", { props: { content: { type: "slot" }, alt: { type: "slot" }, swap: { type: "boolean", default: false } }, root: { id: "root", type: "box", children: [card("main", { body: "{props.content}" }), { id: "x", type: "box", children: "{props.alt}" }] }, variants: { "swap=true": { main: { props: { body: "{props.alt}" } } } } }) });
check(has(r, `variants can't set slot "body"`), "variants can't set a slot", r.out);

// cycles
r = project({ card: { props: { body: { type: "slot", default: [card("inner", {})] }, actions: { type: "slot" } } } });
check(has(r, "instance cycle: card -> card"), "a component can't contain itself through a slot default", r.out);
r = project({ files: { "components/loop.json": { formatVersion: "0.2", kind: "component", name: "loop", root: { id: "root", type: "box", children: [card("c", { body: [{ id: "me", type: "instance", component: "loop" }] })] } } } });
check(has(r, "instance cycle: loop -> loop"), "a component can't contain itself through slot content", r.out);
r = project({ files: screen([card("outer", { body: [card("inner", { body: [text("deep")] })] })]) });
check(r.ok, "a screen can nest a component inside its own slot", r.out);

// ---------- renderer ----------
// the text of each rendered node with this data-id, in order
const texts = (html, id) => [...html.matchAll(new RegExp(`data-id="${id}"[^>]*>([^<]*)<`, "g"))].map((m) => m[1]);
// the HTML of the screen section only (the component sheet follows it)
const screenHtml = (html) => html.slice(html.indexOf("Screen · s"), html.indexOf("Component · "));

project({ files: screen([card("c", { body: [text("hello", "Hello")], actions: [button("ok", "Save")] })]) });
let html = render(tmp);
let sc = screenHtml(html);
check(/data-id="body"[^>]*>\s*<div data-id="hello"[^>]*>Hello</.test(sc), "slot content is drawn inside the box that places the slot", sc);
check(texts(sc, "root").includes("Save") && !sc.includes("placeholder"), "an instance's slot content replaces the default", sc);
check(/Component · card[\s\S]*data-id="placeholder"[^>]*>Content</.test(html), "the component sheet shows slot defaults", html);

project({ files: screen([card("c", {})]) });
sc = screenHtml(render(tmp));
check(texts(sc, "placeholder")[0] === "Content", "an unset slot draws its default", sc);
project({ files: screen([card("c", { body: [] })]) });
sc = screenHtml(render(tmp));
check(!sc.includes("placeholder") && /data-id="body"[^>]*>\s*<\/div>/.test(sc), "an empty slot draws nothing", sc);

// {props.x} in slot content refers to the props of the file that wrote it, not the slotted component's
const titled = { props: { title: { type: "string", default: "Card title" }, body: { type: "slot" }, actions: { type: "slot" } },
  root: { id: "root", type: "box", children: [{ id: "title", type: "text", text: "{props.title}" }, { id: "body", type: "box", children: "{props.body}" }, { id: "actions", type: "box", children: "{props.actions}" }] } };
project({ card: titled, files: {
  "components/page.json": { formatVersion: "0.2", kind: "component", name: "page", props: { title: { type: "string", default: "Page title" }, content: { type: "slot" } },
    root: { id: "root", type: "box", children: [card("main", { title: "Inner", body: [{ id: "heading", type: "text", text: "{props.title}" }, { id: "wrap", type: "box", children: "{props.content}" }] })] } },
  ...screen([{ id: "p", type: "instance", component: "page", props: { title: "Outer", content: [text("deep", "From the screen")] } }]),
} });
sc = screenHtml(render(tmp));
check(texts(sc, "heading")[0] === "Outer" && texts(sc, "title")[0] === "Inner", "slot content uses the props of the file that wrote it", sc);
check(texts(sc, "deep")[0] === "From the screen", "a slot passed on inside slot content draws the outer instance's content", sc);

project({ files: { ...page("{props.content}"), ...screen([{ id: "p", type: "instance", component: "page", props: { content: [text("passed", "Passed on")] } }]) } });
sc = screenHtml(render(tmp));
check(texts(sc, "passed")[0] === "Passed on", "a slot passed on to an inner instance draws the outer content", sc);

// across a library: names in slot content resolve against the project of the file that wrote it
rmSync(join(tmp, "components"), { recursive: true, force: true });
rmSync(join(tmp, "screens"), { recursive: true, force: true });
const lib = join(tmp, "lib");
const writeLib = (path, data) => { const p = join(lib, path); mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, JSON.stringify(data, null, 2)); };
writeLib("components/button.json", { kind: "component", name: "button", root: { id: "root", type: "text", text: "Library button" } });
writeLib("components/card.json", { formatVersion: "0.2", kind: "component", name: "card", props: { body: { type: "slot", default: [{ id: "def", type: "instance", component: "button" }] } },
  root: { id: "root", type: "box", children: [{ id: "body", type: "box", children: "{props.body}" }] } });
const app = join(tmp, "app");
const writeApp = (path, data) => { const p = join(app, path); mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, JSON.stringify(data, null, 2)); };
writeApp("framesrc.config.json", { libraries: { ds: "../lib" } });
writeApp("components/button.json", { kind: "component", name: "button", root: { id: "root", type: "text", text: "App button" } });
writeApp("screens/s.json", { formatVersion: "0.2", kind: "screen", name: "s", root: { id: "root", type: "box", children: [
  { id: "a", type: "instance", component: "ds:card" },
  { id: "b", type: "instance", component: "ds:card", props: { body: [{ id: "mine", type: "instance", component: "button" }] } },
] } });
r = validate(app);
check(r.ok, "a screen that fills a library component's slot validates", formatReport(r));
sc = screenHtml(render(app));
check(JSON.stringify(texts(sc, "root").filter((t) => t.endsWith("button"))) === JSON.stringify(["Library button", "App button"]),
  "a library default uses the library's button, and the app's slot content the app's", sc);

rmSync(tmp, { recursive: true });
console.log(fail ? `${fail} failed` : "all passed");
process.exit(fail ? 1 : 0);
