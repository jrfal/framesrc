import { readFileSync, writeFileSync, readdirSync, statSync, existsSync } from "node:fs";
import { join } from "node:path";

// Stable JSON formatting shared by the server and anything else that writes design files:
// 2-space indent; an object or array stays on one line if it fits in `width` columns
// and isn't part of a node tree (anything with "children" or "root" always expands).

// DTCG puts $type/$value/$description first; JS objects put numeric keys ("1", "2") first, so re-sort.
const FIRST = ["$schema", "$type", "$value", "$description"];
const entriesOf = (v) => Object.entries(v).sort(([a], [b]) => rank(a) - rank(b));
const rank = (k) => (FIRST.includes(k) ? FIRST.indexOf(k) - FIRST.length : k === "$extensions" ? 1 : 0);

const inline = (v) => {
  if (v === null || typeof v !== "object") return JSON.stringify(v);
  if (Array.isArray(v)) return `[${v.map(inline).join(", ")}]`;
  const entries = entriesOf(v);
  return entries.length ? `{ ${entries.map(([k, x]) => `${JSON.stringify(k)}: ${inline(x)}`).join(", ")} }` : "{}";
};
const isTree = (v) =>
  v && typeof v === "object" && (Array.isArray(v) ? v.some(isTree) : "children" in v || "root" in v);

export function formatJson(value, width = 100) {
  const fmt = (v, indent, prefixLen) => {
    if (v === null || typeof v !== "object") return JSON.stringify(v);
    const one = inline(v);
    if (!isTree(v) && indent.length + prefixLen + one.length <= width) return one;
    const inner = indent + "  ";
    if (Array.isArray(v)) return v.length ? `[\n${v.map((x) => inner + fmt(x, inner, 0)).join(",\n")}\n${indent}]` : "[]";
    const entries = entriesOf(v);
    if (!entries.length) return "{}";
    return `{\n${entries.map(([k, x]) => `${inner}${JSON.stringify(k)}: ${fmt(x, inner, JSON.stringify(k).length + 2)}`).join(",\n")}\n${indent}}`;
  };
  return fmt(value, "", 0) + "\n";
}

/**
 * Rewrites JSON files in canonical form. Each path is a file, or a project folder: for a folder, its
 * framesrc.config.json and the .json files under tokens/, components/ and screens/.
 * With `check`, nothing is written. Returns { changed, errors }: paths of files that weren't (or, with
 * check, aren't) canonical, and [{ file, message }] for missing paths and files that aren't valid JSON.
 */
export function formatFiles(paths = ["."], { check = false } = {}) {
  const walk = (dir) => !existsSync(dir) ? [] : readdirSync(dir).sort().flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? walk(p) : p.endsWith(".json") ? [p] : [];
  });
  const changed = [], errors = [];
  const targets = [].concat(paths).flatMap((p) => {
    if (!existsSync(p)) { errors.push({ file: p, message: "not found" }); return []; }
    if (!statSync(p).isDirectory()) return [p];
    return [join(p, "framesrc.config.json"), ...["tokens", "components", "screens"].flatMap((d) => walk(join(p, d)))].filter((f) => existsSync(f));
  });
  for (const file of targets) {
    const text = readFileSync(file, "utf8");
    let out;
    try { out = formatJson(JSON.parse(text)); }
    catch (e) { errors.push({ file, message: `invalid JSON: ${e.message}` }); continue; }
    if (out === text) continue;
    changed.push(file);
    if (!check) writeFileSync(file, out);
  }
  return { changed, errors };
}
