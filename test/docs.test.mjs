// Checks docs/: every complete design file in a guide validates, and every link between sections resolves.
// Usage: node test/docs.test.mjs
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, rmSync, cpSync } from "node:fs";
import { join, dirname } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { validate, formatReport } from "../lib/index.mjs";

const repo = join(dirname(fileURLToPath(import.meta.url)), "..");
let fail = 0;
const check = (ok, msg, detail = "") => { console.log(`${ok ? "PASS" : "FAIL"}  ${msg}`); if (!ok) { fail++; if (detail) console.log(String(detail).replace(/^/gm, "      ")); } };
const slug = (h) => h.toLowerCase().replace(/[^\w\- ]/g, "").replace(/ /g, "-");

for (const f of readdirSync(join(repo, "docs")).filter((f) => f.endsWith(".md"))) {
  const md = readFileSync(join(repo, "docs", f), "utf8");

  // links to sections of the same file
  const anchors = new Set([...md.matchAll(/^#+ (.+)$/gm)].map((m) => slug(m[1])));
  const broken = [...md.matchAll(/\]\(#([^)]+)\)/g)].map((m) => m[1]).filter((a) => !anchors.has(a));
  check(broken.length === 0, `${f}: section links resolve`, broken.join(", "));
  const files = [...md.matchAll(/\]\(([\w-]+\.md)(#[^)]*)?\)/g)].map((m) => m[1]).filter((x) => !readdirSync(join(repo, "docs")).includes(x));
  check(files.length === 0, `${f}: links to other docs exist`, files.join(", "));

  // complete design files (with "kind") must validate in a copy of the example project
  const designs = [...md.matchAll(/```json\n([\s\S]*?)```/g)].map((m) => m[1]).filter((b) => /"kind":/.test(b) && !/"\.\.\."/.test(b)).map((b) => JSON.parse(b));
  if (!designs.length) continue;
  const tmp = mkdtempSync(join(tmpdir(), "framesrc-docs-"));
  cpSync(join(repo, "example"), tmp, { recursive: true, filter: (p) => !/render\.(html|png)$/.test(p) });
  // the guide's examples use a token the example project doesn't define
  writeFileSync(join(tmp, "tokens/extra.tokens.json"), JSON.stringify({ color: { status: { warning: { $type: "color", $value: "#d97706" } } } }));
  for (const d of designs) {
    const p = join(tmp, d.kind === "screen" ? "screens" : "components", `${d.name}.json`);
    mkdirSync(dirname(p), { recursive: true });
    writeFileSync(p, JSON.stringify(d));
  }
  const r = validate(tmp);
  check(r.ok, `${f}: its ${designs.length} example design files validate`, formatReport(r));
  rmSync(tmp, { recursive: true, force: true });
}

console.log(fail ? `\n${fail} failed` : "\nall passed");
process.exit(fail ? 1 : 0);
