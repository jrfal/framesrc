// Components whose root is a vector (icons): pull builds the vector into the component, not next to it, and the
// SVG's shapes scale with the node. Drives the built plugin (dist/code.js) through the messages the UI sends.
import { readFileSync } from "node:fs";
import { installFigma } from "./mock-figma.mjs";

const figma = installFigma();
let resolveNext;
figma.showUI = () => {};
figma.ui = { postMessage: (m) => { if (m.type !== "selection" && m.type !== "synced") resolveNext?.(m); } };
globalThis.__html__ = "";
new Function(readFileSync("dist/code.js", "utf8"))();
const send = (m) => new Promise((r) => { resolveNext = r; figma.ui.onmessage(m); });
let fail = 0;
const check = (ok, msg) => { console.log(`${ok ? "PASS" : "FAIL"}  ${msg}`); if (!ok) fail++; };
const data = (n, k) => { const v = n.getSharedPluginData("framesrc", k); return v ? JSON.parse(v) : undefined; };

const color = (hex) => ({ $value: { colorSpace: "srgb", components: [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255), hex } });
const bundle = {
  root: "/p",
  tokens: { "tokens/base.tokens.json": { icon: { $type: "color", default: color("#333333"), inverse: color("#ffffff") } } },
  designs: {
    "components/icons/plus.json": {
      formatVersion: "0.1", kind: "component", name: "icons/plus",
      props: { tone: { type: "enum", values: ["default", "inverse"], default: "default" } },
      root: { id: "root", type: "vector", path: "M12 5v14M5 12h14", width: 20, height: 20, stroke: "{icon.default}", strokeWidth: 2 },
      variants: { "tone=inverse": { root: { stroke: "{icon.inverse}" } } },
    },
    "components/icons/minus.json": {
      formatVersion: "0.1", kind: "component", name: "icons/minus",
      props: { tone: { type: "enum", values: ["default", "inverse"], default: "default" } },
      root: { id: "root", type: "vector", path: "M5 12h14", width: 20, height: 20, stroke: "{icon.default}", strokeWidth: 2 },
      variants: { "tone=inverse": { root: { stroke: "{icon.inverse}" } } },
    },
    // a button whose icon can be swapped; on primary the icon is inverse (white)
    "components/button.json": {
      formatVersion: "0.1", kind: "component", name: "button",
      props: {
        variant: { type: "enum", values: ["primary", "secondary"], default: "primary" },
        icon: { type: "component", default: "icons/plus" },
      },
      root: { id: "root", type: "box", layout: { direction: "row" }, children: [{ id: "icon", type: "instance", component: "{props.icon}", props: { tone: "inverse" }, width: 18, height: 18 }] },
      variants: { "variant=secondary": { icon: { props: { tone: "default" } } } },
    },
    "screens/home.json": {
      formatVersion: "0.1", kind: "screen", name: "home",
      root: { id: "root", type: "box", width: 400, layout: { direction: "row" }, children: [
        { id: "save", type: "instance", component: "button", props: { icon: "icons/minus" } },
        { id: "cancel", type: "instance", component: "button", props: { icon: "icons/minus", variant: "secondary" } },
      ] },
    },
    "components/chip.json": {
      formatVersion: "0.1", kind: "component", name: "chip",
      root: { id: "root", type: "box", layout: { direction: "row" }, children: [{ id: "icon", type: "instance", component: "icons/plus", width: 16, height: 16 }] },
    },
  },
  assets: {},
};
let r = await send({ type: "pull", bundle });
const page = figma.root.children.find((p) => p.name === "Components");
const tops = page.children.map((n) => `${n.type}:${n.name}`);
check(r.type === "pulled" && page.children.every((n) => n.type === "COMPONENT" || n.type === "COMPONENT_SET"), `the Components page holds only components, no loose vectors (${tops})`);
const set = page.children.find((n) => n.name === "icons/plus");
const shapes = set.children.map((c) => c.children.filter((k) => k.type === "VECTOR").length);
check(shapes.length === 2 && shapes.every((n) => n === 1), `each icon variant holds its vector (${shapes})`);
const v = set.children[0].children[0];
check(set.children[0].width === 20 && Math.abs(v.width - 20) < 0.01 && v.constraints.horizontal === "SCALE", `the 24x24 path scales to the icon's 20x20 (${set.children[0].width}, vector ${v.width})`);
check(data(set.children[0], "vector")?.path === "M12 5v14M5 12h14", "the component carries the vector's data");
const inst = page.children.find((n) => n.name === "chip").findAll((n) => n.type === "INSTANCE")[0];
check(inst?.children.length === 1 && Math.abs(inst.children[0].width - 16) < 0.01, `an instance shows the icon, scaled to its size (${inst?.children.length} children, ${inst?.children[0]?.width})`);
// a swapped icon keeps the tone the button gives it
const screenFrame = figma.root.children.flatMap((p) => p.findAll((n) => data(n, "design") === "home"))[0];
const icons = ["save", "cancel"].map((id) => screenFrame.findAll((n) => data(n, "id") === id)[0]?.findAll((n) => n.type === "INSTANCE")[0]);
const shown = icons.map((i) => i && `${i.main.parent?.name}[${i.main.name}]`);
check(shown[0] === "icons/minus[tone=inverse]" && shown[1] === "icons/minus[tone=default]", `a swapped icon keeps the tone its button gives it (${shown})`);
// what an older pull left: a loose vector frame on the Components page
const leftover = figma.createNodeFromSvg('<svg width="24" height="24"><path d="M0 0" stroke="currentColor"/></svg>');
leftover.name = "root"; leftover.setSharedPluginData("framesrc", "vector", JSON.stringify({ src: null, path: "M0 0" })); page.appendChild(leftover);
r = await send({ type: "pull", bundle, force: true });
check(!page.children.includes(leftover) && page.children.length === 4 && r.log.some((l) => /removed 1 loose vector/.test(l.msg)), `pull removes loose vector frames an older pull left (${page.children.map((n) => n.name)})`);
r = await send({ type: "push", bundle });
check(r.type === "changes" && Object.keys(r.changes.json).length === 0, `push right after the pull changes nothing (${Object.keys(r.changes?.json ?? {})}: ${JSON.stringify(r.changes?.json)})`.slice(0, 400));

console.log(fail ? `\n${fail} failed` : "\nall passed");
process.exit(fail ? 1 : 0);
