// Sizing tests on small inline projects: real plugin code against the mock Figma API.
// The mock doesn't compute auto layout, so these check the sizing properties the importer sets.
import { installFigma } from "./mock-figma.mjs";

const { importProject, exportProject, Log } = await import("./dist/entry.mjs");
let failures = 0;
const check = (ok, msg) => { console.log(`${ok ? "PASS" : "FAIL"}  ${msg}`); if (!ok) failures++; };
const byId = (figma, id) => figma.root.findAll((n) => n.getSharedPluginData("framesrc", "id") === JSON.stringify(id));
const onScreen = (figma, id) => byId(figma, id).find((n) => n.type === "INSTANCE");
const sizing = (n) => n && `${n.layoutSizingHorizontal} ${n.width}`;
const bundle = (designs) => ({ root: "x", tokens: {}, designs, assets: {}, libraries: {}, deps: {} });

// An instance without its own width uses its component root's (SPEC.md §6.3). When the root's width is
// bound to one of the component's props, it resolves with the instance's value, or the prop's default:
// never with the props of the design that contains the instance.
{
  const designs = {
    "components/sized.json": { kind: "component", name: "sized", props: { w: { type: "number", default: 150 } },
      root: { id: "root", type: "box", width: "{props.w}", layout: { direction: "row" } } },
    "components/wrapper.json": { kind: "component", name: "wrapper", props: { inner: { type: "number", default: 90 } },
      root: { id: "root", type: "box", layout: { direction: "column" }, children: [{ id: "fwd", type: "instance", component: "sized", props: { w: "{props.inner}" } }] } },
    "screens/s.json": { kind: "screen", name: "s", root: { id: "screen-root", type: "box", width: 400, layout: { direction: "column" }, children: [
      { id: "unset", type: "instance", component: "sized" },
      { id: "set", type: "instance", component: "sized", props: { w: 260 } },
      { id: "own", type: "instance", component: "sized", width: 300 },
    ] } },
  };
  const figma = installFigma();
  const log = new Log();
  const b = bundle(designs);
  await importProject(b, log);
  check(!log.lines.some((l) => l.level === "error"), "pull completes without errors");
  const [unset, set, own] = ["unset", "set", "own"].map((id) => onScreen(figma, id));
  check(unset.layoutSizingHorizontal === "FIXED" && unset.width === 150, `an instance takes a prop-bound root width from the prop's default (${sizing(unset)})`);
  check(set.layoutSizingHorizontal === "FIXED" && set.width === 260, `an instance takes a prop-bound root width from its own prop value (${sizing(set)})`);
  check(own.layoutSizingHorizontal === "FIXED" && own.width === 300, `an instance's own width wins over the root's (${sizing(own)})`);
  const fwd = onScreen(figma, "fwd");
  check(fwd.layoutSizingHorizontal === "FIXED" && fwd.width === 90, `a prop value passed through from the outer component is used (${sizing(fwd)})`);
  const c = await exportProject(b, new Log());
  const changed = [...Object.keys(c.json), ...Object.keys(c.base64)];
  check(changed.length === 0, `push right after pull changes nothing (got: ${changed.join(", ") || "none"})`);
}

// The root an instance takes its size from is the one after its variants: a button that fills by default
// and hugs at size=small hugs when an instance sets size=small (seen: a Copy button stretched across a row).
{
  const designs = {
    "components/button.json": { kind: "component", name: "button", props: { size: { type: "enum", values: ["default", "small"], default: "default" } },
      root: { id: "root", type: "box", width: "fill", layout: { direction: "row" } },
      variants: { "size=small": { root: { width: "hug" } } } },
    "screens/s.json": { kind: "screen", name: "s", root: { id: "screen-root", type: "box", width: 400, layout: { direction: "row" }, children: [
      { id: "big", type: "instance", component: "button" },
      { id: "small", type: "instance", component: "button", props: { size: "small" } },
    ] } },
  };
  const figma = installFigma();
  const log = new Log();
  const b = bundle(designs);
  await importProject(b, log);
  const [big, small] = ["big", "small"].map((id) => onScreen(figma, id));
  check(big.layoutSizingHorizontal === "FILL", `an instance of the default variant fills like its root (${sizing(big)})`);
  check(small.layoutSizingHorizontal === "HUG", `an instance whose variant hugs hugs too (${sizing(small)})`);
  const c = await exportProject(b, new Log());
  const changed = [...Object.keys(c.json), ...Object.keys(c.base64)];
  check(changed.length === 0, `push right after pull changes nothing (got: ${changed.join(", ") || "none"})`);
}

if (failures) { console.log(`${failures} failed`); process.exit(1); }
