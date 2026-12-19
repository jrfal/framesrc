#!/usr/bin/env node
// Builds the framesrc.dev website into site/ (or the folder given).
// Usage: node tools/build-site.mjs [out-dir]
//
//   /                         README.md as HTML
//   /spec/                    SPEC.md as HTML
//   /schema/<version>/*.json  each schema, at the URL in its $id
//   /examples/<project>/      each example project, rendered by tools/render.mjs, with its source files
//
// Links between repo files are rewritten to their place on the site; links to anything else in the
// repo go to GitHub, using "repository" in package.json.
// Links within the site are relative, so it also works under a path such as user.github.io/framesrc/.

import { readFileSync, writeFileSync, mkdirSync, rmSync, cpSync, readdirSync } from "node:fs";
import { join, resolve, dirname, posix } from "node:path";
import { spawnSync } from "node:child_process";
import { Marked } from "marked";
import { gfmHeadingId } from "marked-gfm-heading-id";

const repoRoot = resolve(dirname(new URL(import.meta.url).pathname), "..");
const out = resolve(process.argv[2] ?? join(repoRoot, "site"));
const SITE = "https://framesrc.dev";
const EXAMPLES = ["example", "example-app"];

const pkg = JSON.parse(readFileSync(join(repoRoot, "package.json"), "utf8"));
const repoUrl = (typeof pkg.repository === "string" ? pkg.repository : pkg.repository?.url)
  ?.replace(/^git\+/, "").replace(/\.git$/, "");
if (!repoUrl) console.warn("warning: no \"repository\" in package.json, so links to repo files can't point at GitHub");

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const write = (path, data) => { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, data); };

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

// ---------- schemas: published at the path in their $id ----------
const schemaUrls = {}; // repo path -> site path
for (const f of readdirSync(join(repoRoot, "schema")).filter((f) => f.endsWith(".json"))) {
  const text = readFileSync(join(repoRoot, "schema", f), "utf8");
  const id = JSON.parse(text).$id;
  if (typeof id !== "string" || !id.startsWith(SITE + "/")) throw new Error(`schema/${f}: $id must start with ${SITE}/`);
  const path = id.slice(SITE.length);
  write(join(out, path), text);
  schemaUrls[`schema/${f}`] = path;
}

// ---------- examples: copy each project, then render it in place ----------
// Projects are copied side by side, so library paths such as "../example" still resolve.
for (const name of EXAMPLES) {
  cpSync(join(repoRoot, name), join(out, "examples", name), {
    recursive: true,
    filter: (src) => !/render\.(html|png)$/.test(src),
  });
}
for (const name of EXAMPLES) {
  const dir = join(out, "examples", name);
  const r = spawnSync(process.execPath, [join(repoRoot, "tools/render.mjs"), dir, join(dir, "index.html")], { encoding: "utf8" });
  if (r.status !== 0) throw new Error(`rendering ${name} failed:\n${r.stderr}`);
}

// ---------- links ----------
// Paths below are written from the site root ("/spec/"); at() makes them relative to a page,
// given that page's way back to the root ("./" or "../").
const at = (base, path) => (path.startsWith("/") ? base + path.slice(1) || "./" : path);

function siteLink(href) {
  if (/^[a-z]+:/i.test(href) || href.startsWith("#") || href.startsWith("/")) return href;
  const [path, hash = ""] = href.split("#");
  const frag = hash ? `#${hash}` : "";
  const p = posix.normalize(path);
  if (p === "README.md") return `/${frag}`;
  if (p === "SPEC.md") return `/spec/${frag}`;
  if (p === "schema/" || p === "schema") return `/schema/`;
  if (schemaUrls[p]) return schemaUrls[p] + frag;
  const ex = EXAMPLES.find((e) => p === e || p === `${e}/`);
  if (ex) return `/examples/${ex}/`;
  if (!repoUrl) return href;
  return `${repoUrl}/${p.endsWith("/") ? "tree" : "blob"}/main/${p.replace(/\/$/, "")}${frag}`;
}

function markdown(file, base) {
  const marked = new Marked(gfmHeadingId(), {
    walkTokens(t) { if (t.type === "link") t.href = at(base, siteLink(t.href)); },
  });
  const src = readFileSync(join(repoRoot, file), "utf8");
  const title = src.match(/^# (.+)$/m)?.[1] ?? "framesrc";
  return { title, html: marked.parse(src) };
}

// ---------- pages ----------
const CSS = `
:root { color-scheme: light dark; --fg: #1a1a1a; --muted: #666; --bg: #fff; --line: #e5e5e5; --code: #f5f5f4; --link: #2552d0; }
@media (prefers-color-scheme: dark) { :root { --fg: #e8e8e8; --muted: #999; --bg: #141414; --line: #2c2c2c; --code: #1e1e1e; --link: #8aa8ff; } }
* { box-sizing: border-box; }
body { margin: 0; font: 16px/1.6 system-ui, -apple-system, "Segoe UI", sans-serif; color: var(--fg); background: var(--bg); }
header { border-bottom: 1px solid var(--line); }
header nav { max-width: 52rem; margin: 0 auto; padding: 0.9rem 1.5rem; display: flex; gap: 1.5rem; align-items: baseline; }
header nav a { color: var(--muted); text-decoration: none; }
header nav a:first-child { color: var(--fg); font-weight: 600; margin-right: auto; }
header nav a:hover, header nav a[aria-current] { color: var(--fg); }
main { max-width: 52rem; margin: 0 auto; padding: 1rem 1.5rem 4rem; }
a { color: var(--link); }
h1, h2, h3, h4 { line-height: 1.25; margin: 2em 0 0.6em; }
h1 { margin-top: 1em; }
h2 { padding-bottom: 0.3em; border-bottom: 1px solid var(--line); }
code { font: 0.875em/1.5 ui-monospace, SFMono-Regular, Menlo, monospace; background: var(--code); padding: 0.1em 0.3em; border-radius: 4px; }
pre { background: var(--code); padding: 1rem; border-radius: 6px; overflow-x: auto; }
pre code { padding: 0; background: none; }
table { border-collapse: collapse; display: block; overflow-x: auto; margin: 1em 0; }
th, td { border: 1px solid var(--line); padding: 0.4em 0.7em; text-align: left; vertical-align: top; }
blockquote { margin: 1em 0; padding: 0 1em; color: var(--muted); border-left: 3px solid var(--line); }
`;

function page({ title, body, current, base }) {
  const nav = [["/", "framesrc"], ["/spec/", "Spec"], ["/examples/", "Examples"], ...(repoUrl ? [[repoUrl, "GitHub"]] : [])]
    .map(([href, label]) => `<a href="${esc(at(base, href))}"${href === current ? ' aria-current="page"' : ""}>${label}</a>`).join("");
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<link rel="stylesheet" href="${base}style.css">
</head>
<body>
<header><nav>${nav}</nav></header>
<main>
${body}
</main>
</body>
</html>
`;
}

write(join(out, "style.css"), CSS.trimStart());

const readme = markdown("README.md", "./");
write(join(out, "index.html"), page({ title: "framesrc: UI designs that live in your repo", body: readme.html, current: "/", base: "./" }));

const spec = markdown("SPEC.md", "../");
write(join(out, "spec/index.html"), page({ title: spec.title, body: spec.html, current: "/spec/", base: "../" }));

const schemaList = Object.values(schemaUrls).map((url) => `<li><a href="${at("../", url)}">${SITE}${url}</a></li>`).join("\n");
write(join(out, "schema/index.html"), page({
  title: "framesrc schemas",
  base: "../",
  body: `<h1>Schemas</h1>\n<p>JSON Schemas (2020-12) for framesrc files. Point a file's <code>$schema</code> at one of these URLs to get validation in your editor.</p>\n<ul>\n${schemaList}\n</ul>`,
}));

write(join(out, "examples/index.html"), page({
  title: "framesrc examples",
  current: "/examples/",
  base: "../",
  body: `<h1>Examples</h1>
<p>Example projects, rendered by the reference renderer.${repoUrl ? ` Their source files are in the <a href="${esc(repoUrl)}">repository</a>.` : ""}</p>
<ul>
<li><a href="example/">example</a>: tokens, components and screens</li>
<li><a href="example-app/">example-app</a>: a project that uses <code>example</code> as the library <code>ds</code></li>
</ul>`,
}));

// GitHub Pages runs Jekyll unless this file exists; the site is already built.
write(join(out, ".nojekyll"), "");

console.log(`wrote ${out}`);
