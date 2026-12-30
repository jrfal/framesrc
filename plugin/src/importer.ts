// Design files -> Figma. Components become components / component sets, screens become frames.
// Existing nodes (matched by stored design name) are rebuilt in place so instances elsewhere stay linked.
// Library components (framesrc.config.json) are linked from the published Figma library when their file
// records a component key, and otherwise built as local copies on the "Libraries" page.

import type { DesignFile, DNode, ProjectBundle, Dim, Paint, PropDef, Spacing, Radius, TextRun } from "./format";
import { childList } from "./format";
import { getData, setData, isRef, refPath, isPropRef, propName, figmaPropName, markOwn, dtcgColorToRGBA, dtcgDimToPx, parseHex, clone, instanceSlotFrames } from "./util";
import { importTokens, TokenIndex, fontFor, shadowToEffects } from "./tokens";
import { deriveNode, deriveFileProps, setLibraryNames } from "./exporter";
import { findPage, topNodes, pageOf, screenFrames, componentNodes, unsynced, PAGE_COMPONENTS, PAGE_SCREENS, PAGE_LIBRARIES } from "./pages";
import { allDesigns, allTokenFiles, figmaKeyOf, resolveName, type DesignEntry, type ProjectRef } from "./libraries";
import { Log } from "./log";
import { rememberDesign, rememberTokens } from "./baseline";

type Frameish = FrameNode | ComponentNode;
type Pending = { node: SceneNode; field: "characters" | "visible" | "mainComponent" | "slotContentId"; prop: string };

interface Ctx {
  design: DesignFile;
  key: string; // the design's global name ("forms/button", or "ds:forms/button" for a library's)
  project: ProjectRef; // the project the design belongs to: names and asset paths resolve against it
  designs: Map<string, DesignEntry>; // every design, the project's and its libraries', by global name
  props: Record<string, unknown>; // concrete prop values for this variant / instance
  idx: TokenIndex;
  bundle: ProjectBundle;
  log: Log;
  pending: Pending[]; // component property references to wire up once props exist
  positions: { node: SceneNode; parent: Frameish; d: DNode }[];
  snapshots: { node: SceneNode; original: DNode }[];
  registry: Map<string, ComponentNode | ComponentSetNode>;
  fonts: Font[];
  where: string;
}

// ---------------------------------------------------------------- values

// a component name written in the current design -> its global name (unknown aliases stay as written)
const qualify = (name: string, ctx: Ctx) => resolveName(name, ctx.project) ?? name;

function propValue(v: string, ctx: Ctx): unknown {
  return ctx.props[propName(v)];
}
function num(v: Dim | undefined, ctx: Ctx): number {
  if (v === undefined) return 0;
  if (typeof v === "number") return v;
  if (isPropRef(v)) return Number(propValue(v, ctx));
  return dtcgDimToPx(ctx.idx.resolve(v));
}
function variableFor(v: unknown, ctx: Ctx): Variable | undefined {
  return isRef(v) && !isPropRef(v) ? ctx.idx.variables.get(refPath(v)) : undefined;
}
function setNum(node: SceneNode, field: VariableBindableNodeField, v: Dim | undefined, ctx: Ctx) {
  if (v === undefined) return;
  (node as unknown as Record<string, number>)[field] = num(v, ctx);
  const variable = variableFor(v, ctx);
  if (variable) (node as FrameNode).setBoundVariable(field, variable);
}
function solid(v: string, ctx: Ctx): SolidPaint {
  const raw = isPropRef(v) ? String(propValue(v, ctx)) : v;
  const rgba = isRef(raw) ? dtcgColorToRGBA(ctx.idx.resolve(raw)) : parseHex(raw);
  let paint: SolidPaint = { type: "SOLID", color: { r: rgba.r, g: rgba.g, b: rgba.b }, opacity: rgba.a };
  const variable = variableFor(raw, ctx);
  if (variable) paint = figma.variables.setBoundVariableForPaint(paint, "color", variable);
  return paint;
}
function paint(p: Paint, ctx: Ctx): Paint_ {
  if (typeof p === "string") return solid(p, ctx);
  const stops: ColorStop[] = p.stops.map((s) => {
    const c = isRef(s.color) ? dtcgColorToRGBA(ctx.idx.resolve(s.color)) : parseHex(s.color);
    return { position: s.position, color: { r: c.r, g: c.g, b: c.b, a: c.a } };
  });
  if (p.type === "radial-gradient") return { type: "GRADIENT_RADIAL", gradientStops: stops, gradientTransform: [[1, 0, 0], [0, 1, 0]] };
  // CSS angle (0 = to top, clockwise) -> transform mapping node space onto the gradient axis
  const rad = ((p.angle ?? 180) * Math.PI) / 180;
  const dx = Math.sin(rad), dy = -Math.cos(rad);
  return {
    type: "GRADIENT_LINEAR", gradientStops: stops,
    gradientTransform: [[dx, dy, 0.5 - 0.5 * (dx + dy)], [-dy, dx, 0.5 - 0.5 * (-dy + dx)]],
  };
}
type Paint_ = SolidPaint | GradientPaint;
const sides = (s: Spacing): [Dim, Dim, Dim, Dim] =>
  Array.isArray(s) ? (s.length === 2 ? [s[0], s[1], s[0], s[1]] : (s as [Dim, Dim, Dim, Dim])) : [s, s, s, s];

// ---------------------------------------------------------------- node building

async function build(d: DNode, parent: BaseNode & ChildrenMixin, ctx: Ctx, target?: Frameish): Promise<SceneNode | null> {
  // visible bound to a prop: render the value, wire the reference later
  let visible = true;
  if (isPropRef(d.visible)) visible = Boolean(propValue(d.visible, ctx));
  else if (d.visible === false) visible = false;

  let node: SceneNode;
  switch (d.type) {
    case "box": node = target ?? figma.createFrame(); if (!target) parent.appendChild(node); await applyBox(node as Frameish, d, ctx); break;
    case "vector": {
      const frame = await createVector(d, ctx) as FrameNode;
      if (!target) { node = frame; parent.appendChild(node); break; }
      // a component whose root is a vector (an icon): the component is the vector, holding the SVG's shapes
      node = target;
      target.resize(frame.width, frame.height);
      target.fills = [];
      target.clipsContent = false;
      for (const c of [...frame.children]) target.appendChild(c);
      setData(target, "vector", getData(frame, "vector"));
      frame.remove();
      break;
    }
    case "text": case "image":
      if (target) { ctx.log.warn(`${ctx.where}: a component's root must be a box or a vector in Figma; the ${d.type} is built as a box`); node = target; await applyBox(node as Frameish, { ...d, type: "box" } as DNode, ctx); break; }
      if (d.type === "text") { node = figma.createText(); parent.appendChild(node); await applyText(node as TextNode, d, ctx); }
      else { node = figma.createRectangle(); parent.appendChild(node); await applyImage(node as RectangleNode, d, ctx); }
      break;
    case "instance": {
      const inst = await createInstance(d, ctx);
      if (!inst) return null;
      node = inst; parent.appendChild(node); break;
    }
    default: ctx.log.warn(`${ctx.where}: unknown node type ${(d as DNode).type}`); return null;
  }

  node.name = d.name ?? d.id;
  setData(node, "id", d.id);
  markOwn(node);
  node.visible = visible;
  if (isPropRef(d.visible)) ctx.pending.push({ node, field: "visible", prop: propName(d.visible) });
  if (d.opacity !== undefined && "opacity" in node) node.opacity = d.opacity;
  applySizing(node, d.type === "instance" ? withComponentSizing(d, ctx) : d, parent as BaseNode, ctx);
  if (d.position) {
    if (isAutoLayout(parent)) (node as FrameNode).layoutPositioning = "ABSOLUTE";
    ctx.positions.push({ node, parent: parent as Frameish, d });
  }
  if (d.gridColumn && "gridColumnSpan" in node) node.gridColumnSpan = d.gridColumn;
  if (d.gridRow && "gridRowSpan" in node) node.gridRowSpan = d.gridRow;
  ctx.snapshots.push({ node, original: d });

  if (d.type === "box") {
    if (typeof d.children === "string") await buildSlot(node as Frameish, d, ctx);
    else for (const child of d.children ?? []) await build(child, node as Frameish, ctx);
    hugNonLayout(node as Frameish, d);
  }
  return node;
}

// A box that places a slot (SPEC.md §8.4) becomes the component's slot frame. Its default content, which the
// component's file wrote, is built inside it; the SLOT property is wired up once properties exist.
async function buildSlot(frame: Frameish, d: DNode, ctx: Ctx) {
  const prop = propName(d.children as string);
  const def = ctx.design.props?.[prop];
  if (ctx.design.kind !== "component" || def?.type !== "slot") { ctx.log.warn(`${ctx.where}>${d.id}: children "${d.children}" isn't a slot of this component`); return; }
  for (const child of Array.isArray(def.default) ? def.default : []) await build(child, frame, ctx);
  setData(frame, "slot", prop); // so push still writes the slot if Figma doesn't take the binding (exporter.ts)
  if (d.layout?.direction === "grid") {
    ctx.log.warn(`${ctx.where}>${d.id}: Figma can't make a grid frame a slot, so slot "${prop}" is a plain frame here and instances can't fill it in Figma (the file keeps it)`);
    return;
  }
  ctx.pending.push({ node: frame, field: "slotContentId", prop });
}

// Slot content an instance sets is built inside the instance's slot frames. It belongs to the design being
// built (ctx), not to the instance's component: its ids, names, assets and {props.x} resolve there.
// A slot passed on ("{props.x}", in a component) binds the instance's slot frame to this component's own slot,
// so its instances fill it; here it shows this component's default for that slot.
async function fillSlots(inst: InstanceNode, main: ComponentNode, d: DNode, comp: DesignFile, ctx: Ctx) {
  const frames = instanceSlotFrames(inst, main);
  for (const [name, v] of Object.entries(d.props ?? {})) {
    if (comp.props?.[name]?.type !== "slot") continue;
    const frame = frames.get(name)?.frame;
    if (!frame) { ctx.log.warn(`${ctx.where}>${d.id}: "${d.component}" has no slot frame for "${name}" in Figma, so its content isn't shown`); continue; }
    let content: DNode[];
    if (Array.isArray(v)) content = v;
    else {
      const outer = isPropRef(v) ? propName(v) : undefined;
      const def = outer ? ctx.design.props?.[outer] : undefined;
      if (!outer || def?.type !== "slot") { ctx.log.warn(`${ctx.where}>${d.id}: slot "${name}" is set to ${JSON.stringify(v)}, which isn't a slot of this component`); continue; }
      content = Array.isArray(def.default) ? def.default : [];
      ctx.pending.push({ node: frame, field: "slotContentId", prop: outer });
    }
    for (const c of [...frame.children]) c.remove();
    for (const c of content) await build(c, frame, ctx);
  }
}

const SIZING_KEYS = ["width", "height", "minWidth", "maxWidth", "minHeight", "maxHeight"] as const;
// An instance without its own width/height uses the component root's (e.g. a card whose root is "fill"),
// after the variants this instance's props select (a size=small button can hug where the base fills).
// A root size bound to one of the component's props takes this instance's value for it, or the prop's
// default; the result is then applied in this design, where the component's props don't exist.
function withComponentSizing(d: DNode, ctx: Ctx): DNode {
  const name = isPropRef(d.component) ? String(ctx.props[propName(d.component!)]) : d.component;
  const comp = name ? ctx.designs.get(qualify(name, ctx))?.d : undefined;
  if (!comp?.root) return d;
  const props: Record<string, unknown> = { ...defaultsOf(comp) };
  for (const [k, v] of Object.entries(d.props ?? {})) props[k] = isPropRef(v) ? propValue(v as string, ctx) : v;
  const root = applyVariants(comp, props);
  const out: DNode = { ...d };
  for (const k of SIZING_KEYS) {
    if (out[k] !== undefined || root[k] === undefined) continue;
    const v = isPropRef(root[k]) ? props[propName(root[k] as string)] : root[k];
    if (v !== undefined) (out as Record<string, unknown>)[k] = v;
  }
  return out;
}

const isAutoLayout = (n: BaseNode): boolean => "layoutMode" in n && (n as FrameNode).layoutMode !== "NONE";

function applySizing(node: SceneNode, d: DNode, parent: BaseNode, ctx: Ctx) {
  const inAuto = isAutoLayout(parent);
  const selfAuto = isAutoLayout(node) || node.type === "TEXT";
  const isRoot = parent.type === "PAGE" || parent.type === "COMPONENT_SET";
  for (const axis of ["width", "height"] as const) {
    const v = d[axis] ?? "hug";
    const sizingKey = axis === "width" ? "layoutSizingHorizontal" : "layoutSizingVertical";
    const n = node as FrameNode;
    if (v === "fill") {
      if (inAuto && !d.position) { n[sizingKey] = "FILL"; continue; }
      // a component root can't fill anything: give it a working size (the snapshot keeps "fill" in the file)
      if (isRoot || !inAuto) {
        resize(node, axis, axis === "width" ? 320 : Math.max(node.height, 1));
        if (isAutoLayout(node)) n[sizingKey] = "FIXED";
      }
      continue;
    }
    if (v === "hug") {
      if (selfAuto) {
        if (node.type === "TEXT" && !inAuto) node.textAutoResize = axis === "width" ? "WIDTH_AND_HEIGHT" : node.textAutoResize === "WIDTH_AND_HEIGHT" ? "WIDTH_AND_HEIGHT" : "HEIGHT";
        else n[sizingKey] = "HUG";
      }
      continue;
    }
    resize(node, axis, num(v, ctx));
    if (inAuto || isAutoLayout(node)) n[sizingKey] = "FIXED";
    else if (node.type === "TEXT") node.textAutoResize = d.height !== undefined && d.height !== "hug" ? "NONE" : "HEIGHT";
    const variable = variableFor(v, ctx);
    if (variable) n.setBoundVariable(axis, variable);
  }
  for (const k of ["minWidth", "maxWidth", "minHeight", "maxHeight"] as const) {
    if (d[k] !== undefined && (inAuto || isAutoLayout(node))) setNum(node, k, d[k], ctx);
  }
}
function resize(node: SceneNode, axis: "width" | "height", value: number) {
  const n = node as FrameNode;
  // don't touch a size that's already right: Figma can record even that as an override in an instance's slot
  if (Math.abs(n[axis] - Math.max(value, 0.01)) < 0.01) return;
  const w = axis === "width" ? value : n.width, h = axis === "height" ? value : n.height;
  n.resize(Math.max(w, 0.01), Math.max(h, 0.01));
}
// a box without layout that hugs: size to its children's bounds
function hugNonLayout(f: Frameish, d: DNode) {
  if (isAutoLayout(f) || !f.children.length) return;
  const kids = f.children.filter((c) => !getData(c, "absolute"));
  if (!kids.length) return;
  const w = Math.max(...kids.map((c) => c.x + c.width)), h = Math.max(...kids.map((c) => c.y + c.height));
  if ((d.width ?? "hug") === "hug") f.resize(w, f.height);
  if ((d.height ?? "hug") === "hug") f.resize(f.width, h);
}

async function applyBox(f: Frameish, d: DNode, ctx: Ctx) {
  f.fills = [];
  f.strokes = [];
  f.effects = [];
  f.clipsContent = d.clip ?? false;
  const l = d.layout;
  f.layoutMode = !l?.direction ? "NONE" : l.direction === "row" ? "HORIZONTAL" : l.direction === "column" ? "VERTICAL" : "GRID";
  if (l) {
    const [t, r, b, lft] = l.padding !== undefined ? sides(l.padding) : [0, 0, 0, 0];
    if (f.layoutMode !== "NONE") {
      setNum(f, "paddingTop", t, ctx); setNum(f, "paddingRight", r, ctx);
      setNum(f, "paddingBottom", b, ctx); setNum(f, "paddingLeft", lft, ctx);
    }
    if (f.layoutMode === "HORIZONTAL" || f.layoutMode === "VERTICAL") {
      setNum(f, "itemSpacing", l.gap ?? 0, ctx);
      f.primaryAxisAlignItems = ({ start: "MIN", center: "CENTER", end: "MAX", "space-between": "SPACE_BETWEEN" } as const)[l.justify ?? "start"];
      f.counterAxisAlignItems = ({ start: "MIN", center: "CENTER", end: "MAX", baseline: "BASELINE", stretch: "MIN" } as const)[l.align ?? "start"];
      if (l.wrap && f.layoutMode === "HORIZONTAL") { f.layoutWrap = "WRAP"; setNum(f, "counterAxisSpacing", l.gap ?? 0, ctx); }
      else if (f.layoutMode === "HORIZONTAL") f.layoutWrap = "NO_WRAP";
    }
    if (f.layoutMode === "GRID") {
      f.gridItemsPositioning = "ROW_AUTO_FLOW";
      const cols = l.columns ?? ["1fr"];
      f.gridColumnCount = cols.length;
      if (l.rows) f.gridRowCount = l.rows.length; else f.gridAutoTracks = "ROWS";
      const setTracks = (tracks: GridTrackSize[], spec: (number | string)[]) => spec.forEach((s, i) => {
        if (!tracks[i]) return;
        if (typeof s === "number") { tracks[i].type = "FIXED"; tracks[i].value = s; }
        else if (s === "auto") tracks[i].type = "HUG";
        else { tracks[i].type = "FLEX"; tracks[i].value = parseFloat(s); }
      });
      setTracks(f.gridColumnSizes, cols);
      if (l.rows) setTracks(f.gridRowSizes, l.rows);
      setNum(f, "gridColumnGap", l.gap ?? 0, ctx);
      setNum(f, "gridRowGap", l.rowGap ?? l.gap ?? 0, ctx);
    }
  }
  if (d.fill !== undefined) f.fills = [paint(d.fill, ctx)];
  applyBorder(f, d, ctx);
  applyRadius(f, d.radius, ctx);
  await applyShadow(f, d, ctx);
}

function applyBorder(n: Frameish | RectangleNode, d: DNode, ctx: Ctx) {
  const b = d.border;
  if (!b) return;
  n.strokes = [solid(b.color, ctx)];
  n.strokeAlign = ({ inside: "INSIDE", center: "CENTER", outside: "OUTSIDE" } as const)[b.placement ?? "inside"];
  n.dashPattern = b.style === "dashed" ? [4, 4] : [];
  if (Array.isArray(b.width)) {
    const [t, r, bo, l] = sides(b.width);
    setNum(n, "strokeTopWeight", t, ctx); setNum(n, "strokeRightWeight", r, ctx);
    setNum(n, "strokeBottomWeight", bo, ctx); setNum(n, "strokeLeftWeight", l, ctx);
  } else setNum(n, "strokeWeight", b.width, ctx);
}
function applyRadius(n: Frameish | RectangleNode, r: Radius | undefined, ctx: Ctx) {
  if (r === undefined) return;
  if (Array.isArray(r)) {
    setNum(n, "topLeftRadius", r[0], ctx); setNum(n, "topRightRadius", r[1], ctx);
    setNum(n, "bottomRightRadius", r[2], ctx); setNum(n, "bottomLeftRadius", r[3], ctx);
  } else setNum(n, "cornerRadius", r, ctx);
}
async function applyShadow(n: Frameish | RectangleNode, d: DNode, ctx: Ctx) {
  if (d.shadow === undefined) return;
  if (typeof d.shadow === "string") {
    const style = ctx.idx.effectStyles.get(refPath(d.shadow));
    if (style) { await n.setEffectStyleIdAsync(style.id); return; }
    n.effects = shadowToEffects(ctx.idx.resolve(d.shadow), dtcgColorToRGBA);
    return;
  }
  const resolved = d.shadow.map((s) => Object.fromEntries(Object.entries(s).map(([k, v]) => [k, isRef(v) ? ctx.idx.resolve(v) : v])));
  n.effects = shadowToEffects(resolved, dtcgColorToRGBA);
}

// a typography value -> a text style to apply, or the font for inline values (loaded either way)
async function typographyOf(v: DNode["style"], ctx: Ctx): Promise<{ style?: TextStyle; font: FontName }> {
  const style = typeof v === "string" ? ctx.idx.textStyles.get(refPath(v)) : undefined;
  let font: FontName;
  if (style) font = style.fontName;
  else {
    const raw = typeof v === "string" ? (ctx.idx.resolve(v) as Record<string, unknown>) : (v ?? {});
    const resolved = Object.fromEntries(Object.entries(raw).map(([k, x]) => [k, isRef(x) ? ctx.idx.resolve(x) : x]));
    font = fontFor(resolved, ctx.fonts);
  }
  await figma.loadFontAsync(font);
  return { style, font };
}

async function applyText(t: TextNode, d: DNode, ctx: Ctx) {
  const { style, font } = await typographyOf(d.style, ctx);
  t.fontName = font;
  const runs = Array.isArray(d.text) ? d.text : undefined;
  const text = runs ? runs.map((r) => (typeof r === "string" ? r : r.text)).join("") : isPropRef(d.text) ? String(propValue(d.text as string, ctx) ?? "") : (d.text as string | undefined) ?? "";
  t.characters = text;
  if (isPropRef(d.text)) ctx.pending.push({ node: t, field: "characters", prop: propName(d.text as string) });
  if (style) await t.setTextStyleIdAsync(style.id);
  else if (d.style && typeof d.style === "object") {
    const s = d.style;
    if (s.fontSize !== undefined) setNumText(t, "fontSize", s.fontSize, ctx);
    if (typeof s.lineHeight === "number") t.lineHeight = { unit: "PERCENT", value: s.lineHeight * 100 };
    if (s.letterSpacing !== undefined) t.letterSpacing = { unit: "PIXELS", value: num(s.letterSpacing, ctx) };
  }
  t.fills = d.color ? [solid(d.color, ctx)] : [];
  if (runs) await applyRuns(t, runs, ctx);
  t.textAlignHorizontal = ({ start: "LEFT", center: "CENTER", end: "RIGHT" } as const)[d.textAlign ?? "start"];
  if (d.maxLines) { t.textTruncation = "ENDING"; t.maxLines = d.maxLines; }
}
// rich text: each run's style and color go on its range, over the node's (each replaces the node's whole)
async function applyRuns(t: TextNode, runs: TextRun[], ctx: Ctx) {
  let start = 0;
  for (const run of runs) {
    const text = typeof run === "string" ? run : run.text;
    const end = start + text.length;
    if (typeof run !== "string" && end > start) {
      if (run.style) {
        const { style, font } = await typographyOf(run.style, ctx);
        if (style) await t.setRangeTextStyleIdAsync(start, end, style.id);
        else {
          t.setRangeFontName(start, end, font);
          const s = typeof run.style === "object" ? run.style : {};
          if (s.fontSize !== undefined) t.setRangeFontSize(start, end, num(s.fontSize, ctx));
          if (typeof s.lineHeight === "number") t.setRangeLineHeight(start, end, { unit: "PERCENT", value: s.lineHeight * 100 });
          t.setRangeLetterSpacing(start, end, { unit: "PIXELS", value: s.letterSpacing !== undefined ? num(s.letterSpacing, ctx) : 0 });
        }
      }
      if (run.color) t.setRangeFills(start, end, [solid(run.color, ctx)]);
    }
    start = end;
  }
}
function setNumText(t: TextNode, field: "fontSize", v: Dim, ctx: Ctx) {
  t[field] = num(v, ctx);
  const variable = variableFor(v, ctx);
  if (variable) t.setBoundVariable(field, variable);
}

async function applyImage(r: RectangleNode, d: DNode, ctx: Ctx) {
  const src = isPropRef(d.src) ? String(propValue(d.src, ctx)) : d.src!;
  const b64 = ctx.project.files.assets[src];
  r.fills = [];
  if (!b64) {
    ctx.log.warn(`${ctx.where}>${d.id}: image "${src}" not found; using a placeholder`);
    r.fills = [{ type: "SOLID", color: { r: 0.85, g: 0.86, b: 0.88 } }];
  } else {
    const img = figma.createImage(figma.base64Decode(b64));
    const scaleMode = ({ cover: "FILL", contain: "FIT", fill: "CROP" } as const)[d.fit ?? "cover"];
    r.fills = [{ type: "IMAGE", imageHash: img.hash, scaleMode }];
  }
  setData(r, "image", { src, hash: b64 ? r.fills.length && (r.fills as ImagePaint[])[0].imageHash : null });
  applyBorder(r, d, ctx);
  applyRadius(r, d.radius, ctx);
  await applyShadow(r, d, ctx);
}

async function createVector(d: DNode, ctx: Ctx): Promise<SceneNode> {
  let svg: string;
  if (d.path) svg = `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24"><path d="${d.path}" fill="${d.fill ? "currentColor" : "none"}"${d.stroke ? ` stroke="currentColor"` : ""}/></svg>`;
  else {
    const src = isPropRef(d.src) ? String(propValue(d.src, ctx)) : d.src!;
    const b64 = ctx.project.files.assets[src];
    if (!b64) {
      ctx.log.warn(`${ctx.where}>${d.id}: vector "${src}" not found; using a placeholder`);
      svg = `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16"><rect width="16" height="16" fill="#ccc"/></svg>`;
    } else svg = decodeUtf8(figma.base64Decode(b64));
  }
  const frame = figma.createNodeFromSvg(svg);
  frame.fills = [];
  frame.clipsContent = false;
  // recolor: SVG "currentColor" -> the node's fill / stroke color (bound to the token variable if any)
  const fillPaint = d.fill && typeof d.fill === "string" ? solid(d.fill, ctx) : undefined;
  const strokePaint = d.stroke ? solid(d.stroke, ctx) : fillPaint;
  for (const v of frame.findAll(() => true)) {
    const g = v as GeometryMixin;
    if (fillPaint && Array.isArray(g.fills) && g.fills.some((p: Paint_x) => p.type === "SOLID")) g.fills = [fillPaint];
    if (strokePaint && Array.isArray(g.strokes) && g.strokes.some((p: Paint_x) => p.type === "SOLID")) g.strokes = [strokePaint];
  }
  if (d.strokeWidth !== undefined) for (const v of frame.findAll(() => true)) if ("strokeWeight" in v && (v as GeometryMixin).strokes.length) (v as VectorNode).strokeWeight = num(d.strokeWidth, ctx);
  // the SVG's shapes scale with the node, so a 24x24 path drawn at 20x20 (or an instance resized) shows whole
  for (const c of frame.children) if ("constraints" in c) (c as VectorNode).constraints = { horizontal: "SCALE", vertical: "SCALE" };
  setData(frame, "vector", { src: d.src ?? null, path: d.path ?? null });
  return frame;
}
type Paint_x = { type: string };
function decodeUtf8(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  try { return decodeURIComponent(escape(s)); } catch { return s; }
}

// The variant of `set` to swap in through property `base` of an instance of `comp`: the one with the variant props
// the component file gives the swapped instance, for this instance's props (an icon's tone=inverse in a primary
// button). Figma doesn't keep the old variant's properties on a swap, so without this every swap would show the
// set's default variant. Read from the file, not from Figma's layers, so it doesn't depend on what Figma reports.
function swapVariant(set: ComponentSetNode, comp: DesignFile, props: Record<string, unknown>, base: string): ComponentNode {
  const nodes: DNode[] = [];
  const walk = (n: DNode) => { nodes.push(n); childList(n).forEach(walk); };
  walk(applyVariants(comp, props));
  const swapped = nodes.find((n) => n.type === "instance" && n.component === `{props.${base}}`);
  const want: Record<string, string> = {};
  for (const [k, v] of Object.entries(swapped?.props ?? {})) want[k] = String(isPropRef(v) ? props[propName(v as string)] : v);
  const variants = set.children.filter((c): c is ComponentNode => c.type === "COMPONENT");
  const matches = (c: ComponentNode) => Object.entries(c.variantProperties ?? {}).every(([k, v]) => !(figmaPropName(k) in want) || want[figmaPropName(k)] === v);
  return variants.find(matches) ?? set.defaultVariant;
}

async function createInstance(d: DNode, ctx: Ctx): Promise<InstanceNode | null> {
  const swap = isPropRef(d.component) ? propName(d.component!) : undefined;
  const name = swap ? String(ctx.props[swap]) : d.component!;
  const target = ctx.registry.get(qualify(name, ctx));
  if (!target) { ctx.log.warn(`${ctx.where}>${d.id}: component "${name}" not found`); return null; }
  const comp = ctx.designs.get(qualify(name, ctx))!.d;
  const props: Record<string, unknown> = { ...defaultsOf(comp) };
  for (const [k, v] of Object.entries(d.props ?? {})) props[k] = isPropRef(v) ? propValue(v as string, ctx) : v;

  const main = target.type === "COMPONENT_SET" ? pickVariant(target, comp, props) : target;
  const inst = main.createInstance();
  // non-variant props
  const set: Record<string, string | boolean> = {};
  for (const [key, def] of Object.entries(inst.componentProperties)) {
    const base = figmaPropName(key);
    if (def.type === "VARIANT" || !(base in props)) continue;
    const pdef = comp.props?.[base];
    if (def.type === "INSTANCE_SWAP") {
      // defaults are the component property's own; a value set here is written in this design's project
      if (!(base in (d.props ?? {}))) continue;
      const t = ctx.registry.get(qualify(String(props[base]), ctx));
      if (t) set[key] = (t.type === "COMPONENT_SET" ? swapVariant(t, comp, props, base) : t).id;
    } else if (def.type === "BOOLEAN") set[key] = Boolean(props[base]);
    else if (def.type === "TEXT" && pdef) set[key] = String(props[base]);
  }
  if (Object.keys(set).length) inst.setProperties(set);
  // say so if Figma shows another component than the one a swap asked for (not seen yet; see swapVariant)
  for (const [key, id] of Object.entries(set)) {
    if (inst.componentProperties[key]?.type !== "INSTANCE_SWAP") continue;
    const bound = inst.findAll((n) => n.type === "INSTANCE" && n.componentPropertyReferences?.mainComponent === key)[0] as InstanceNode | undefined;
    const shown = bound ? await bound.getMainComponentAsync() : null;
    if (bound && shown?.id !== id) ctx.log.info(`${ctx.where}>${d.id}: swapped "${figmaPropName(key)}" to ${id}, but Figma shows ${shown ? `"${shown.parent?.type === "COMPONENT_SET" ? `${shown.parent.name} ` : ""}${shown.name}" (${shown.id})` : "nothing"}`);
  }
  await fillSlots(inst, main, d, comp, ctx);
  if (swap) ctx.pending.push({ node: inst, field: "mainComponent", prop: swap });
  return inst;
}

const e2where = (ctx: Ctx, n: SceneNode) => `${ctx.where}>${getData<string>(n, "id") ?? n.name}`;

// ---------------------------------------------------------------- components

const defaultsOf = (d: DesignFile) => Object.fromEntries(Object.entries(d.props ?? {}).map(([k, p]) => [k, p.default]));
// props that become Figma variant properties: enums, and booleans that drive variant patches
export function variantProps(d: DesignFile): string[] {
  const drivers = new Set(Object.keys(d.variants ?? {}).flatMap((k) => k.split(",").map((c) => c.split("=")[0])));
  return Object.entries(d.props ?? {}).filter(([k, p]) => p.type === "enum" || (p.type === "boolean" && drivers.has(k))).map(([k]) => k);
}
const optionsOf = (p: PropDef) => (p.type === "enum" ? p.values! : ["true", "false"]);
export const variantName = (combo: Record<string, string>) => Object.entries(combo).map(([k, v]) => `${k}=${v}`).join(", ");
function combos(d: DesignFile): Record<string, string>[] {
  let out: Record<string, string>[] = [{}];
  for (const k of variantProps(d)) out = out.flatMap((c) => optionsOf(d.props![k]).map((v) => ({ ...c, [k]: v })));
  return out;
}
function pickVariant(set: ComponentSetNode, d: DesignFile, props: Record<string, unknown>): ComponentNode {
  const combo = Object.fromEntries(variantProps(d).map((k) => [k, String(props[k])]));
  return (set.children.find((c) => isVariant(c, combo)) as ComponentNode) ?? set.defaultVariant;
}
// whether a variant is this combination of prop values. Its Figma property names may differ from the file's
// prop names ("Show image" for showImage) when the component was made in Figma: they match through figmaPropName.
function isVariant(c: SceneNode, combo: Record<string, string>): boolean {
  const vp = c.type === "COMPONENT" ? c.variantProperties ?? {} : {};
  const entries = Object.entries(vp);
  return entries.length === Object.keys(combo).length && entries.every(([k, v]) => combo[figmaPropName(k)] === v);
}
// base tree with the matching variant patches applied (same rules as the renderer)
export function applyVariants(d: DesignFile, props: Record<string, unknown>): DNode {
  const tree = clone(d.root);
  const byId = new Map<string, DNode>();
  const index = (n: DNode) => { byId.set(n.id, n); childList(n).forEach(index); };
  index(tree);
  for (const [key, patch] of Object.entries(d.variants ?? {})) {
    const match = key.split(",").every((c) => { const [k, v] = c.split("="); return String(props[k]) === v; });
    if (match) for (const [id, changes] of Object.entries(patch)) Object.assign(byId.get(id) ?? {}, changes);
  }
  return tree;
}

type BaseCtx = Omit<Ctx, "design" | "key" | "project" | "props" | "pending" | "positions" | "snapshots" | "where">;

// existing: the component already in the file, rebuilt in place (default: the one on `page`)
async function buildComponent(e: DesignEntry, page: PageNode, ctx0: BaseCtx, existing = topNodes(page).find((n) => getData(n, "design") === e.key) as ComponentNode | ComponentSetNode | undefined) {
  const d = e.d;
  const hasVariants = variantProps(d).length > 0;
  const ctx: Ctx = { ...ctx0, design: d, key: e.key, project: e.project, props: {}, pending: [], positions: [], snapshots: [], where: e.key };
  let top: ComponentNode | ComponentSetNode;

  if (!hasVariants) {
    let comp = existing?.type === "COMPONENT" ? existing : undefined;
    if (existing && !comp) { ctx.log.warn(`${d.name}: no longer has variants; recreating (instances of the old set are detached)`); existing.remove(); }
    const isNew = !comp;
    comp ??= figma.createComponent();
    if (isNew) page.appendChild(comp);
    for (const c of [...comp.children]) c.remove();
    ctx.props = defaultsOf(d);
    await build(d.root, page, ctx, comp);
    top = comp;
  } else {
    let set = existing?.type === "COMPONENT_SET" ? existing : undefined;
    if (existing && !set) { ctx.log.warn(`${d.name}: now has variants; recreating as a component set`); existing.remove(); }
    const made: ComponentNode[] = [];
    const keep = new Set<SceneNode>();
    // a new variant is named with the set's own property names where it has them ("Show image" for showImage)
    const figmaNames = new Map(Object.entries(set?.componentPropertyDefinitions ?? {}).filter(([, v]) => v.type === "VARIANT").map(([k]) => [figmaPropName(k), k]));
    for (const combo of combos(d)) {
      const name = variantName(Object.fromEntries(Object.entries(combo).map(([k, v]) => [figmaNames.get(k) ?? k, v])));
      let comp = set?.children.find((c) => isVariant(c, combo)) as ComponentNode | undefined;
      const kept = comp?.name; // an existing variant keeps its name, so Figma's property names stay as they are
      if (!comp) { comp = figma.createComponent(); (set ?? page).appendChild(comp); made.push(comp); }
      keep.add(comp);
      for (const c of [...comp.children]) c.remove();
      ctx.props = { ...defaultsOf(d), ...combo };
      for (const [k, v] of Object.entries(combo)) if (d.props![k].type === "boolean") ctx.props[k] = v === "true";
      ctx.where = `${e.key} [${name}]`;
      await build(applyVariants(d, ctx.props), page, ctx, comp);
      comp.name = kept ?? name;
    }
    if (!set) set = figma.combineAsVariants(made, page);
    if (set) for (const c of [...set.children]) if (!keep.has(c)) c.remove();
    // default variant first (Figma treats the first child as default)
    const defaultCombo = Object.fromEntries(variantProps(d).map((k) => [k, String(d.props![k].default)]));
    const def = set.children.find((c) => isVariant(c, defaultCombo));
    if (def) set.insertChild(0, def);
    set.layoutMode = "HORIZONTAL";
    set.itemSpacing = 24;
    set.paddingTop = set.paddingBottom = set.paddingLeft = set.paddingRight = 24;
    set.layoutSizingHorizontal = "HUG";
    set.layoutSizingVertical = "HUG";
    set.counterAxisAlignItems = "MIN";
    set.name = e.key;
    top = set;
  }
  top.name = e.key;
  top.description = d.description ?? "";

  // non-variant component properties (reuse existing keys so instances keep their overrides)
  const vprops = new Set(variantProps(d));
  const keys = new Map<string, string>();
  const defs = top.componentPropertyDefinitions;
  const figmaType = (p: PropDef): ComponentPropertyType | null =>
    p.type === "string" ? "TEXT" : p.type === "boolean" ? "BOOLEAN" : p.type === "component" ? "INSTANCE_SWAP" : p.type === "slot" ? "SLOT" : null;
  for (const [key, def] of Object.entries(defs)) {
    const base = figmaPropName(key);
    const p = d.props?.[base];
    if (def.type === "VARIANT") continue;
    if (!p || vprops.has(base) || figmaType(p) !== def.type) top.deleteComponentProperty(key);
    else keys.set(base, key);
  }
  for (const [name, p] of Object.entries(d.props ?? {})) {
    if (vprops.has(name)) continue;
    const type = figmaType(p);
    if (!type) { if (p.type === "number") ctx.log.info(`${d.name}: number prop "${name}" kept in the file only (Figma has no number props)`); continue; }
    let def: string | boolean = p.type === "boolean" ? Boolean(p.default) : p.type === "slot" ? "" : String(p.default ?? "");
    const opts: ComponentPropertyOptions = {};
    if (p.type === "slot") {
      // a slot's default is the content of its frame; allowed becomes preferred values
      if (p.description) opts.description = p.description;
      const preferred = (p.allowed ?? []).map((n) => ctx.registry.get(qualify(n, ctx))).filter(Boolean) as (ComponentNode | ComponentSetNode)[];
      if (preferred.length) opts.preferredValues = preferred.map((c) => ({ type: c.type === "COMPONENT_SET" ? "COMPONENT_SET" : "COMPONENT", key: c.key }));
      const existingKey = keys.get(name);
      keys.set(name, existingKey ? top.editComponentProperty(existingKey, { ...opts }) : top.addComponentProperty(name, type, def, opts));
      continue;
    }
    if (p.type === "component") {
      const t = ctx.registry.get(qualify(String(p.default), ctx));
      if (!t) { ctx.log.warn(`${d.name}: default component "${p.default}" for prop "${name}" not found`); continue; }
      def = (t.type === "COMPONENT_SET" ? t.defaultVariant : t).id;
      const preferred = (p.allowed ?? []).map((n) => ctx.registry.get(qualify(n, ctx))).filter(Boolean) as (ComponentNode | ComponentSetNode)[];
      if (preferred.length) opts.preferredValues = preferred.map((c) => ({ type: c.type === "COMPONENT_SET" ? "COMPONENT_SET" : "COMPONENT", key: c.key }));
    }
    const existingKey = keys.get(name);
    if (existingKey) keys.set(name, top.editComponentProperty(existingKey, { defaultValue: def, ...(opts.preferredValues ? { preferredValues: opts.preferredValues } : {}) }));
    else keys.set(name, top.addComponentProperty(name, type, def, opts));
  }
  for (const pnd of ctx.pending) {
    const key = keys.get(pnd.prop);
    if (!key) continue; // variant props and number props are resolved statically
    try {
      pnd.node.componentPropertyReferences = { ...(pnd.node.componentPropertyReferences ?? {}), [pnd.field]: key };
    } catch (e) {
      ctx.log.warn(`${e2where(ctx, pnd.node)}: couldn't bind ${pnd.field} to "${pnd.prop}" (${(e as Error).message})`);
    }
  }

  await finishDesign(top, d, ctx);
  return top;
}

// a screen is rebuilt in its linked frame, wherever that is; a new one goes on `page`
async function buildScreen(e: DesignEntry, existing: FrameNode | undefined, page: PageNode, ctx0: BaseCtx) {
  const d = e.d;
  const ctx: Ctx = { ...ctx0, design: d, key: e.key, project: e.project, props: {}, pending: [], positions: [], snapshots: [], where: e.key };
  let frame = existing;
  if (!frame) { frame = figma.createFrame(); page.appendChild(frame); }
  for (const c of [...frame.children]) c.remove();
  await build(d.root, page, ctx, frame);
  frame.name = d.name;
  await finishDesign(frame, d, ctx);
  return frame;
}

// absolute positions (need final parent sizes), then snapshots for clean round trips
async function finishDesign(top: SceneNode, d: DesignFile, ctx: Ctx) {
  for (const { node, parent, d: dn } of ctx.positions) {
    const p = dn.position!;
    const w = node.width, h = node.height, pw = parent.width, ph = parent.height;
    const x = p.left !== undefined ? num(p.left, ctx) : p.right !== undefined ? pw - num(p.right, ctx) - w : 0;
    const y = p.top !== undefined ? num(p.top, ctx) : p.bottom !== undefined ? ph - num(p.bottom, ctx) - h : 0;
    node.x = x; node.y = y;
    const axis = (a?: Dim, b?: Dim): ConstraintType => (a !== undefined && b !== undefined ? "STRETCH" : b !== undefined ? "MAX" : "MIN");
    if ("constraints" in node) node.constraints = { horizontal: axis(p.left, p.right), vertical: axis(p.top, p.bottom) };
    setData(node, "absolute", true);
  }
  setData(top, "design", ctx.key);
  setData(top, "kind", d.kind);
  const { root: _r, variants: _v, props: _p, ...fileMeta } = d;
  setData(top, "file", fileMeta);
  if (top.type === "COMPONENT" || top.type === "COMPONENT_SET") setData(top, "snapProps", { original: d.props ?? {}, derived: await deriveFileProps(top) });
  for (const { node, original } of ctx.snapshots) {
    const { children: _c, ...rest } = original;
    const derived = await deriveNode(node, { snapshot: false });
    if (node === top || node.parent?.type === "COMPONENT_SET") delete derived.name;
    setData(node, "snap", { original: rest, keys: Object.keys(original), derived });
  }
}

// ---------------------------------------------------------------- entry

// global names of the components a design uses: instances, swap values set on instances, swap defaults and allowed lists
function depsOf(e: DesignEntry, designs: Map<string, DesignEntry>): Set<string> {
  const out = new Set<string>();
  const add = (name: unknown) => {
    if (typeof name !== "string" || isPropRef(name)) return;
    const key = resolveName(name, e.project);
    if (key && designs.get(key)?.d.kind === "component") out.add(key);
  };
  // slot content and slot defaults use components too
  const walk = (n: DNode) => {
    if (n.type === "instance") for (const v of [n.component, ...Object.values(n.props ?? {})]) Array.isArray(v) ? v.forEach(walk) : add(v);
    childList(n).forEach(walk);
  };
  walk(e.d.root);
  for (const p of Object.values(e.d.props ?? {})) if (p.type === "slot" && Array.isArray(p.default)) p.default.forEach(walk);
  for (const patch of Object.values(e.d.variants ?? {})) for (const n of Object.values(patch)) Object.values((n as DNode).props ?? {}).forEach(add);
  for (const p of Object.values(e.d.props ?? {})) if (p.type === "component") { add(p.default); (p.allowed ?? []).forEach(add); }
  return out;
}

// dependencies first
function order(entries: DesignEntry[], designs: Map<string, DesignEntry>, log: Log): DesignEntry[] {
  const keys = new Set(entries.map((e) => e.key));
  const done = new Set<string>(), active = new Set<string>(), out: DesignEntry[] = [];
  const visit = (e: DesignEntry) => {
    if (done.has(e.key)) return;
    if (active.has(e.key)) { log.warn(`instance cycle at ${e.key}`); return; }
    active.add(e.key);
    for (const k of depsOf(e, designs)) if (keys.has(k)) visit(designs.get(k)!);
    active.delete(e.key); done.add(e.key); out.push(e);
  };
  entries.forEach(visit);
  return out;
}

// library components the project's designs use, directly or through other library components
function neededLibraryComponents(own: DesignEntry[], designs: Map<string, DesignEntry>): DesignEntry[] {
  const seen = new Set<string>();
  const queue = own.flatMap((e) => [...depsOf(e, designs)]);
  while (queue.length) {
    const k = queue.pop()!;
    const e = designs.get(k)!;
    if (seen.has(k) || !e.project.key) continue;
    seen.add(k);
    queue.push(...depsOf(e, designs));
  }
  return [...seen].map((k) => designs.get(k)!);
}

async function getPage(name: string): Promise<PageNode> {
  let page = await findPage(name);
  if (!page) { page = figma.createPage(); page.name = name; }
  setData(page, "page", name);
  await page.loadAsync();
  return page;
}

function placeNew(page: PageNode, node: SceneNode, axis: "x" | "y") {
  if (getData(node, "placed")) return;
  const others = page.children.filter((c) => c !== node);
  const end = others.length ? Math.max(...others.map((c) => (axis === "y" ? c.y + c.height : c.x + c.width))) + 120 : 0;
  if (axis === "y") { node.x = 0; node.y = end; } else { node.x = end; node.y = 0; }
  setData(node, "placed", true);
}

// Link a library component from the published Figma library, using the key its file records.
async function linkLibraryComponent(e: DesignEntry, log: Log): Promise<ComponentNode | ComponentSetNode | undefined> {
  const key = figmaKeyOf(e.d);
  if (!key) { log.info(`${e.key}: no Figma key in the library file (publish the library and push from its Figma file); using a local copy`); return undefined; }
  try {
    return variantProps(e.d).length ? await figma.importComponentSetByKeyAsync(key) : await figma.importComponentByKeyAsync(key);
  } catch (err) {
    log.warn(`${e.key}: couldn't import from the Figma library (${(err as Error).message}); using a local copy. Is the library published and enabled in this file?`);
    return undefined;
  }
}

export async function importProject(bundle: ProjectBundle, log: Log) {
  const designs = allDesigns(bundle);
  setLibraryNames(bundle);
  const idx = await importTokens(allTokenFiles(bundle), log);
  rememberTokens(bundle.tokens);
  const pathOf = new Map(Object.entries(bundle.designs).map(([p, d]) => [d.name, p]));
  const fonts = await figma.listAvailableFontsAsync();
  const registry = new Map<string, ComponentNode | ComponentSetNode>();
  const base: BaseCtx = { idx, bundle, log, registry, fonts, designs };

  const own = [...designs.values()].filter((e) => !e.project.key);
  const compPage = await getPage(PAGE_COMPONENTS);

  // library components: linked from the Figma library, or copied (never pushed back: the page isn't exported)
  const copies = new Set<string>();
  let linked = 0;
  for (const e of order(neededLibraryComponents(own, designs), designs, log)) {
    try {
      const node = await linkLibraryComponent(e, log);
      if (node) { registry.set(e.key, node); linked++; continue; }
      const libPage = await getPage(PAGE_LIBRARIES);
      const copy = await buildComponent(e, libPage, base);
      setData(copy, "library", true);
      registry.set(e.key, copy);
      copies.add(e.key);
      placeNew(libPage, copy, "y");
    } catch (err) { log.error(`${e.key}: ${(err as Error).message}`); }
  }
  // drop copies nothing uses any more (e.g. the library has been published since)
  const libPage = await findPage(PAGE_LIBRARIES);
  if (libPage) {
    await libPage.loadAsync();
    for (const n of topNodes(libPage)) if (getData(n, "library") && !copies.has(getData<string>(n, "design") ?? "")) n.remove();
  }

  // older pulls built a component's vector root next to the component instead of into it: remove those leftovers
  // (a frame with vector data that is no design's, at the top of the Components page)
  await compPage.loadAsync();
  const loose = topNodes(compPage).filter((n) => n.type === "FRAME" && getData(n, "vector") && !getData(n, "design"));
  if (loose.length) { for (const n of loose) n.remove(); log.info(`removed ${loose.length} loose vector frames an older pull left on the ${compPage.name} page`); }

  // own components: rebuilt where they are (the Components page, or another page push found them on); new ones go on the Components page
  const comps = new Map((await componentNodes()).map((c) => [getData<string>(c, "design") ?? "", c]));
  for (const e of order(own.filter((x) => x.d.kind === "component"), designs, log)) {
    try {
      const existing = comps.get(e.key);
      const node = await buildComponent(e, existing ? pageOf(existing) : compPage, base, existing);
      registry.set(e.key, node);
      if (!existing) placeNew(compPage, node, "y");
      rememberDesign(node, pathOf.get(e.d.name)!, e.d);
    } catch (err) { log.error(`${e.key}: ${(err as Error).message}`); }
  }
  // screens: rebuilt in their linked frames on any page; new ones go on the Screens page, unless this file stopped syncing them
  const frames = new Map((await screenFrames()).map((f) => [getData<string>(f, "design")!, f]));
  const off = new Set(unsynced());
  let screenPage: PageNode | undefined;
  const skipped: string[] = [];
  for (const e of own.filter((x) => x.d.kind === "screen")) {
    const existing = frames.get(e.d.name);
    if (!existing && off.has(e.d.name)) { skipped.push(e.d.name); continue; }
    try {
      const page = existing ? pageOf(existing) : (screenPage ??= await getPage(PAGE_SCREENS));
      const node = await buildScreen(e, existing, page, base);
      placeNew(page, node, "x");
      rememberDesign(node, pathOf.get(e.d.name)!, e.d);
    }
    catch (err) { log.error(`${e.key}: ${(err as Error).message}`); }
  }
  if (skipped.length) log.info(`not pulled, since this file stopped syncing them: ${skipped.join(", ")}. To sync one again, select a frame with its name and use Sync selected frames, then pull`);
  const libs = linked + copies.size ? `, ${linked} library components linked, ${copies.size} copied` : "";
  log.info(`imported ${idx.variables.size} variables, ${idx.textStyles.size + idx.effectStyles.size} styles, ${own.length} designs${libs}`);
}
