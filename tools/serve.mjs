#!/usr/bin/env node
// Local file server for the Figma plugin.
// Usage: node tools/serve.mjs <project-dir> [--port 4400]
//   GET  /project  -> { root, tokens, designs, assets(base64), libraries, deps }
//                     libraries: alias -> key from framesrc.config.json; deps: key -> that library's
//                     { tokens, designs, assets, libraries } (read-only: the server never writes them)
//   POST /files    <- { json: {path: data}, base64: {path: b64} }; writes, then runs the validator

import { createServer } from "node:http";
import { readFileSync, writeFileSync, readdirSync, statSync, existsSync, mkdirSync } from "node:fs";
import { join, relative, resolve, dirname, sep } from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { formatJson } from "./format-json.mjs";
import { loadProjects } from "./project.mjs";

const args = process.argv.slice(2);
const root = resolve(args.find((a) => !a.startsWith("--")) ?? ".");
const port = Number(args[args.indexOf("--port") + 1]) || 4400;
const here = dirname(fileURLToPath(import.meta.url));
const WRITABLE = ["tokens/", "components/", "screens/", "assets/"];

const walk = (dir, test) =>
  !existsSync(dir) ? [] : readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? walk(p, test) : test(p) ? [p] : [];
  });
const rel = (p) => relative(root, p).split(sep).join("/");

// one project's files, with paths relative to that project
function files(dir) {
  const read = (p) => JSON.parse(readFileSync(p, "utf8"));
  const r = (p) => relative(dir, p).split(sep).join("/");
  const tokens = Object.fromEntries(walk(join(dir, "tokens"), (p) => p.endsWith(".tokens.json")).map((p) => [r(p), read(p)]));
  const designs = Object.fromEntries(
    ["components", "screens"].flatMap((d) => walk(join(dir, d), (p) => p.endsWith(".json")).map((p) => [r(p), read(p)])),
  );
  const assets = Object.fromEntries(walk(join(dir, "assets"), () => true).map((p) => [r(p), readFileSync(p).toString("base64")]));
  return { tokens, designs, assets };
}
const aliases = (p) => Object.fromEntries(Object.entries(p.libraries).map(([a, lib]) => [a, lib.key]));

function project() {
  const { projects, problems } = loadProjects(root);
  if (problems.length) throw new Error(problems.map((p) => p.msg).join("; "));
  const [own, ...libs] = projects;
  const deps = Object.fromEntries(libs.map((p) => [p.key, { ...files(p.dir), libraries: aliases(p) }]));
  return { root, ...files(root), libraries: aliases(own), deps };
}

function safePath(p) {
  const abs = resolve(root, p);
  if (!abs.startsWith(root + sep) || !WRITABLE.some((w) => rel(abs).startsWith(w))) throw new Error(`refusing to write ${p}`);
  return abs;
}

function writeFiles({ json = {}, base64 = {} }) {
  const written = [];
  // check every path before writing anything
  const targets = [...Object.keys(json), ...Object.keys(base64)].map((p) => [p, safePath(p)]);
  for (const [p, abs] of targets) {
    mkdirSync(dirname(abs), { recursive: true });
    if (p in json) writeFileSync(abs, formatJson(json[p]));
    else writeFileSync(abs, Buffer.from(base64[p], "base64"));
    written.push(p);
  }
  let validation = "", validationOk = true;
  try { validation = execFileSync(process.execPath, [join(here, "validate.mjs"), root], { encoding: "utf8" }); }
  catch (e) { validation = (e.stdout ?? "") + (e.stderr ?? ""); validationOk = false; }
  return { written, validation: validation.trim(), validationOk };
}

const cors = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET, POST, OPTIONS",
  "access-control-allow-headers": "content-type",
  "access-control-allow-private-network": "true",
};
const send = (res, status, body) => {
  res.writeHead(status, { ...cors, "content-type": "application/json" });
  res.end(JSON.stringify(body));
};

// fail loudly when pointed at the wrong folder instead of serving an empty project
const found = project();
const libs = Object.keys(found.libraries);
const counts = `${Object.keys(found.tokens).length} token files, ${Object.keys(found.designs).length} designs, ${Object.keys(found.assets).length} assets${libs.length ? `, libraries: ${libs.join(", ")}` : ""}`;
if (!Object.keys(found.tokens).length && !Object.keys(found.designs).length) {
  console.error(`No design files found in ${root}\nExpected tokens/, components/ or screens/ there. Pass the project folder, e.g.:\n  node tools/serve.mjs example`);
  process.exit(1);
}

createServer((req, res) => {
  if (req.method === "OPTIONS") { res.writeHead(204, cors); return res.end(); }
  try {
    if (req.method === "GET" && req.url === "/project") return send(res, 200, project());
    if (req.method === "POST" && req.url === "/files") {
      let body = "";
      req.on("data", (c) => (body += c));
      req.on("end", () => {
        try {
          const result = writeFiles(JSON.parse(body));
          console.log(`wrote ${result.written.length} files${result.validationOk ? "" : " (validator reported errors)"}`);
          for (const f of result.written) console.log(`  ${f}`);
          send(res, 200, result);
        } catch (e) { send(res, 400, { error: e.message }); }
      });
      return;
    }
    send(res, 404, { error: "not found" });
  } catch (e) { send(res, 500, { error: e.message }); }
}).listen(port, "127.0.0.1", () => console.log(`serving ${root} (${counts}) on http://localhost:${port}`));
