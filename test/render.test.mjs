// Renderer tests (lib/render.mjs) for rules not covered by the library and slot tests.
// Builds small projects in a temp folder.
// Usage: node test/render.test.mjs
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { join, dirname } from "node:path";
import { tmpdir } from "node:os";
import { render } from "../lib/render.mjs";
import { validate, formatReport } from "../lib/validate.mjs";

const tmp = mkdtempSync(join(tmpdir(), "framesrc-render-"));
let fail = 0;
const check = (ok, msg, detail = "") => { console.log(`${ok ? "PASS" : "FAIL"}  ${msg}`); if (!ok) { fail++; if (detail) console.log(String(detail).replace(/^/gm, "      ")); } };
const write = (path, data) => { const p = join(tmp, path); mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, JSON.stringify(data, null, 2)); };
// the screen section only (the component sheet follows it)
const screenHtml = (html) => html.slice(html.indexOf("Screen · "), html.indexOf("Component · "));
const styleOf = (html, id) => html.match(new RegExp(`data-id="${id}"[^>]*style="([^"]*)"`))?.[1];

// An instance's own visible, size and position (SPEC.md §9) are written in the file that contains the
// instance, so a {props.x} in them refers to that file's component, not to the instance's component.
write("tokens/t.tokens.json", { space: { $type: "dimension", s: { $value: { value: 4, unit: "px" } } } });
write("components/button.json", { kind: "component", name: "button", props: { label: { type: "string", default: "Button" } },
  root: { id: "button-root", type: "text", text: "{props.label}" } });
write("components/card.json", { kind: "component", name: "card",
  props: { showAction: { type: "boolean", default: false }, actionWidth: { type: "number", default: 120 }, inset: { type: "number", default: 4 } },
  root: { id: "root", type: "box", layout: { direction: "column" }, children: [
    { id: "action", type: "instance", component: "button", props: { label: "Go" }, visible: "{props.showAction}", width: "{props.actionWidth}" },
    { id: "badge", type: "instance", component: "button", props: { label: "New" }, position: { type: "absolute", top: "{props.inset}", right: "{space.s}" } },
  ] } });
write("screens/s.json", { kind: "screen", name: "s", root: { id: "screen-root", type: "box", layout: { direction: "column" }, children: [
  { id: "on", type: "instance", component: "card", props: { showAction: true, actionWidth: 200, inset: 9 } },
  { id: "off", type: "instance", component: "card" },
] } });
let r = validate(tmp);
check(r.ok, "the test project validates", formatReport(r));
const html = render(tmp);
const sc = screenHtml(html);
check((sc.match(/>Go</g) ?? []).length === 1, "an instance's visible bound to the outer component's prop shows it when true, and hides it when false", sc);
check(/Component · card[\s\S]*showAction=true[\s\S]*/.test(html) && (html.slice(html.indexOf("Component · card")).match(/>Go</g) ?? []).length === 1,
  "the component sheet shows the bound instance only in the showAction=true specimen", html.slice(html.indexOf("Component · card")));
check(/width: 200px/.test(styleOf(sc, "button-root") ?? ""), "an instance's width bound to the outer component's prop uses its value", sc);
check(sc.includes("top: 9px") && sc.includes("right: 4px"), "prop and token references in an instance's position resolve against the outer component", sc);

rmSync(tmp, { recursive: true });
console.log(fail ? `${fail} failed` : "all passed");
process.exit(fail ? 1 : 0);
