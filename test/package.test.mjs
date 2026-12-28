// Tests for the npm package: the library API (lib/index.mjs) and the framesrc command (bin/framesrc.mjs).
// Usage: node test/package.test.mjs
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, rmSync, cpSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { tmpdir } from "node:os";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import * as framesrc from "../lib/index.mjs";

const repo = join(dirname(fileURLToPath(import.meta.url)), "..");
const tmp = mkdtempSync(join(tmpdir(), "framesrc-pkg-"));
let fail = 0;
const check = (ok, msg, detail = "") => { console.log(`${ok ? "PASS" : "FAIL"}  ${msg}`); if (!ok) { fail++; if (detail) console.log(String(detail).replace(/^/gm, "      ")); } };
const cli = (...args) => {
  const r = spawnSync(process.execPath, [join(repo, "bin/framesrc.mjs"), ...args], { encoding: "utf8", cwd: tmp });
  return { code: r.status, out: r.stdout + r.stderr };
};

cpSync(join(repo, "example"), join(tmp, "example"), { recursive: true, filter: (p) => !/render\.(html|png)$/.test(p) });
cpSync(join(repo, "example-app"), join(tmp, "example-app"), { recursive: true, filter: (p) => !/render\.html$/.test(p) });
const ex = join(tmp, "example"), app = join(tmp, "example-app");
// the warning and --strict tests bring their own raw colors rather than rely on what example/ happens to contain
writeFileSync(join(ex, "screens/raw-colors.json"), framesrc.formatJson({
  formatVersion: "0.1", kind: "screen", name: "raw-colors",
  root: { id: "raw-colors", type: "box", fill: "#ff0404", children: [{ id: "label", type: "text", text: "Raw", color: "#000000" }] },
}));
const exampleDesigns = ["components", "screens"].flatMap((d) => readdirSync(join(ex, d), { recursive: true })).filter((f) => String(f).endsWith(".json")).length;

// ---------- library ----------
let v = framesrc.validate(app);
check(v.ok && v.errors.length === 0, "validate() returns ok for example-app", JSON.stringify(v.errors));
check(v.counts.designs === 2 && v.counts.libraryDesigns === exampleDesigns && v.counts.libraries === 1, "validate() counts designs and libraries", JSON.stringify(v.counts));
v = framesrc.validate(ex);
const raw = v.warnings.filter((w) => /raw color/.test(w.message));
check(raw.length === 2 && raw.every((w) => w.file === "screens/raw-colors.json") && v.warnings.every((w) => typeof w.file === "string" && typeof w.message === "string"), "validate() returns warnings as { file, message }", JSON.stringify(v.warnings));
v = framesrc.validate(ex, { strict: true });
check(!v.ok && v.errors.length === 2 && v.errors.every((e) => e.file === "screens/raw-colors.json"), "validate(..., { strict: true }) turns raw colors into errors", JSON.stringify(v.errors));
check(framesrc.formatReport(framesrc.validate(app)).endsWith(`2 design files (+${exampleDesigns} from 1 library), 30 tokens: 0 errors, 0 warnings`), "formatReport() prints the summary line");

const html = framesrc.render(app);
check(html.startsWith("<!doctype html>") && html.includes("Screen · home"), "render() returns the page as a string");
check(html.includes(`src="../example/assets/images/avatar-placeholder.png"`), "render() makes asset paths relative to the project by default");
check(framesrc.render(app, { outDir: tmp }).includes(`src="example/assets/images/avatar-placeholder.png"`), "render() makes asset paths relative to outDir");
check(!existsSync(join(app, "render.html")), "render() doesn't write a file");

check(framesrc.designSchema.$id === "https://framesrc.dev/schema/0.2/design.schema.json" && framesrc.configSchema.$id.endsWith("/config.schema.json"), "the schemas are exported");
check(typeof framesrc.formatJson === "function" && typeof framesrc.loadProjects === "function" && typeof framesrc.resolveName === "function", "formatJson, loadProjects and resolveName are exported");
const exports = JSON.parse(readFileSync(join(repo, "package.json"), "utf8")).exports;
check(exports["./schema/*"] === "./schema/*", "package.json exports the schema files");

// formatFiles
const button = join(ex, "components/forms/button.json");
const canonical = readFileSync(button, "utf8");
writeFileSync(button, JSON.stringify(JSON.parse(canonical)));
let f = framesrc.formatFiles([ex], { check: true });
check(f.changed.length === 1 && f.changed[0] === button && readFileSync(button, "utf8") !== canonical, "formatFiles(..., { check: true }) reports a file without writing it", JSON.stringify(f));
f = framesrc.formatFiles([ex]);
check(f.changed.length === 1 && readFileSync(button, "utf8") === canonical, "formatFiles() rewrites the file in canonical form");
check(framesrc.formatFiles([ex]).changed.length === 0, "formatFiles() leaves canonical files alone");
writeFileSync(join(ex, "screens/broken.json"), "{ nope");
f = framesrc.formatFiles([ex, join(tmp, "missing")]);
check(f.errors.some((e) => e.file.endsWith("broken.json") && /invalid JSON/.test(e.message)) && f.errors.some((e) => e.message === "not found"), "formatFiles() reports invalid JSON and missing paths", JSON.stringify(f.errors));
rmSync(join(ex, "screens/broken.json"));

// ---------- command ----------
let r = cli("validate", "example-app");
check(r.code === 0 && r.out.includes("0 errors"), "framesrc validate exits 0 on a valid project", r.out);
r = cli("validate", "example", "--strict");
check(r.code === 1 && r.out.includes("error screens/raw-colors.json"), "framesrc validate --strict exits 1 on errors", r.out);
r = cli("validate", "nowhere");
check(r.code === 2 && r.out.includes("project folder not found: nowhere"), "framesrc validate rejects a missing folder", r.out);
r = cli("render", "example-app");
check(r.code === 0 && existsSync(join(app, "render.html")), "framesrc render writes <dir>/render.html", r.out);
r = cli("render", "example-app", "-o", "out.html");
check(r.code === 0 && readFileSync(join(tmp, "out.html"), "utf8").includes(`src="example/assets/`), "framesrc render -o puts asset paths relative to the output", r.out);
writeFileSync(button, JSON.stringify(JSON.parse(canonical)));
r = cli("format", "example", "--check");
check(r.code === 1 && r.out.includes("not canonical  example/components/forms/button.json") && readFileSync(button, "utf8") !== canonical, "framesrc format --check exits 1 and writes nothing", r.out);
r = cli("format", "example/components/forms/button.json");
check(r.code === 0 && readFileSync(button, "utf8") === canonical, "framesrc format rewrites a file given by path", r.out);
r = cli("format", "example", "example-app", "--check");
check(r.code === 0 && r.out.includes("all files canonical"), "framesrc format --check exits 0 when every file is canonical", r.out);
r = cli("--version");
check(r.code === 0 && r.out.trim() === JSON.parse(readFileSync(join(repo, "package.json"), "utf8")).version, "framesrc --version prints the package version", r.out);
r = cli();
check(r.code === 0 && r.out.includes("framesrc validate"), "framesrc with no command prints help", r.out);
r = cli("bogus");
check(r.code === 2 && r.out.includes(`unknown command "bogus"`), "an unknown command exits 2", r.out);
r = cli("validate", "--nope");
check(r.code === 2 && r.out.includes("--nope"), "an unknown option exits 2", r.out);
r = cli("serve", "example", "--port", "abc");
check(r.code === 2 && r.out.includes("invalid port"), "framesrc serve rejects a bad port", r.out);

// ---------- server ----------
const logs = [];
const server = framesrc.serve(app, { port: 0, log: (l) => logs.push(l) });
await new Promise((ok) => server.once("listening", ok));
const base = `http://127.0.0.1:${server.address().port}`;
try {
  const bundle = await (await fetch(`${base}/project`)).json();
  check(Object.keys(bundle.designs).includes("screens/home.json") && bundle.libraries.ds === "ds:" && bundle.deps["ds:"]?.designs["components/forms/button.json"], "GET /project sends the project and its libraries", JSON.stringify(Object.keys(bundle)));
  const home = bundle.designs["screens/home.json"];
  let res = await (await fetch(`${base}/files`, { method: "POST", body: JSON.stringify({ json: { "screens/home.json": { ...home, description: "edited" } } }) })).json();
  check(res.written?.[0] === "screens/home.json" && res.validationOk && res.validation.includes("0 errors"), "POST /files writes and validates", JSON.stringify(res));
  check(readFileSync(join(app, "screens/home.json"), "utf8").includes(`"description": "edited"`), "the written file has the change");
  res = await (await fetch(`${base}/files`, { method: "POST", body: JSON.stringify({ json: { "screens/home.json": { ...home, root: { ...home.root, children: [{ id: "x", type: "instance", component: "ghost" }] } } } }) })).json();
  check(res.validationOk === false && res.validation.includes(`component "ghost" not found`), "POST /files reports validator errors", JSON.stringify(res));
  const status = (await fetch(`${base}/files`, { method: "POST", body: JSON.stringify({ json: { "../evil.json": {} } }) })).status;
  check(status === 400 && !existsSync(join(tmp, "evil.json")), "POST /files refuses paths outside the writable folders");
  check(logs.some((l) => l.startsWith("serving ")), "serve() logs through the log option", logs.join("\n"));
} finally {
  server.close();
}

// an empty folder is served with a warning, and the first push creates its files
const empty = join(tmp, "empty");
mkdirSync(empty);
const emptyLogs = [];
const server2 = framesrc.serve(empty, { port: 0, log: (l) => emptyLogs.push(l) });
await new Promise((ok) => server2.once("listening", ok));
try {
  const base2 = `http://127.0.0.1:${server2.address().port}`;
  check(emptyLogs.some((l) => l.startsWith("warning: no design files here yet")), "serve() warns about an empty folder", emptyLogs.join("\n"));
  const bundle = await (await fetch(`${base2}/project`)).json();
  check(!Object.keys(bundle.tokens).length && !Object.keys(bundle.designs).length, "GET /project sends an empty project", JSON.stringify(bundle));
  const screen = { formatVersion: "0.1", kind: "screen", name: "first", root: { id: "first", type: "box" } };
  const res = await (await fetch(`${base2}/files`, { method: "POST", body: JSON.stringify({ json: { "screens/first.json": screen } }) })).json();
  check(res.validationOk && existsSync(join(empty, "screens/first.json")), "the first push into an empty folder creates its folders and files", JSON.stringify(res));
} finally {
  server2.close();
}

rmSync(tmp, { recursive: true, force: true });
console.log(fail ? `\n${fail} failed` : "\nall passed");
process.exit(fail ? 1 : 0);
