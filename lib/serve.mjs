// Local file server for the Figma plugin.
//   serve(dir, { port, log }) -> http.Server, listening on 127.0.0.1
//   GET  /project  -> { root, tokens, designs, assets(base64), libraries, deps }
//                     libraries: alias -> key from framesrc.config.json; deps: key -> that library's
//                     { tokens, designs, assets, libraries } (read-only: the server never writes them)
//   POST /files    <- { json: {path: data}, base64: {path: b64} }; writes, then runs the validator

import { createServer } from "node:http";
import { readFileSync, writeFileSync, readdirSync, statSync, existsSync, mkdirSync } from "node:fs";
import { join, relative, resolve, dirname, sep } from "node:path";
import { formatJson } from "./format-json.mjs";
import { loadProjects } from "./project.mjs";
import { validate, formatReport } from "./validate.mjs";

export const DEFAULT_PORT = 4400;
const WRITABLE = ["tokens/", "components/", "screens/", "assets/"];

const walk = (dir, test) =>
  !existsSync(dir) ? [] : readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? walk(p, test) : test(p) ? [p] : [];
  });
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

/**
 * The bundle GET /project sends: the project in `root`, with its token, design and asset files, plus
 * every library it uses, under `deps`. Throws on config problems.
 */
export function readProject(root) {
  root = resolve(root);
  const { projects, problems } = loadProjects(root);
  if (problems.length) throw new Error(problems.map((p) => p.msg).join("; "));
  const [own, ...libs] = projects;
  const deps = Object.fromEntries(libs.map((p) => [p.key, { ...files(p.dir), libraries: aliases(p) }]));
  return { root, ...files(root), libraries: aliases(own), deps };
}

function safePath(root, p) {
  const rel = (q) => relative(root, q).split(sep).join("/");
  const abs = resolve(root, p);
  if (!abs.startsWith(root + sep) || !WRITABLE.some((w) => rel(abs).startsWith(w))) throw new Error(`refusing to write ${p}`);
  return abs;
}

function writeFiles(root, { json = {}, base64 = {} }) {
  const written = [];
  // check every path before writing anything
  const targets = [...Object.keys(json), ...Object.keys(base64)].map((p) => [p, safePath(root, p)]);
  for (const [p, abs] of targets) {
    mkdirSync(dirname(abs), { recursive: true });
    if (p in json) writeFileSync(abs, formatJson(json[p]));
    else writeFileSync(abs, Buffer.from(base64[p], "base64"));
    written.push(p);
  }
  let validation, validationOk;
  try { const v = validate(root); validation = formatReport(v); validationOk = v.ok; }
  catch (e) { validation = `validator failed: ${e.message}`; validationOk = false; }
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

/**
 * Serves the project in `root` to the Figma plugin on 127.0.0.1:`port`. Writes only under tokens/,
 * components/, screens/ and assets/, and validates after each write. An empty folder is served with a
 * warning, so a new project can start from Figma: the first push creates its files.
 * `log` receives one line per event (default: console.log).
 */
export function serve(root = ".", { port = DEFAULT_PORT, log = console.log } = {}) {
  root = resolve(root);
  const found = readProject(root);
  const empty = !Object.keys(found.tokens).length && !Object.keys(found.designs).length;
  const libs = Object.keys(found.libraries);
  const counts = `${Object.keys(found.tokens).length} token files, ${Object.keys(found.designs).length} designs, ${Object.keys(found.assets).length} assets${libs.length ? `, libraries: ${libs.join(", ")}` : ""}`;

  return createServer((req, res) => {
    if (req.method === "OPTIONS") { res.writeHead(204, cors); return res.end(); }
    try {
      if (req.method === "GET" && req.url === "/project") return send(res, 200, readProject(root));
      if (req.method === "POST" && req.url === "/files") {
        let body = "";
        req.on("data", (c) => (body += c));
        req.on("end", () => {
          try {
            const result = writeFiles(root, JSON.parse(body));
            log(`wrote ${result.written.length} files${result.validationOk ? "" : " (validator reported errors)"}`);
            for (const f of result.written) log(`  ${f}`);
            send(res, 200, result);
          } catch (e) { send(res, 400, { error: e.message }); }
        });
        return;
      }
      send(res, 404, { error: "not found" });
    } catch (e) { send(res, 500, { error: e.message }); }
  }).listen(port, "127.0.0.1", () => {
    log(`serving ${root} (${counts}) on http://localhost:${port}`);
    if (empty) log(`warning: no design files here yet (no tokens/, components/ or screens/). Push from the Figma plugin to create them, or stop and serve the folder that holds them.`);
  });
}
