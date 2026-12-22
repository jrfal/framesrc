// Reference renderer: design files -> static HTML/CSS.
//   render(dir, { outDir }) -> HTML string
// Renders every screen, plus a component sheet showing each enum/boolean variant, with slot defaults.
// Libraries declared in framesrc.config.json supply components and tokens; only the project's own
// designs get sections. Names and asset paths resolve against the project whose file wrote them.

import { readFileSync, readdirSync, statSync, existsSync } from "node:fs";
import { join, relative, dirname, resolve, sep } from "node:path";
import { loadProjects, resolveName } from "./project.mjs";

const walk = (dir, test) =>
  !existsSync(dir) ? [] : readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? walk(p, test) : test(p) ? [p] : [];
  });
const readJson = (p) => JSON.parse(readFileSync(p, "utf8"));
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

/**
 * Renders the project in `root`: every screen, then a sheet of each component's variants.
 * Returns a standalone HTML page. Image and SVG paths in it are relative to `outDir`, the folder the
 * page will be saved in (default: `root`). Throws if the project or a design can't be loaded.
 */
export function render(root = ".", { outDir = root } = {}) {
  root = resolve(root);
  outDir = resolve(outDir);
  const { projects, problems } = loadProjects(root);
  if (problems.length) throw new Error(problems.map((p) => p.msg).join("\n"));

  // ---------- tokens ----------
  const tokens = {};
  function collect(node, path, type) {
    if (!node || typeof node !== "object") return;
    const t = node.$type ?? type;
    if ("$value" in node) { tokens[path.join(".")] = { type: t, value: node.$value }; return; }
    for (const [k, v] of Object.entries(node)) if (!k.startsWith("$")) collect(v, [...path, k], t);
  }
  for (const pr of projects) for (const f of walk(join(pr.dir, "tokens"), (p) => p.endsWith(".tokens.json"))) collect(readJson(f), [], undefined);

  const isRef = (v) => typeof v === "string" && /^\{.+\}$/.test(v);
  function tokenValue(name, seen = new Set()) {
    const t = tokens[name];
    if (!t) throw new Error(`unknown token {${name}}`);
    if (isRef(t.value) && !seen.has(name)) { seen.add(name); return tokenValue(t.value.slice(1, -1), seen); }
    return t.value;
  }
  // DTCG values -> CSS
  const cssColor = (c) => {
    if (typeof c === "string") return c;
    const a = c.alpha ?? 1;
    if (c.hex && a === 1) return c.hex;
    const [r, g, b] = c.components.map((x) => Math.round(x * 255));
    return `rgba(${r}, ${g}, ${b}, ${a})`;
  };
  const cssDim = (d) => (typeof d === "number" ? `${d}px` : typeof d === "object" ? `${d.value}${d.unit}` : d);

  // ---------- design files ----------
  const designs = {}; // key (see project.mjs) -> design, with a non-enumerable $project
  for (const pr of projects)
    for (const dir of ["components", "screens"])
      for (const f of walk(join(pr.dir, dir), (p) => p.endsWith(".json"))) {
        const d = readJson(f);
        Object.defineProperty(d, "$project", { value: pr });
        designs[pr.key + d.name] = d;
      }

  // Props objects carry, without enumerating them, the project of the design being rendered ($project)
  // and the project each prop value was written in ($from): a default comes from the component's
  // project, an instance's value from the instance's.
  function withOrigin(props, project, from) {
    Object.defineProperty(props, "$project", { value: project });
    Object.defineProperty(props, "$from", { value: from });
    return props;
  }
  // Slot content (SPEC.md §8.4) is drawn with the props of the file that wrote it, which also carry that
  // file's project, so its {props.x}, names and assets resolve there. A slot value is { nodes, props }.
  const slotValue = (nodes, props) => ({ nodes, props });
  // wrap slot defaults, which the component's file wrote, with the component's own props
  function withSlotDefaults(design, props) {
    for (const [k, def] of Object.entries(design.props ?? {}))
      if (def.type === "slot" && Array.isArray(props[k])) props[k] = slotValue(props[k], props);
    return props;
  }
  // the project a value was written in: a prop's origin, or the current design's project
  const origin = (v, props) => (isRef(v) && v.startsWith("{props.") ? props.$from[v.slice(7, -1)] : null) ?? props.$project;

  // resolve a value: prop refs -> prop value, token refs -> DTCG value, else literal
  function val(v, props) {
    if (!isRef(v)) return v;
    const ref = v.slice(1, -1);
    if (ref.startsWith("props.")) return props[ref.slice(6)];
    return tokenValue(ref);
  }
  function component(v, props) {
    const name = val(v, props);
    const r = resolveName(name, origin(v, props));
    if (r.error || !designs[r.key]) throw new Error(`component "${name}": ${r.error ?? "not found"}`);
    return designs[r.key];
  }
  const color = (v, p) => cssColor(val(v, p));
  const dim = (v, p) => cssDim(val(v, p));
  const shorthand = (v, p) => (Array.isArray(v) ? v.map((x) => dim(x, p)).join(" ") : dim(v, p));

  function typography(v, p) {
    const t = val(v, p);
    const out = {};
    if (t.fontFamily) out["font-family"] = `'${val(t.fontFamily, p)}', system-ui, sans-serif`;
    if (t.fontSize) out["font-size"] = dim(t.fontSize, p);
    if (t.fontWeight) out["font-weight"] = val(t.fontWeight, p);
    if (t.lineHeight) out["line-height"] = val(t.lineHeight, p);
    if (t.letterSpacing) out["letter-spacing"] = dim(t.letterSpacing, p);
    return out;
  }
  function shadow(v, p) {
    let s = val(v, p);
    if (!Array.isArray(s)) s = [s];
    return s.map((x) => `${x.inset ? "inset " : ""}${dim(x.offsetX, p)} ${dim(x.offsetY, p)} ${dim(x.blur, p)} ${dim(x.spread ?? 0, p)} ${color(x.color, p)}`).join(", ");
  }
  function paint(v, p) {
    if (typeof v === "object" && v.type) {
      const stops = v.stops.map((s) => `${color(s.color, p)} ${s.position * 100}%`).join(", ");
      return v.type === "linear-gradient" ? `linear-gradient(${v.angle ?? 180}deg, ${stops})` : `radial-gradient(${stops})`;
    }
    return color(v, p);
  }

  // apply variant patches whose conditions all match; properties are replaced whole
  function applyVariants(design, props) {
    const tree = structuredClone(design.root);
    const byId = new Map();
    (function index(n) { byId.set(n.id, n); if (Array.isArray(n.children)) n.children.forEach(index); })(tree);
    for (const [key, patch] of Object.entries(design.variants ?? {})) {
      const match = key.split(",").every((c) => { const [k, v] = c.split("="); return String(props[k]) === v; });
      if (match) for (const [id, changes] of Object.entries(patch)) Object.assign(byId.get(id), changes);
    }
    return tree;
  }
  const defaults = (design) => Object.fromEntries(Object.entries(design.props ?? {}).map(([k, d]) => [k, d.default]));

  // sizing depends on the parent's layout direction
  function sizing(node, parent, p) {
    const css = {};
    const dir = parent?.layout?.direction;
    for (const [axis, prop, main] of [["width", "width", "row"], ["height", "height", "column"]]) {
      const v = node[prop];
      if (v === undefined || v === "hug") {
        if (!parent) css[prop] = "fit-content";
        else if (dir === main) css["flex"] = "0 0 auto";
        else if (dir === "grid") css[axis === "width" ? "justify-self" : "align-self"] = "start"; // CSS grid would stretch; hug means hug
        continue;
      }
      if (v === "fill") {
        if (!parent || !dir) css[prop] = "100%";
        else if (dir === main) { css["flex"] = "1 1 0"; css[`min-${prop}`] = "0"; }
        else if (dir === "grid") css[axis === "width" ? "justify-self" : "align-self"] = "stretch";
        else css["align-self"] = "stretch";
        continue;
      }
      css[prop] = dim(v, p);
      css["flex-shrink"] = "0";
    }
    for (const k of ["minWidth", "maxWidth", "minHeight", "maxHeight"])
      if (node[k] !== undefined) css[k.replace(/[A-Z]/, (c) => "-" + c.toLowerCase())] = dim(node[k], p);
    if (node.gridColumn) css["grid-column"] = `span ${node.gridColumn}`;
    if (node.gridRow) css["grid-row"] = `span ${node.gridRow}`;
    if (node.position) {
      css.position = "absolute";
      for (const s of ["top", "right", "bottom", "left"]) if (node.position[s] !== undefined) css[s] = dim(node.position[s], p);
    }
    if (node.opacity !== undefined) css.opacity = node.opacity;
    return css;
  }

  function boxStyles(node, p) {
    const css = {};
    if (node.fill !== undefined) css.background = paint(node.fill, p);
    if (node.radius !== undefined) css["border-radius"] = shorthand(node.radius, p);
    if (node.shadow !== undefined) css["box-shadow"] = shadow(node.shadow, p);
    if (node.clip) css.overflow = "hidden";
    if (node.border) {
      const b = node.border, c = color(b.color, p), style = b.style ?? "solid";
      if (b.placement === "outside" && !Array.isArray(b.width)) Object.assign(css, { outline: `${dim(b.width, p)} ${style} ${c}` });
      else Object.assign(css, { "border-style": style, "border-color": c, "border-width": shorthand(b.width, p) });
    }
    return css;
  }

  function layoutStyles(l, p) {
    if (!l) return {};
    const flexAlign = (a) => ({ start: "flex-start", end: "flex-end" })[a] ?? a;
    const css = {};
    if (l.direction === "grid") {
      css.display = "grid";
      const track = (t) => (typeof t === "number" ? `${t}px` : t);
      if (l.columns) css["grid-template-columns"] = l.columns.map(track).join(" ");
      if (l.rows) css["grid-template-rows"] = l.rows.map(track).join(" ");
      if (l.gap !== undefined) css["column-gap"] = dim(l.gap, p);
      if ((l.rowGap ?? l.gap) !== undefined) css["row-gap"] = dim(l.rowGap ?? l.gap, p);
      css["align-items"] = l.align ?? "start";
    } else if (l.direction) {
      css.display = "flex";
      css["flex-direction"] = l.direction;
      if (l.gap !== undefined) css.gap = dim(l.gap, p);
      css["align-items"] = flexAlign(l.align ?? "start");
      if (l.justify) css["justify-content"] = flexAlign(l.justify);
      if (l.wrap) css["flex-wrap"] = "wrap";
    }
    if (l.padding !== undefined) css.padding = shorthand(l.padding, p);
    return css;
  }

  const styleAttr = (css) => esc(Object.entries(css).map(([k, v]) => `${k}: ${v}`).join("; "));
  const assetPath = (v, p) => join(origin(v, p).dir, val(v, p));
  const assetUrl = (v, p) => relative(outDir, assetPath(v, p)).split(sep).join("/");

  function render(node, p, parent, depth = 0) {
    if (node.visible !== undefined && !val(node.visible, p)) return "";
    const pad = "  ".repeat(depth);
    const data = `data-id="${esc(node.id)}"${node.name ? ` title="${esc(node.name)}"` : ""}`;

    if (node.type === "instance") {
      const comp = component(node.component, p);
      // slot content this file wrote is drawn with this file's props; a forwarded slot is already wrapped
      const set = Object.entries(node.props ?? {}).map(([k, v]) => [k, Array.isArray(v) ? slotValue(v, p) : val(v, p)]);
      const props = { ...defaults(comp), ...Object.fromEntries(set) };
      const from = Object.fromEntries(Object.keys(props).map((k) => [k, comp.$project]));
      for (const [k, v] of Object.entries(node.props ?? {})) from[k] = origin(v, p); // a forwarded prop keeps its origin
      withSlotDefaults(comp, withOrigin(props, comp.$project, from));
      const tree = applyVariants(comp, props);
      // the instance's own size/position settings win over the component root's. They're written in this
      // file, so their {props.x} references resolve here, before the component's props take over
      const outer = (v) => (isRef(v) && v.startsWith("{props.") ? val(v, p) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, outer(x)])) : v);
      for (const k of ["width", "height", "minWidth", "maxWidth", "minHeight", "maxHeight", "position", "gridColumn", "gridRow", "opacity", "visible"])
        if (node[k] !== undefined) tree[k] = outer(node[k]);
      return render(tree, props, parent, depth);
    }

    const css = { position: node.position ? undefined : "relative", ...sizing(node, parent, p) };
    if (!css.position) delete css.position;

    if (node.type === "box") {
      Object.assign(css, layoutStyles(node.layout, p), boxStyles(node, p));
      if (!node.layout?.direction) css.display ??= "block";
      // a slot's nodes are laid out by this box, but drawn with the props of the file that wrote them
      const slot = typeof node.children === "string" ? val(node.children, p) : undefined;
      const [nodes, np] = typeof node.children === "string" ? [slot?.nodes ?? [], slot?.props] : [node.children ?? [], p];
      const kids = nodes.map((c) => render(c, np, node, depth + 1)).join("\n");
      return `${pad}<div ${data} style="${styleAttr(css)}">\n${kids}\n${pad}</div>`;
    }
    if (node.type === "text") {
      Object.assign(css, node.style ? typography(node.style, p) : {});
      if (node.color) css.color = color(node.color, p);
      css["white-space"] = "pre-wrap"; // "\n" is a line break; text still wraps
      if (node.textAlign) css["text-align"] = node.textAlign;
      if (node.maxLines) Object.assign(css, { display: "-webkit-box", "-webkit-box-orient": "vertical", "-webkit-line-clamp": node.maxLines, overflow: "hidden" });
      // runs: each drawn with the node's style and color, except what the run replaces (whole)
      const content = Array.isArray(node.text)
        ? node.text.map((run) => {
            if (typeof run === "string") return esc(run);
            const rc = { ...(run.style ? typography(run.style, p) : {}), ...(run.color ? { color: color(run.color, p) } : {}) };
            // a run's style replaces the node's whole: reset what it doesn't set (family and size stay inherited,
            // which matches whenever the typography sets them, as tokens normally do)
            if (run.style) for (const [k, v] of [["font-weight", "normal"], ["line-height", "normal"], ["letter-spacing", "normal"]]) rc[k] ??= v;
            return `<span style="${styleAttr(rc)}">${esc(run.text)}</span>`;
          }).join("")
        : esc(val(node.text, p));
      return `${pad}<div ${data} style="${styleAttr(css)}">${content}</div>`;
    }
    if (node.type === "image") {
      Object.assign(css, boxStyles(node, p), { "object-fit": node.fit ?? "cover", display: "block" });
      return `${pad}<img ${data} src="${esc(assetUrl(node.src, p))}" alt="${esc(node.alt ?? "")}" style="${styleAttr(css)}">`;
    }
    if (node.type === "vector") {
      if (node.fill) css.color = color(node.fill, p); // SVG files use currentColor
      css.display = "block";
      let svg;
      if (node.path) {
        svg = `<svg viewBox="0 0 24 24" width="100%" height="100%"><path d="${esc(node.path)}" fill="${node.fill ? "currentColor" : "none"}"${node.stroke ? ` stroke="${color(node.stroke, p)}" stroke-width="${val(node.strokeWidth ?? 1, p)}"` : ""}/></svg>`;
      } else {
        svg = readFileSync(assetPath(node.src, p), "utf8").trim().replace(/<svg /, '<svg style="width:100%;height:100%;display:block" ');
      }
      return `${pad}<div ${data} style="${styleAttr(css)}">${svg}</div>`;
    }
    throw new Error(`unknown node type ${node.type}`);
  }

  // ---------- page ----------
  const sections = [];
  const own = Object.values(designs).filter((d) => d.$project === projects[0]);
  const top = (d, props) => withOrigin(props, d.$project, {}); // a top-level render: every value is the design's own
  for (const d of own.filter((d) => d.kind === "screen")) {
    sections.push(`<section><h2>Screen · ${esc(d.name)}</h2><div class="frame">\n${render(applyVariants(d, {}), top(d, {}), null)}\n</div></section>`);
  }
  for (const d of own.filter((d) => d.kind === "component")) {
    const base = defaults(d);
    const cases = [["default", base]];
    for (const [k, def] of Object.entries(d.props ?? {})) {
      if (def.type === "enum") for (const v of def.values) if (v !== def.default) cases.push([`${k}=${v}`, { ...base, [k]: v }]);
      if (def.type === "boolean") cases.push([`${k}=${!def.default}`, { ...base, [k]: !def.default }]);
    }
    const cells = cases.map(([label, props]) =>
      `<figure><div class="specimen" style="${d.root.width === "fill" ? "width:320px" : ""}">\n${render(applyVariants(d, props), withSlotDefaults(d, top(d, { ...props })), null)}\n</div><figcaption>${esc(label)}</figcaption></figure>`).join("\n");
    sections.push(`<section><h2>Component · ${esc(d.name)}</h2><div class="sheet">${cells}</div></section>`);
  }

  const html = `<!doctype html>
<html><head><meta charset="utf-8"><title>Design render</title>
<style>
  * { box-sizing: border-box; margin: 0; }
  body { font: 13px/1.4 system-ui, sans-serif; background: #e9ebef; color: #333; padding: 32px; }
  section { margin-bottom: 40px; }
  h2 { font-size: 12px; font-weight: 600; text-transform: uppercase; letter-spacing: .06em; color: #667; margin-bottom: 12px; }
  .frame { display: inline-block; box-shadow: 0 2px 12px rgba(0,0,0,.12); }
  .sheet { display: flex; flex-wrap: wrap; gap: 24px; align-items: flex-start; }
  figure { display: flex; flex-direction: column; gap: 8px; }
  .specimen { background: #fff; padding: 24px; border-radius: 8px; }
  .specimen > * { margin: 0 auto; }
  figcaption { font-size: 12px; color: #667; font-family: ui-monospace, monospace; }
</style></head>
<body>
${sections.join("\n")}
</body></html>
`;
  return html;
}
