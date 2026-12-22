// Validates a design project: schema + the cross-file rules JSON Schema can't express (SPEC.md §12.1).
//   validate(dir, { strict }) -> { ok, errors, warnings, counts }
//   strict: treat raw (non-token) colors as errors instead of warnings
// Project layout: tokens/**/*.tokens.json, components/**/*.json, screens/**/*.json, assets/**,
// and optionally framesrc.config.json, which declares libraries (see project.mjs).
// Library files are checked too, since this project's designs depend on them, but only their errors are
// reported here; validate the library itself to see its warnings.

import { readFileSync, readdirSync, existsSync, statSync } from "node:fs";
import { join, relative, dirname, sep } from "node:path";
import { fileURLToPath } from "node:url";
import Ajv2020 from "ajv/dist/2020.js";
import { loadProjects, resolveName, CONFIG_FILE } from "./project.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const schema = JSON.parse(readFileSync(join(here, "..", "schema", "design.schema.json"), "utf8"));
const configSchema = JSON.parse(readFileSync(join(here, "..", "schema", "config.schema.json"), "utf8"));
const ajv = new Ajv2020({ allErrors: true, strict: false });
const validateConfig = ajv.compile(configSchema);
const validateSchema = ajv.compile(schema);

function walk(dir, test) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? walk(p, test) : test(p) ? [p] : [];
  });
}

/**
 * Validates the project in `root` and the libraries it uses.
 * Returns { ok, errors, warnings, counts }: errors and warnings are [{ file, message }], with `file`
 * relative to `root`. Warnings from library files are left out; validate the library itself to see them.
 * counts: { designs, libraryDesigns, libraries, tokens }.
 */
export function validate(root = ".", { strict = false } = {}) {
  const errors = [];
  const warnings = [];
  const err = (file, message) => errors.push({ file, message });
  const warn = (file, message) => warnings.push({ file, message });
  const rel = (p) => relative(root, p).split(sep).join("/") || ".";
  const libraryFiles = new Set(); // labels of files that belong to libraries (their warnings are not shown)
  function readJson(p) {
    try { return JSON.parse(readFileSync(p, "utf8")); }
    catch (e) { err(rel(p), `invalid JSON: ${e.message}`); return null; }
  }

  // ---------- tokens (DTCG) ----------
  const tokens = {}; // "a.b.c" -> { type, value, file }
  function collectTokens(node, path, inheritedType, file) {
    if (node === null || typeof node !== "object") return;
    const type = node.$type ?? inheritedType;
    if ("$value" in node) {
      const name = path.join(".");
      if (tokens[name]) err(file, `token {${name}} also defined in ${tokens[name].file}`);
      tokens[name] = { type, value: node.$value, file };
      return;
    }
    for (const [k, v] of Object.entries(node)) if (!k.startsWith("$")) collectTokens(v, [...path, k], type, file);
  }
  // ---------- projects ----------
  const { projects, problems } = loadProjects(root);
  for (const p of problems) err(join(rel(p.dir), CONFIG_FILE), p.msg.replace(`${CONFIG_FILE}: `, ""));
  for (const p of projects) {
    if (!existsSync(join(p.dir, CONFIG_FILE)) || !p.config || problems.some((x) => x.dir === p.dir && /invalid JSON/.test(x.msg))) continue;
    if (!validateConfig(p.config)) for (const e of validateConfig.errors)
      err(rel(join(p.dir, CONFIG_FILE)), `schema: ${e.instancePath || "/"} ${e.message}${e.params?.additionalProperty ? ` "${e.params.additionalProperty}"` : ""}`);
  }

  // library tokens join the same DTCG token set: one namespace, so a name defined twice is an error
  for (const p of projects) {
    for (const f of walk(join(p.dir, "tokens"), (x) => x.endsWith(".tokens.json"))) {
      if (p.key) libraryFiles.add(rel(f));
      const data = readJson(f);
      if (data) {
        if ("props" in data) err(rel(f), `top-level token group "props" is reserved for prop references`);
        collectTokens(data, [], undefined, rel(f));
      }
    }
  }
  function resolveTokenType(name, seen = new Set()) {
    const t = tokens[name];
    if (!t) return undefined;
    if (t.type) return t.type;
    const m = typeof t.value === "string" && t.value.match(/^\{(.+)\}$/);
    if (m && !seen.has(name)) { seen.add(name); return resolveTokenType(m[1], seen); }
    return undefined;
  }
  for (const [name, t] of Object.entries(tokens)) {
    const m = typeof t.value === "string" && t.value.match(/^\{(.+)\}$/);
    if (m && !tokens[m[1]]) err(t.file, `token {${name}} aliases missing token {${m[1]}}`);
    if (!resolveTokenType(name)) warn(t.file, `token {${name}} has no $type (set it on the token or a parent group)`);
  }


  // Collapse Ajv's per-branch oneOf noise into one message per location.
  function reportSchemaErrors(file, doc, list) {
    const byPath = new Map();
    for (const e of list) {
      if (e.keyword === "if") continue;
      const k = e.instancePath || "/";
      if (!byPath.has(k)) byPath.set(k, []);
      byPath.get(k).push(e);
    }
    for (const [path, errs] of byPath) {
      const extra = errs.filter((e) => e.params?.unevaluatedProperty || e.params?.additionalProperty);
      for (const e of extra) err(file, `schema: ${path} has unknown property "${e.params.unevaluatedProperty ?? e.params.additionalProperty}"`);
      const rest = errs.filter((e) => !extra.includes(e));
      if (!rest.length) continue;
      if (rest.length === 1) { err(file, `schema: ${path} ${rest[0].message}`); continue; }
      const value = path === "/" ? doc : path.split("/").slice(1).reduce((o, k) => o?.[k.replace(/~1/g, "/").replace(/~0/g, "~")], doc);
      const allowed = rest.find((e) => e.keyword === "enum")?.params.allowedValues;
      const kinds = [...new Set(rest.filter((e) => e.keyword === "type").map((e) => e.params.type))];
      const hints = [allowed && allowed.map((a) => JSON.stringify(a)).join(", "), ...kinds, rest.some((e) => e.keyword === "pattern") && "a {token} reference"].filter(Boolean);
      err(file, `schema: ${path} has invalid value ${JSON.stringify(value)}${hints.length ? ` (expected ${hints.join(" | ")})` : ""}`);
    }
  }

  // ---------- design files ----------
  const files = {}; // key (see project.mjs) -> { doc, file, project }
  const invalid = new Set(); // keys of files that failed the schema (dependents skip them)

  for (const project of projects) {
    for (const [dir, kind] of [["components", "component"], ["screens", "screen"]]) {
      for (const f of walk(join(project.dir, dir), (p) => p.endsWith(".json"))) {
        const file = rel(f);
        if (project.key) libraryFiles.add(file);
        const doc = readJson(f);
        if (!doc) continue;
        if (!validateSchema(doc)) {
          reportSchemaErrors(file, doc, validateSchema.errors);
          if (typeof doc.name === "string") invalid.add(project.key + doc.name);
          continue;
        }
        if (doc.kind !== kind) err(file, `kind "${doc.kind}" but file is under ${dir}/`);
        const expected = `${dir}/${doc.name}.json`;
        if (relative(project.dir, f).split(sep).join("/") !== expected) err(file, `name "${doc.name}" should live at ${expected}`);
        const key = project.key + doc.name;
        if (files[key]) err(file, `duplicate name "${doc.name}" (also ${files[key].file})`);
        files[key] = { doc, file, project };
      }
    }
  }
  // resolve a component name written in `project`; reports and returns undefined if it can't
  function lookup(name, project, file, path) {
    const r = resolveName(name, project);
    if (r.error) { err(file, `${path}: "${name}": ${r.error}`); return undefined; }
    if (invalid.has(r.key)) return null; // already reported
    if (!files[r.key]) { err(file, `${path}: component "${name}" not found`); return undefined; }
    return { key: r.key, ...files[r.key] };
  }

  // which token $type a property expects
  const COLOR_KEYS = new Set(["fill", "color", "stroke"]);
  function expectedType(key) {
    if (COLOR_KEYS.has(key)) return "color";
    if (key === "style") return "typography";
    if (key === "shadow") return "shadow";
    if (key === "fontFamily") return "fontFamily";
    if (key === "fontWeight") return "fontWeight";
    if (key === "lineHeight") return "number";
    return "dimension";
  }
  const KEYS_BY_TYPE = {
    common: ["visible", "opacity", "width", "height", "minWidth", "maxWidth", "minHeight", "maxHeight", "position", "gridColumn", "gridRow"],
    box: ["layout", "fill", "border", "radius", "shadow", "clip"],
    text: ["text", "style", "color", "textAlign", "maxLines"],
    image: ["layout", "fill", "border", "radius", "shadow", "clip", "src", "alt", "fit"],
    vector: ["src", "alt", "path", "fill", "stroke", "strokeWidth"],
    instance: ["props"],
  };

  function checkRefs(value, key, ctx, path) {
    if (typeof value === "string") {
      const m = value.match(/^\{(.+)\}$/);
      if (!m) {
        if (COLOR_KEYS.has(key) && value.startsWith("#")) (strict ? err : warn)(ctx.file, `${path}: raw color ${value}; use a token`);
        return;
      }
      const ref = m[1];
      if (ref.startsWith("props.")) {
        const prop = ref.slice(6);
        if (ctx.doc.kind === "screen") err(ctx.file, `${path}: screens have no props ({${ref}})`);
        else if (!ctx.doc.props?.[prop]) err(ctx.file, `${path}: unknown prop {${ref}}`);
        else if (ctx.doc.props[prop].type === "slot") err(ctx.file, `${path}: {${ref}} is a slot; use it as a box's children or pass it to an instance's slot prop`);
        else ctx.usedProps.add(prop);
        return;
      }
      if (!tokens[ref]) return err(ctx.file, `${path}: unknown token {${ref}}`);
      const want = expectedType(key);
      const got = resolveTokenType(ref);
      if (got && got !== want) err(ctx.file, `${path}: {${ref}} is a ${got} token, "${key}" expects ${want}`);
      return;
    }
    if (Array.isArray(value)) return value.forEach((v, i) => checkRefs(v, key, ctx, `${path}[${i}]`));
    if (value && typeof value === "object") {
      for (const [k, v] of Object.entries(value)) {
        if (k === "$extensions" || k === "children") continue;
        checkRefs(v, k, ctx, `${path}.${k}`);
      }
    }
  }

  // ---------- slots (SPEC.md §8.4) ----------
  const propRefName = (v) => (typeof v === "string" && /^\{props\.[a-zA-Z][a-zA-Z0-9]*\}$/.test(v) ? v.slice(7, -1) : undefined);
  // A slot prop of this file's component used here, by placing it or passing it on. Each may be used once.
  function useSlot(prop, ctx, path, how) {
    if (ctx.doc.kind === "screen") return err(ctx.file, `${path}: screens have no props ({props.${prop}})`);
    const def = ctx.doc.props?.[prop];
    if (!def) return err(ctx.file, `${path}: unknown prop {props.${prop}}`);
    if (def.type !== "slot") return err(ctx.file, `${path}: {props.${prop}} is a ${def.type} prop; ${how} needs a slot prop`);
    ctx.usedProps.add(prop);
    const earlier = ctx.slotUses.get(prop);
    if (earlier) err(ctx.file, `${path}: slot "${prop}" is already used at ${earlier}; a slot's content can only appear once`);
    else ctx.slotUses.set(prop, path);
  }
  // Top-level nodes of slot content must be instances of the slot's allowed components. `allowed` is
  // written in `allowedProject`; the content's component names in ctx.project.
  function checkAllowed(nodes, def, allowedProject, ctx, path, what) {
    if (!def.allowed) return;
    const allowedKeys = def.allowed.map((a) => resolveName(a, allowedProject).key);
    nodes.forEach((n, i) => {
      let ok = false;
      if (n.type === "instance") {
        const swap = propRefName(n.component);
        if (swap !== undefined) {
          // a swap prop is fine if everything it can be is allowed
          const sd = ctx.doc.props?.[swap];
          ok = !!sd?.allowed?.length && sd.allowed.every((a) => allowedKeys.includes(resolveName(a, ctx.project).key));
        } else ok = allowedKeys.includes(resolveName(n.component, ctx.project).key);
      }
      if (!ok) err(ctx.file, `${path}[${i}]: ${what} only allows instances of ${def.allowed.join(", ")}`);
    });
  }
  // Walks slot content written in this file: its nodes belong to this file (SPEC.md §8.4).
  function walkSlotContent(nodes, ctx, path) {
    ctx.usesSlots = true;
    nodes.forEach((n, i) => walkNodes(n, ctx, `${path}[${i}]>${n.id ?? "?"}`, true));
  }

  function checkInstance(node, ctx, path, { variant = false } = {}) {
    if (/^\{props\./.test(node.component)) {
      const prop = node.component.slice(7, -1);
      const def = ctx.doc.props?.[prop];
      if (!def) err(ctx.file, `${path}: unknown prop {props.${prop}}`);
      else if (def.type !== "component") err(ctx.file, `${path}: prop "${prop}" must have type "component" to swap instances`);
      else ctx.usedProps.add(prop);
      return;
    }
    const target = lookup(node.component, ctx.project, ctx.file, path);
    if (!target) return;
    if (target.doc.kind !== "component") return err(ctx.file, `${path}: "${node.component}" is a screen, not a component`);
    ctx.deps.add(target.key);
    for (const [k, v] of Object.entries(node.props ?? {})) {
      const def = target.doc.props?.[k];
      if (!def) { err(ctx.file, `${path}: "${node.component}" has no prop "${k}"`); continue; }
      if (def.type === "slot") {
        if (variant) { err(ctx.file, `${path}: variants can't set slot "${k}"`); continue; }
        const fwd = propRefName(v);
        if (fwd !== undefined) useSlot(fwd, ctx, `${path}.props.${k}`, `passing a slot on`);
        else if (!Array.isArray(v)) err(ctx.file, `${path}: slot "${k}" needs an array of nodes or a slot prop reference, not ${JSON.stringify(v)}`);
        else checkAllowed(v, def, target.project, ctx, `${path}.props.${k}`, `slot "${k}" of "${node.component}"`);
        continue;
      }
      if (Array.isArray(v)) { err(ctx.file, `${path}: prop "${k}" is a ${def.type} prop, not a slot; it can't take nodes`); continue; }
      if (propRefName(v) !== undefined && ctx.doc.props?.[propRefName(v)]?.type === "slot") {
        err(ctx.file, `${path}: prop "${k}" is a ${def.type} prop; it can't take slot {props.${propRefName(v)}}`);
        continue;
      }
      if (typeof v === "string" && /^\{props\./.test(v)) continue; // forwarded prop, checked by checkRefs
      // a swap value is written in this file's project; "allowed" in the component's own project
      const swapKey = def.type === "component" && typeof v === "string" ? resolveName(v, ctx.project).key : undefined;
      const ok =
        def.type === "enum" ? def.values.includes(v) :
        def.type === "component" ? !!swapKey && !!files[swapKey] && (!def.allowed || def.allowed.some((a) => resolveName(a, target.project).key === swapKey)) :
        typeof v === def.type;
      if (!ok) err(ctx.file, `${path}: prop "${k}"=${JSON.stringify(v)} doesn't match ${def.type}${def.values ? ` [${def.values.join(", ")}]` : ""}`);
    }
  }

  // runs of a rich text are literal: no references
  function checkRuns(text, ctx, path) {
    if (!Array.isArray(text)) return;
    text.forEach((run, i) => {
      const t = typeof run === "string" ? run : run?.text;
      if (typeof t === "string" && /^\{.+\}$/.test(t)) err(ctx.file, `${path}.text[${i}]: references aren't allowed in text runs ("${t}"); use a plain string prop for the whole text`);
    });
  }

  // inSlot: the node is slot content (an instance's slot value or a slot default), not the component's own tree
  function walkNodes(node, ctx, path, inSlot = false) {
    if (ctx.ids.has(node.id)) err(ctx.file, `${path}: duplicate node id "${node.id}"`);
    ctx.ids.set(node.id, node);
    if (!inSlot) ctx.treeIds.add(node.id);
    if (node.type === "text") checkRuns(node.text, ctx, path);
    if (node.type === "instance") {
      // slot values (node arrays, and slot props passed on) are checked by checkInstance, not as ordinary values
      const { props, ...rest } = node;
      checkRefs(rest, null, ctx, path);
      for (const [k, v] of Object.entries(props ?? {})) {
        const fwd = propRefName(v);
        if (Array.isArray(v)) walkSlotContent(v, ctx, `${path}.props.${k}`);
        else if (!(fwd !== undefined && ctx.doc.props?.[fwd]?.type === "slot")) checkRefs(v, k, ctx, `${path}.props.${k}`);
      }
      checkInstance(node, ctx, path);
    } else checkRefs(node, null, ctx, path);
    if ((node.type === "image" || node.type === "vector") && node.src && !node.src.startsWith("{")) {
      if (!existsSync(join(ctx.project.dir, node.src))) err(ctx.file, `${path}: asset "${node.src}" not found`);
    }
    if (node.position && ["top", "right", "bottom", "left"].every((s) => node.position[s] === undefined))
      warn(ctx.file, `${path}: absolute position without any offsets`);
    if (typeof node.children === "string") {
      ctx.usesSlots = true;
      useSlot(propRefName(node.children), ctx, `${path}.children`, "children");
    } else (node.children ?? []).forEach((c) => walkNodes(c, ctx, `${path}>${c.id ?? "?"}`, inSlot));
  }

  const deps = {};
  for (const [key, { doc, file, project }] of Object.entries(files)) {
    const ctx = { doc, file, project, ids: new Map(), treeIds: new Set(), usedProps: new Set(), deps: new Set(), slotUses: new Map(), usesSlots: false };
    walkNodes(doc.root, ctx, doc.root.id);
    // slot defaults belong to this file: their ids share its namespace (SPEC.md §8.4)
    for (const [name, def] of Object.entries(doc.props ?? {})) {
      if (def.type !== "slot") continue;
      ctx.usesSlots = true;
      if (def.default) {
        walkSlotContent(def.default, ctx, `prop "${name}" default`);
        checkAllowed(def.default, def, project, ctx, `prop "${name}" default`, `slot "${name}"`);
      }
    }

    // prop definitions
    for (const [name, def] of Object.entries(doc.props ?? {})) {
      if (def.type === "enum" && !def.values.includes(def.default)) err(file, `prop "${name}": default "${def.default}" not in values`);
      if (def.type === "slot") for (const c of def.allowed ?? []) lookup(c, project, file, `prop "${name}" allowed`);
      if ("allowed" in def && !["component", "slot"].includes(def.type)) warn(file, `prop "${name}": "allowed" only applies to component and slot props`);
      if (def.type === "component") {
        for (const c of def.allowed ?? []) lookup(c, project, file, `prop "${name}" allowed`);
        if (def.default !== undefined) lookup(def.default, project, file, `prop "${name}" default`);
      }
      if ("values" in def && def.type !== "enum") err(file, `prop "${name}": "values" only applies to enum props`);
    }

    // variants
    for (const [key, patch] of Object.entries(doc.variants ?? {})) {
      for (const cond of key.split(",")) {
        const [prop, value] = cond.split("=");
        const def = doc.props?.[prop];
        if (!def) { err(file, `variant "${key}": unknown prop "${prop}"`); continue; }
        ctx.usedProps.add(prop);
        if (def.type === "enum" && !def.values.includes(value)) err(file, `variant "${key}": "${value}" not in ${prop} values`);
        if (def.type === "boolean" && !["true", "false"].includes(value)) err(file, `variant "${key}": boolean prop needs true/false`);
        if (!["enum", "boolean"].includes(def.type)) err(file, `variant "${key}": only enum and boolean props can drive variants`);
      }
      for (const [id, props] of Object.entries(patch)) {
        const node = ctx.ids.get(id);
        if (!node) { err(file, `variant "${key}": no node with id "${id}"`); continue; }
        if (!ctx.treeIds.has(id)) { err(file, `variant "${key}": "${id}" is slot content; variants can only patch the component's own tree`); continue; }
        const allowed = new Set([...KEYS_BY_TYPE.common, ...KEYS_BY_TYPE[node.type]]);
        for (const k of Object.keys(props)) if (!allowed.has(k)) err(file, `variant "${key}" > ${id}: "${k}" doesn't apply to a ${node.type} node`);
        checkRuns(props.text, ctx, `variants["${key}"].${id}`);
        checkRefs(props, null, ctx, `variants["${key}"].${id}`);
        if (node.type === "instance" && props.props) checkInstance({ ...node, props: props.props }, ctx, `variants["${key}"].${id}`, { variant: true });
      }
    }

    if (ctx.usesSlots && doc.formatVersion !== "0.2") err(file, `uses slots, so it must declare "formatVersion": "0.2"`);
    for (const name of Object.keys(doc.props ?? {})) if (!ctx.usedProps.has(name)) warn(file, `prop "${name}" is never used`);
    deps[key] = ctx.deps;
  }

  // instance cycles
  const state = {};
  function visit(n, stack) {
    if (state[n] === "done") return;
    if (state[n] === "active") return err(files[n].file, `instance cycle: ${[...stack, n].join(" -> ")}`);
    state[n] = "active";
    for (const d of deps[n] ?? []) visit(d, [...stack, n]);
    state[n] = "done";
  }
  Object.keys(deps).forEach((n) => visit(n, []));

  // ---------- result ----------
  const shown = warnings.filter((w) => !libraryFiles.has(w.file));
  const own = Object.values(files).filter((f) => !f.project.key).length;
  return {
    ok: errors.length === 0,
    errors,
    warnings: shown,
    counts: { designs: own, libraryDesigns: Object.keys(files).length - own, libraries: projects.length - 1, tokens: Object.keys(tokens).length },
  };
}

/** The validator's text report, as `framesrc validate` prints it. */
export function formatReport({ errors, warnings, counts }) {
  const lines = [...warnings.map((w) => `warn  ${w.file}: ${w.message}`), ...errors.map((e) => `error ${e.file}: ${e.message}`)];
  const { designs, libraryDesigns, libraries, tokens } = counts;
  const fromLibs = libraries ? ` (+${libraryDesigns} from ${libraries} librar${libraries === 1 ? "y" : "ies"})` : "";
  lines.push("", `${designs} design files${fromLibs}, ${tokens} tokens: ${errors.length} errors, ${warnings.length} warnings`);
  return lines.join("\n");
}
