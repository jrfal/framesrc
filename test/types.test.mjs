// Checks types/ against the example projects and the library API, with the TypeScript compiler.
// Each example file must type-check as a DesignFile or ConfigFile, and some invalid files must not,
// so the check can't pass by accident.
// Usage: node test/types.test.mjs
import { mkdtempSync, writeFileSync, readFileSync, readdirSync, statSync, rmSync } from "node:fs";
import { join, dirname, relative } from "node:path";
import { tmpdir } from "node:os";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const repo = join(dirname(fileURLToPath(import.meta.url)), "..");
const tmp = mkdtempSync(join(tmpdir(), "framesrc-types-"));
let fail = 0;
const check = (ok, msg, detail = "") => { console.log(`${ok ? "PASS" : "FAIL"}  ${msg}`); if (!ok) { fail++; if (detail) console.log(String(detail).replace(/^/gm, "      ")); } };
const walk = (dir) => readdirSync(dir).flatMap((f) => { const p = join(dir, f); return statSync(p).isDirectory() ? walk(p) : p.endsWith(".json") ? [p] : []; });

const types = relative(tmp, join(repo, "types/index.js")).split("\\").join("/");
function tsc(name, body) {
  const file = join(tmp, `${name}.ts`);
  writeFileSync(file, `import type * as F from "${types}";\nimport { validate, render, formatFiles, serve } from "${types}";\n${body}\n`);
  const r = spawnSync(process.execPath, [join(repo, "node_modules/typescript/bin/tsc"), "--noEmit", "--strict", "--module", "nodenext", "--target", "es2022", "--types", "node", "--typeRoots", join(repo, "node_modules/@types"), file], { encoding: "utf8" });
  return { ok: r.status === 0, out: r.stdout + r.stderr };
}

// every example file
const files = ["example", "example-app"].flatMap((d) => walk(join(repo, d)).filter((f) => !f.endsWith(".tokens.json")));
const body = files.map((f, i) => {
  const type = f.endsWith("framesrc.config.json") ? "F.ConfigFile" : "F.DesignFile";
  return `// ${relative(repo, f)}\nexport const f${i}: ${type} = ${readFileSync(f, "utf8")};`;
}).join("\n");
let r = tsc("examples", body);
check(r.ok, `the ${files.length} example files type-check`, r.out);

// the API
r = tsc("api", `
const v: F.ValidationResult = validate("x", { strict: true });
const first: string | undefined = v.errors[0]?.message;
const html: string = render("x", { outDir: "out" });
const { changed }: { changed: string[] } = formatFiles(["x"], { check: true });
const port = serve("x", { port: 0, log: () => {} }).address();
`);
check(r.ok, "the library API type-checks", r.out);

// a component with slots, and a screen that fills them
r = tsc("slots", `
export const card: F.DesignFile = { formatVersion: "0.2", kind: "component", name: "layout/card",
  props: { body: { type: "slot", default: [{ id: "placeholder", type: "text", text: "Content" }] }, actions: { type: "slot", allowed: ["forms/button"] } },
  root: { id: "root", type: "box", children: [{ id: "body", type: "box", children: "{props.body}" }, { id: "actions", type: "box", children: "{props.actions}" }] } };
export const screen: F.DesignFile = { formatVersion: "0.2", kind: "screen", name: "home",
  root: { id: "root", type: "box", children: [{ id: "card", type: "instance", component: "layout/card",
    props: { body: [{ id: "hello", type: "text", text: "Hello" }], actions: [] } }] } };
`);
check(r.ok, "slot props, slot children and slot content type-check", r.out);

// invalid files must not
const bad = {
  "a box with text": `{ kind: "screen", name: "s", root: { id: "r", type: "box", text: "hi" } }`,
  "a text node without text": `{ kind: "screen", name: "s", root: { id: "r", type: "text" } }`,
  "a screen with props": `{ kind: "screen", name: "s", props: {}, root: { id: "r", type: "box" } }`,
  "an unknown size keyword": `{ kind: "screen", name: "s", root: { id: "r", type: "box", width: "auto" } }`,
  "a vector with both src and path": `{ kind: "screen", name: "s", root: { id: "r", type: "vector", src: "a.svg", path: "M0 0" } }`,
  "an enum prop without values": `{ kind: "component", name: "c", props: { v: { type: "enum", default: "a" } }, root: { id: "r", type: "box" } }`,
  "a run object with neither style nor color": `{ kind: "screen", name: "s", root: { id: "r", type: "text", text: [{ text: "x" }] } }`,
  "a literal color without #": `{ kind: "screen", name: "s", root: { id: "r", type: "box", fill: "red" } }`,
  "slot content set in a variant": `{ kind: "component", name: "c", root: { id: "r", type: "instance", component: "x" }, variants: { "a=b": { r: { props: { body: [] } } } } }`,
  "a slot default that isn't nodes": `{ kind: "component", name: "c", props: { body: { type: "slot", default: "x" } }, root: { id: "r", type: "box" } }`,
};
for (const [what, json] of Object.entries(bad)) {
  r = tsc("bad", `export const f: F.DesignFile = ${json};`);
  // a missing module or type library would also fail; only a type error counts
  check(!r.ok && !/TS2307|TS2688|TS5\d\d\d/.test(r.out), `${what} doesn't type-check`, r.out);
}

rmSync(tmp, { recursive: true, force: true });
console.log(fail ? `\n${fail} failed` : "\nall passed");
process.exit(fail ? 1 : 0);
