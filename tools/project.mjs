// Loads a design project and the libraries it depends on. Shared by the validator and the renderer.
//
// A project may have a framesrc.config.json at its root:
//   { "libraries": { "ds": "../design-system" } }
// Each key is an alias; each value is a path to another project folder, relative to this one.
// Files in the project then reference that library's components as "ds:forms/button". Names without
// an alias are the project's own. Every reference resolves against the project its file belongs to,
// so a library's own files keep working unchanged when another project uses them.
//
// Each loaded project gets a `key`, the prefix that makes its names unique across the whole load:
// "" for the root project, "ds:" for a library, "ds>icons:" for a library's library.

import { readFileSync, existsSync, statSync } from "node:fs";
import { join, resolve } from "node:path";

export const CONFIG_FILE = "framesrc.config.json";
export const ALIAS = /^[a-z0-9][a-z0-9-]*$/;
const QUALIFIED = /^([a-z0-9][a-z0-9-]*):(.+)$/;

/**
 * Returns { projects, problems }. projects[0] is the root. Each project:
 *   { dir, key, alias (null for the root), config, libraries: { alias -> project } }
 * problems: [{ dir, msg }] for config errors (missing folders, cycles, bad aliases).
 */
export function loadProjects(rootDir) {
  const problems = [];
  const byDir = new Map();
  const projects = [];

  function load(dir, key, alias, chain) {
    const abs = resolve(dir);
    if (chain.includes(abs)) {
      problems.push({ dir: chain[chain.length - 1], msg: `library cycle: ${[...chain, abs].join(" -> ")}` });
      return null;
    }
    if (byDir.has(abs)) return byDir.get(abs); // reached twice (e.g. two libraries share one): load once
    const p = { dir: abs, key, alias, config: {}, libraries: {} };
    byDir.set(abs, p);
    projects.push(p);
    const cfgPath = join(abs, CONFIG_FILE);
    if (!existsSync(cfgPath)) return p;
    try { p.config = JSON.parse(readFileSync(cfgPath, "utf8")); }
    catch (e) { problems.push({ dir: abs, msg: `${CONFIG_FILE}: invalid JSON: ${e.message}` }); return p; }
    for (const [a, rel] of Object.entries(p.config.libraries ?? {})) {
      if (!ALIAS.test(a) || typeof rel !== "string") continue; // the config schema reports these
      const libDir = resolve(abs, rel);
      if (!existsSync(libDir) || !statSync(libDir).isDirectory()) {
        problems.push({ dir: abs, msg: `${CONFIG_FILE}: library "${a}" folder not found: ${rel}` });
        continue;
      }
      const lib = load(libDir, `${key ? key.slice(0, -1) + ">" : ""}${a}:`, a, [...chain, abs]);
      if (lib) p.libraries[a] = lib;
    }
    return p;
  }

  load(rootDir, "", null, []);
  return { projects, problems };
}

/**
 * Resolves a component name written in `project` to its key across the load.
 * Returns { key } or { error }.
 */
export function resolveName(name, project) {
  const m = name.match(QUALIFIED);
  if (!m) return { key: project.key + name };
  const lib = project.libraries[m[1]];
  if (!lib) return { error: `unknown library "${m[1]}" (declare it in ${CONFIG_FILE})` };
  return { key: lib.key + m[2] };
}
