// Validator tests for rich text runs (SPEC.md §4.3.1). Builds small projects in a temp folder.
// Usage: node test/text-runs.test.mjs
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { join, dirname } from "node:path";
import { tmpdir } from "node:os";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const repo = join(dirname(fileURLToPath(import.meta.url)), "..");
const tmp = mkdtempSync(join(tmpdir(), "framesrc-runs-"));
let fail = 0;
const check = (ok, msg, detail = "") => { console.log(`${ok ? "PASS" : "FAIL"}  ${msg}`); if (!ok) { fail++; if (detail) console.log(detail.replace(/^/gm, "      ")); } };

const write = (path, data) => { const p = join(tmp, path); mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, JSON.stringify(data, null, 2)); };
write("tokens/t.tokens.json", {
  ink: { $type: "color", $value: "#111111" },
  gap: { $type: "dimension", $value: { value: 4, unit: "px" } },
  body: { $type: "typography", $value: { fontFamily: "Inter", fontSize: { value: 14, unit: "px" }, fontWeight: 400, lineHeight: 1.4 } },
});
const text = (t, extra = {}) => ({ id: "t", type: "text", style: "{body}", color: "{ink}", text: t, ...extra });
const screen = (node) => write("screens/s.json", { kind: "screen", name: "s", root: { id: "root", type: "box", children: [node] } });
const component = (node, extra = {}) => write("components/c.json", { kind: "component", name: "c", root: { id: "root", type: "box", children: [node] }, ...extra });
const validate = () => { const r = spawnSync("node", [join(repo, "bin/framesrc.mjs"), "validate", tmp], { encoding: "utf8" }); return { ok: r.status === 0, out: r.stdout + r.stderr }; };

screen(text(["Plain ", { text: "styled", style: "{body}", color: "#ff0000" }, " and ", { text: "colored", color: "{ink}" }, "\nnext line"]));
let r = validate();
check(r.ok, "runs with style and color validate", r.out);

screen(text(["Hi ", { text: "{ink}", color: "{ink}" }, "{props.name}"]));
r = validate();
check(!r.ok && r.out.includes(`text[1]: references aren't allowed in text runs ("{ink}")`) && r.out.includes(`text[2]: references aren't allowed`), "references in runs are errors, in strings and in run objects", r.out);

screen(text([]));
r = validate();
check(!r.ok && r.out.includes("/root/children/0/text"), "an empty run array is a schema error", r.out);

screen(text(["a", { text: "b" }]));
r = validate();
check(!r.ok && r.out.includes("/root/children/0/text"), "a run object without style or color is a schema error", r.out);

screen(text(["a", { text: "b", color: "{ink}", weight: 700 }]));
r = validate();
check(!r.ok && r.out.includes("/root/children/0/text"), "unknown properties in a run are schema errors", r.out);

screen(text(["a", { text: "b", style: "{ink}", color: "{gap}" }]));
r = validate();
check(!r.ok && r.out.includes(`{ink} is a color token, "style" expects typography`) && r.out.includes(`{gap} is a dimension token, "color" expects color`), "token types are checked in runs", r.out);

// variant patches can replace text with runs, and the same rules apply
rmSync(join(tmp, "screens"), { recursive: true });
component(text("Base"), {
  props: { loud: { type: "boolean", default: false } },
  variants: { "loud=true": { t: { text: ["Base ", { text: "LOUD", color: "{ink}" }] } } },
});
r = validate();
check(r.ok, "a variant patch can set text to runs", r.out);
component(text("Base"), {
  props: { loud: { type: "boolean", default: false }, name: { type: "string", default: "x" } },
  variants: { "loud=true": { t: { text: ["Hi ", "{props.name}"] } } },
});
r = validate();
check(!r.ok && r.out.includes(`variants["loud=true"].t.text[1]: references aren't allowed`), "references in a variant's runs are errors", r.out);

rmSync(tmp, { recursive: true, force: true });
console.log(fail ? `\n${fail} failed` : "\nall passed");
process.exit(fail ? 1 : 0);
