// Figma -> design files. Each node is "derived" from Figma, then overlaid with the snapshot taken at
// import: properties that haven't changed since import keep their original spelling from the file.

import type { DesignFile, DNode, PropDef, ProjectBundle, FileChanges, Dim } from "./format";
import { NODE_KEY_ORDER, DEFAULTS, LAYOUT_DEFAULTS, BORDER_DEFAULTS, childList } from "./format";
import { getData, setData, toHex, deepEqual, clone, slug, round2, styleNameToWeight, figmaNameToToken, figmaPropName, ownData, markOwn, slotFrames, slotNameOf, slotKeysOf, slotKeyOf, instanceSlotFrames } from "./util";
import { exportTokens } from "./tokens";
import { Log } from "./log";
import { allDesigns, figmaKeyOf } from "./libraries";
import { componentNodes, pageOf, screenFrames, unsynced } from "./pages";

export { PAGE_COMPONENTS, PAGE_SCREENS, PAGE_LIBRARIES, topNodes, findPage } from "./pages";

// Figma component key -> global design name, for components linked from a published library. Remote
// components can't hold this plugin's data, so their names come from the keys recorded in library files.
const libraryNames = new Map<string, string>();
export function setLibraryNames(bundle: ProjectBundle) {
  libraryNames.clear();
  for (const e of allDesigns(bundle).values()) {
    const key = e.project.key ? figmaKeyOf(e.d) : undefined;
    if (key) libraryNames.set(key, e.key);
  }
}
// the design name a component (or component set) syncs to, if any
function designNameOf(n: BaseNode): string | undefined {
  if ((n.type === "COMPONENT" || n.type === "COMPONENT_SET") && n.remote) return libraryNames.get(n.key) ?? getData<string>(n, "design");
  return getData<string>(n, "design");
}

type Obj = Record<string, unknown>;
// ids: the ids used so far in the tree being exported. reserved: every id the design's layers already carry
// (all variants of a set), so a new layer never takes an id that a layer later in the tree has.
// used: local components the designs use that aren't synced yet, by the name instances refer to them by.
// idFor: ids a variant's layers take from the default variant's (by Figma node id; exportComponentSet)
interface ExportCtx { log: Log; assets: Record<string, string>; ids: Set<string>; reserved: Set<string>; where: string; dropped: string[]; used?: Map<string, ComponentNode | ComponentSetNode>; idFor?: Map<string, string> }

// ---------------------------------------------------------------- variable / style refs

const varCache = new Map<string, string | null>();
async function varRef(id: string | undefined): Promise<string | undefined> {
  if (!id) return undefined;
  if (!varCache.has(id)) {
    const v = await figma.variables.getVariableByIdAsync(id);
    varCache.set(id, v ? `{${getData<string>(v, "token") ?? figmaNameToToken(v.name)}}` : null);
  }
  return varCache.get(id) ?? undefined;
}
async function styleRef(id: unknown): Promise<string | undefined> {
  if (typeof id !== "string" || !id) return undefined;
  const s = await figma.getStyleByIdAsync(id);
  return s ? `{${getData<string>(s, "token") ?? figmaNameToToken(s.name)}}` : undefined;
}
type Bound = { [k: string]: VariableAlias | VariableAlias[] | undefined };
async function numOrRef(node: SceneNode, field: string, value: number): Promise<Dim> {
  const b = ((node as FrameNode).boundVariables ?? {}) as Bound;
  const alias = b[field] as VariableAlias | undefined;
  return (await varRef(alias?.id)) ?? round2(value);
}
async function colorOf(p: SolidPaint): Promise<string> {
  return (await varRef(p.boundVariables?.color?.id)) ?? toHex({ ...p.color, a: p.opacity ?? 1 });
}

// ---------------------------------------------------------------- derive one node (no children)

const isAuto = (n: BaseNode | null): n is FrameNode => !!n && "layoutMode" in n && (n as FrameNode).layoutMode !== "NONE";
const visiblePaints = (ps: readonly Paint[] | PluginAPI["mixed"]) => (Array.isArray(ps) ? (ps as Paint[]).filter((p) => p.visible !== false) : []);

export function nodeType(n: SceneNode): DNode["type"] {
  if (n.type === "INSTANCE") return "instance";
  if (n.type === "TEXT") return "text";
  if (getData(n, "vector") || ["VECTOR", "BOOLEAN_OPERATION", "STAR", "LINE", "ELLIPSE", "POLYGON"].includes(n.type)) return "vector";
  if (n.type === "RECTANGLE" && visiblePaints(n.fills).some((p) => p.type === "IMAGE")) return "image";
  return "box";
}

export async function deriveNode(n: SceneNode, opts: { snapshot: boolean }, ctx?: ExportCtx): Promise<Obj> {
  const d: Obj = { id: await ownData<string>(n, "id"), type: nodeType(n) };
  if (n.name !== d.id) d.name = n.name;
  if (!n.visible) d.visible = false;
  else d.visible = true;
  const vref = n.componentPropertyReferences?.visible;
  if (vref) d.visible = `{props.${figmaPropName(vref)}}`;
  if ("opacity" in n && n.opacity < 0.999) d.opacity = round2(n.opacity);

  await deriveSizing(n, d);
  await derivePosition(n, d);

  switch (d.type) {
    case "box": await deriveBox(n as FrameNode, d); break;
    case "text": await deriveText(n as TextNode, d, ctx); break;
    case "image": await deriveImage(n as RectangleNode, d, opts, ctx); break;
    case "vector": await deriveVector(n, d, opts, ctx); break;
    case "instance": await deriveInstance(n as InstanceNode, d, ctx); break;
  }
  return d;
}

async function deriveSizing(n: SceneNode, d: Obj) {
  const parent = n.parent;
  const inAuto = isAuto(parent) && (n as FrameNode).layoutPositioning !== "ABSOLUTE";
  const selfAuto = isAuto(n);
  for (const [axis, key] of [["width", "layoutSizingHorizontal"], ["height", "layoutSizingVertical"]] as const) {
    let mode: "FIXED" | "HUG" | "FILL" = "FIXED";
    if ((inAuto || selfAuto) && key in n) mode = (n as FrameNode)[key];
    else if (n.type === "TEXT") {
      const r = n.textAutoResize;
      mode = r === "WIDTH_AND_HEIGHT" || (axis === "height" && r === "HEIGHT") ? "HUG" : "FIXED";
    }
    if (mode === "FILL" && !inAuto) mode = "FIXED";
    d[axis] = mode === "HUG" ? "hug" : mode === "FILL" ? "fill" : await numOrRef(n, axis, n[axis]);
  }
  for (const k of ["minWidth", "maxWidth", "minHeight", "maxHeight"] as const) {
    const v = (n as FrameNode)[k];
    if (typeof v === "number") d[k] = await numOrRef(n, k, v);
  }
  if ("gridColumnSpan" in n && isAuto(parent) && parent.layoutMode === "GRID") {
    if (n.gridColumnSpan > 1) d.gridColumn = n.gridColumnSpan;
    if (n.gridRowSpan > 1) d.gridRow = n.gridRowSpan;
  }
}

async function derivePosition(n: SceneNode, d: Obj) {
  const parent = n.parent;
  if (!parent || parent.type === "PAGE" || parent.type === "COMPONENT_SET" || parent.type === "SECTION") return;
  const absolute = (n as FrameNode).layoutPositioning === "ABSOLUTE" || !isAuto(parent);
  if (!absolute) return;
  const p = parent as FrameNode;
  const c = "constraints" in n ? n.constraints : { horizontal: "MIN", vertical: "MIN" };
  const pos: Obj = { type: "absolute" };
  const right = round2(p.width - n.x - n.width), bottom = round2(p.height - n.y - n.height);
  if (c.horizontal === "MAX") pos.right = right;
  else if (c.horizontal === "STRETCH") { pos.left = round2(n.x); pos.right = right; }
  else pos.left = round2(n.x);
  if (c.vertical === "MAX") pos.bottom = bottom;
  else if (c.vertical === "STRETCH") { pos.top = round2(n.y); pos.bottom = bottom; }
  else pos.top = round2(n.y);
  // a child sitting at 0,0 of a layout-less box is just "in flow"
  if (!isAuto(parent) && (n as FrameNode).layoutPositioning !== "ABSOLUTE" && pos.left === 0 && pos.top === 0 && !(await ownData(n, "absolute"))) return;
  d.position = pos;
}

async function compress4(n: SceneNode, fields: [string, number][]): Promise<unknown> {
  const v = await Promise.all(fields.map(([f, x]) => numOrRef(n, f, x)));
  if (v.every((x) => deepEqual(x, v[0]))) return v[0];
  if (deepEqual(v[0], v[2]) && deepEqual(v[1], v[3])) return [v[0], v[1]];
  return v;
}

async function deriveBox(f: FrameNode, d: Obj) {
  if ("layoutMode" in f) {
    const layout: Obj = {};
    const mode = f.layoutMode;
    if (mode !== "NONE") {
      layout.direction = mode === "HORIZONTAL" ? "row" : mode === "VERTICAL" ? "column" : "grid";
      if (mode === "GRID") {
        const track = (t: GridTrackSize) => (t.type === "FIXED" ? round2(t.value ?? 0) : t.type === "HUG" ? "auto" : `${t.value ?? 1}fr`);
        layout.columns = f.gridColumnSizes.map(track);
        if (f.gridAutoTracks !== "ROWS") layout.rows = f.gridRowSizes.map(track);
        layout.gap = await numOrRef(f, "gridColumnGap", f.gridColumnGap);
        const rg = await numOrRef(f, "gridRowGap", f.gridRowGap);
        if (!deepEqual(rg, layout.gap)) layout.rowGap = rg;
      } else {
        const gap = await numOrRef(f, "itemSpacing", f.itemSpacing);
        if (gap !== 0) layout.gap = gap;
        layout.align = ({ MIN: "start", CENTER: "center", MAX: "end", BASELINE: "baseline" } as const)[f.counterAxisAlignItems];
        layout.justify = ({ MIN: "start", CENTER: "center", MAX: "end", SPACE_BETWEEN: "space-between", SPACE_EVENLY: "space-between", SPACE_AROUND: "space-between" } as const)[f.primaryAxisAlignItems];
        if (f.layoutWrap === "WRAP") layout.wrap = true;
      }
      const pad = await compress4(f, [["paddingTop", f.paddingTop], ["paddingRight", f.paddingRight], ["paddingBottom", f.paddingBottom], ["paddingLeft", f.paddingLeft]]);
      if (pad !== 0) layout.padding = pad;
    }
    if (Object.keys(layout).length) d.layout = layout;
  }
  await deriveFillBorderRadiusShadow(f, d);
  if ("clipsContent" in f && f.clipsContent) d.clip = true;
}

async function deriveFillBorderRadiusShadow(f: FrameNode | RectangleNode, d: Obj, skipFill = false) {
  if (!skipFill) {
    const fill = visiblePaints(f.fills)[0];
    if (fill?.type === "SOLID") d.fill = await colorOf(fill);
    else if (fill?.type === "GRADIENT_LINEAR" || fill?.type === "GRADIENT_RADIAL") {
      const stops = await Promise.all(fill.gradientStops.map(async (s) => ({ color: (await varRef(s.boundVariables?.color?.id)) ?? toHex(s.color), position: round2(s.position) })));
      if (fill.type === "GRADIENT_RADIAL") d.fill = { type: "radial-gradient", stops };
      else {
        const [[a, b]] = fill.gradientTransform;
        d.fill = { type: "linear-gradient", angle: Math.round(((Math.atan2(a, -b) * 180) / Math.PI + 360) % 360), stops };
      }
    }
  }
  const stroke = visiblePaints(f.strokes)[0];
  if (stroke?.type === "SOLID") {
    const width = f.strokeWeight === figma.mixed
      ? await compress4(f, [["strokeTopWeight", f.strokeTopWeight], ["strokeRightWeight", f.strokeRightWeight], ["strokeBottomWeight", f.strokeBottomWeight], ["strokeLeftWeight", f.strokeLeftWeight]])
      : await numOrRef(f, "strokeWeight", f.strokeWeight as number);
    const border: Obj = { width, color: await colorOf(stroke) };
    if (f.dashPattern.length) border.style = "dashed";
    border.placement = ({ INSIDE: "inside", CENTER: "center", OUTSIDE: "outside" } as const)[f.strokeAlign];
    d.border = border;
  }
  if (f.cornerRadius === figma.mixed) {
    d.radius = await Promise.all([["topLeftRadius", f.topLeftRadius], ["topRightRadius", f.topRightRadius], ["bottomRightRadius", f.bottomRightRadius], ["bottomLeftRadius", f.bottomLeftRadius]].map(([k, v]) => numOrRef(f, k as string, v as number)));
  } else if (f.cornerRadius > 0) {
    const b = (f.boundVariables ?? {}) as Bound;
    const alias = (b.topLeftRadius ?? b.cornerRadius) as VariableAlias | undefined;
    d.radius = (await varRef(alias?.id)) ?? round2(f.cornerRadius);
  }
  const effectStyle = await styleRef(f.effectStyleId);
  if (effectStyle) d.shadow = effectStyle;
  else {
    const shadows = f.effects.filter((e): e is DropShadowEffect | InnerShadowEffect => (e.type === "DROP_SHADOW" || e.type === "INNER_SHADOW") && e.visible);
    if (shadows.length) d.shadow = shadows.map((e) => ({
      color: toHex(e.color), offsetX: round2(e.offset.x), offsetY: round2(e.offset.y), blur: round2(e.radius),
      ...(e.spread ? { spread: round2(e.spread) } : {}), ...(e.type === "INNER_SHADOW" ? { inset: true } : {}),
    }));
  }
}

const SEGMENT_FIELDS = ["textStyleId", "fontName", "fontSize", "lineHeight", "letterSpacing", "fills"] as const;
type Segment = Pick<StyledTextSegment, "characters" | "start" | "end" | (typeof SEGMENT_FIELDS)[number]>;

// inline typography from font values (used when no text style is applied)
function inlineTypography(font: FontName, size: number | string, sizePx: number, lh: LineHeight, ls: LetterSpacing): Obj {
  const s: Obj = { fontFamily: font.family, fontSize: size, fontWeight: styleNameToWeight(font.style) };
  if (lh.unit === "PERCENT") s.lineHeight = round2(lh.value / 100);
  else if (lh.unit === "PIXELS") s.lineHeight = round2(lh.value / sizePx);
  if (ls.value) s.letterSpacing = round2(ls.unit === "PIXELS" ? ls.value : (ls.value / 100) * sizePx);
  return s;
}
async function segmentStyle(g: Segment): Promise<unknown> {
  return (await styleRef(g.textStyleId)) ?? inlineTypography(g.fontName, g.fontSize, g.fontSize, g.lineHeight, g.letterSpacing);
}
async function segmentColor(g: Segment): Promise<unknown> {
  const fill = visiblePaints(g.fills)[0];
  return fill?.type === "SOLID" ? await colorOf(fill) : undefined;
}
// the value covering the most characters (first wins a tie)
function mostUsed<T>(parts: { text: string; v: T }[]): T {
  const total = new Map<string, { v: T; n: number }>();
  for (const p of parts) { const k = JSON.stringify(p.v) ?? ""; const e = total.get(k) ?? { v: p.v, n: 0 }; e.n += p.text.length; total.set(k, e); }
  return [...total.values()].reduce((a, b) => (b.n > a.n ? b : a)).v;
}

async function deriveText(t: TextNode, d: Obj, ctx?: ExportCtx) {
  const cref = t.componentPropertyReferences?.characters;
  const segments = t.characters.length ? (t.getStyledTextSegments([...SEGMENT_FIELDS]) as Segment[]) : [];
  if (segments.length > 1) {
    // rich text: the node gets the most used style and color, runs the rest (SPEC.md §4.3.1)
    const parts = await Promise.all(segments.map(async (g) => ({ text: g.characters, style: await segmentStyle(g), color: await segmentColor(g) })));
    const style = mostUsed(parts.map((p) => ({ text: p.text, v: p.style })));
    const color = mostUsed(parts.map((p) => ({ text: p.text, v: p.color })));
    d.style = style;
    if (color !== undefined) d.color = color;
    const runs: (string | Obj)[] = [];
    for (const p of parts) {
      const o: Obj = { text: p.text };
      if (!deepEqual(p.style, style)) o.style = p.style;
      if (p.color !== undefined && !deepEqual(p.color, color)) o.color = p.color;
      // neighbors with the same overrides merge (Figma splits segments on properties the format doesn't keep)
      const overrides = (r: string | Obj) => (typeof r === "string" ? {} : { style: r.style, color: r.color });
      const prev = runs[runs.length - 1];
      if (prev !== undefined && deepEqual(overrides(prev), overrides(o))) runs[runs.length - 1] = typeof prev === "string" ? prev + p.text : { ...prev, text: String(prev.text) + p.text };
      else runs.push(o.style === undefined && o.color === undefined ? p.text : o);
    }
    if (cref) {
      ctx?.log.warn(`${ctx.where}>${d.id}: text bound to a prop has mixed styles, which the file can't hold; exporting the most used style`);
      d.text = `{props.${figmaPropName(cref)}}`;
    } else d.text = runs.length === 1 && typeof runs[0] === "string" ? runs[0] : runs;
  } else {
    d.text = cref ? `{props.${figmaPropName(cref)}}` : t.characters;
    const style = await styleRef(t.textStyleId as string);
    if (style) d.style = style;
    else {
      const font = t.fontName as FontName, size = t.fontSize as number;
      d.style = inlineTypography(font, await numOrRef(t, "fontSize", size) as number | string, size, t.lineHeight as LineHeight, t.letterSpacing as LetterSpacing);
    }
    const fill = visiblePaints(t.fills as Paint[])[0];
    if (fill?.type === "SOLID") d.color = await colorOf(fill);
  }
  d.textAlign = ({ LEFT: "start", CENTER: "center", RIGHT: "end", JUSTIFIED: "start" } as const)[t.textAlignHorizontal];
  if (t.textTruncation === "ENDING" && t.maxLines) d.maxLines = t.maxLines;
}

async function deriveImage(r: RectangleNode, d: Obj, opts: { snapshot: boolean }, ctx?: ExportCtx) {
  const img = visiblePaints(r.fills).find((p): p is ImagePaint => p.type === "IMAGE")!;
  const stored = getData<{ src: string; hash: string | null }>(r, "image");
  if (stored && stored.hash === img.imageHash) d.src = stored.src;
  else {
    const path = `assets/images/${img.imageHash}.png`;
    d.src = path;
    if (opts.snapshot && ctx && img.imageHash) {
      const bytes = await figma.getImageByHash(img.imageHash)?.getBytesAsync();
      if (bytes) ctx.assets[path] = figma.base64Encode(bytes);
    }
  }
  d.fit = ({ FILL: "cover", FIT: "contain", CROP: "fill", TILE: "cover" } as const)[img.scaleMode];
  await deriveFillBorderRadiusShadow(r, d, true);
}

// FNV-1a, 32 bits, as 8 hex digits
function hash(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h.toString(16).padStart(8, "0");
}

async function deriveVector(n: SceneNode, d: Obj, opts: { snapshot: boolean }, ctx?: ExportCtx) {
  const stored = getData<{ src: string | null; path: string | null }>(n, "vector");
  if (stored?.src) d.src = stored.src;
  else if (stored?.path) d.path = stored.path;
  else {
    // drawn in Figma: named by its content, like images, so different vectors never share a file (ids are only
    // unique within a design) and the same icon in several variants or designs is one file
    const svg = await (n as FrameNode).exportAsync({ format: "SVG_STRING" });
    const path = `assets/vectors/${slug(n.name)}-${hash(svg)}.svg`;
    d.src = path;
    if (opts.snapshot && ctx) ctx.assets[path] = figma.base64Encode(Uint8Array.from(unescape(encodeURIComponent(svg)), (c) => c.charCodeAt(0)));
  }
  // color: first solid fill / stroke found in the shape
  const shapes = "findAll" in n ? (n as FrameNode).findAll(() => true) : [n];
  for (const s of [n, ...shapes]) {
    const g = s as GeometryMixin;
    const f = visiblePaints(g.fills ?? [])[0];
    if (!d.fill && f?.type === "SOLID") d.fill = await colorOf(f);
    const st = visiblePaints(g.strokes ?? [])[0];
    if (!d.stroke && st?.type === "SOLID" && s !== n) d.stroke = await colorOf(st);
  }
  if (d.stroke && d.stroke === d.fill) delete d.stroke;
  if (!d.fill && d.stroke) { d.fill = d.stroke; delete d.stroke; } // icon color is "fill", even for stroked icons
}

async function deriveInstance(i: InstanceNode, d: Obj, ctx?: ExportCtx) {
  const main = await i.getMainComponentAsync();
  if (!main) { ctx?.log.warn(`${ctx.where}>${d.id}: instance has no main component`); return; }
  const owner = main.parent?.type === "COMPONENT_SET" ? main.parent : main;
  d.component = designNameOf(owner) ?? slug(owner.name);
  // a local component that isn't synced yet is exported with the design that uses it (exportProject)
  if (!designNameOf(owner) && ctx?.used && !owner.remote) ctx.used.set(d.component as string, owner);
  else if (!designNameOf(owner) && ctx) ctx.log.warn(`${ctx.where}>${d.id}: "${owner.name}" isn't a synced component; referenced as "${d.component}"`);
  const sref = i.componentPropertyReferences?.mainComponent;
  if (sref) d.component = `{props.${figmaPropName(sref)}}`;
  const defs = owner.componentPropertyDefinitions;
  const fileProps = getData<{ original: Record<string, PropDef> }>(owner, "snapProps")?.original ?? {};
  const props: Obj = {};
  for (const [key, p] of Object.entries(i.componentProperties)) {
    const base = figmaPropName(key);
    const def = defs[key];
    if (def && p.value === def.defaultValue) continue;
    if (p.type === "INSTANCE_SWAP") {
      const node = await figma.getNodeByIdAsync(String(p.value));
      const o = node?.parent?.type === "COMPONENT_SET" ? node.parent : node;
      props[base] = o ? designNameOf(o) ?? slug((o as SceneNode).name) : String(p.value);
      useComponent(o, ctx);
    } else if (p.type === "VARIANT" && (fileProps[base]?.type === "boolean" || isBoolOptions(def?.variantOptions))) props[base] = p.value === "true";
    else props[base] = p.value;
  }
  // slot content (SPEC.md §8.4) belongs to the design being exported, so it's exported like its own layers.
  // Only on push (ctx): a slot that still shows the component's default content isn't set. A slot frame bound
  // to another property than its component's is passed on from the component being exported: "{props.x}".
  const filled = new Set<SceneNode>();
  if (ctx) {
    const own = slotKeysOf(owner);
    for (const [base, { frame, main: source }] of instanceSlotFrames(i, main)) {
      const bound = slotKeyOf(frame);
      if (bound && !own.has(bound)) { props[base] = `{props.${figmaPropName(bound)}}`; filled.add(frame); continue; }
      if (showsDefault(frame, source)) continue;
      const kids: DNode[] = [];
      for (const c of frame.children) kids.push(await exportTree(c, ctx));
      props[base] = kids;
      filled.add(frame);
    }
  }
  if (Object.keys(props).length) d.props = props;
  if (ctx) await checkOverrides(i, d, ctx, filled);
}
// An instance's slot frame still shows its component's default content when its children are the instance's
// copies of the main slot frame's children (Figma gives a copy the id "I<instance>;...;<source id>").
function showsDefault(frame: FrameNode, main: FrameNode): boolean {
  const mine = frame.children, theirs = main.children;
  const copies = (c: SceneNode, t: SceneNode) => c.id.startsWith("I") && (c.id.endsWith(`;${t.id}`) || c.id.endsWith(`;${t.id.replace(/^I/, "")}`));
  return mine.length === theirs.length && mine.every((c, j) => copies(c, theirs[j]));
}

// Fields that don't change what a design looks like, or that Figma recomputes on its own.
const IGNORED_OVERRIDES = new Set(["name", "pluginData", "locked", "expanded", "exportSettings", "autoRename", "description",
  "reactions", "flowStartingPoints", "prototypeStartNode", "prototypeBackgrounds", "overlayPositionType", "overlayBackgroundInteraction",
  "overlayBackground", "x", "y", "relativeTransform"]);
// Fields a component property can drive, by the reference that drives them.
const PROP_FIELDS: Record<string, string[]> = {
  characters: ["characters", "styledTextSegments"],
  visible: ["visible"],
  mainComponent: ["componentProperties", "mainComponent"],
};

// Instances may only set declared props. Figma lets people edit an instance's layers directly; those edits
// have no place in the file, so warn and record them (pull uses the list to avoid wiping them unasked).
// Changes inside a slot frame this instance fills are its slot content, which is saved (filled).
async function checkOverrides(i: InstanceNode, d: Obj, ctx: ExportCtx, filled = new Set<SceneNode>()) {
  for (const o of i.overrides ?? []) {
    if (o.id === i.id) continue; // the instance's own fields are exported like any node's
    const n = await figma.getNodeByIdAsync(o.id) as SceneNode | null;
    if (!n) continue;
    let up: BaseNode | null = n;
    while (up && up !== i && !filled.has(up as SceneNode)) up = up.parent;
    if (up && up !== i) continue;
    // a prop binding only counts if the prop is this instance's: inside a nested instance it belongs to the
    // nested component, and the file can't give that nested instance different prop values per outer instance
    let owner: BaseNode | null = n.type === "INSTANCE" ? n.parent : n;
    while (owner && owner.type !== "INSTANCE") owner = owner.parent;
    const refs = owner === i ? (n as SceneNode).componentPropertyReferences ?? {} : {};
    const allowed = new Set(Object.keys(refs).flatMap((r) => PROP_FIELDS[r] ?? []));
    const fields: string[] = [];
    for (const f of o.overriddenFields) {
      if (IGNORED_OVERRIDES.has(f) || allowed.has(f)) continue;
      // a hug or fill layer's size follows its content and container
      const sizing = f === "width" ? "layoutSizingHorizontal" : f === "height" ? "layoutSizingVertical" : undefined;
      if (sizing && sizing in n && (n as FrameNode)[sizing] !== "FIXED") continue;
      if ((f === "width" || f === "height") && (await sameSizeAsSource(n, f))) continue;
      fields.push(f);
    }
    if (!fields.length) continue;
    const layer = getData<string>(n, "id") ?? n.name;
    const msg = `${ctx.where}>${d.id}: layer "${layer}" has ${fields.join(", ")} changed directly, not through a prop of "${d.component}"; that isn't saved to the file (add a prop to the component, or reset the override)`;
    ctx.log.warn(msg);
    ctx.dropped.push(msg);
  }
}
// Figma can report a size as overridden when it was only set to the value it already had (seen in real Figma
// for an instance placed in another instance's slot). A size equal to the source's has nothing to save.
async function sameSizeAsSource(n: SceneNode, f: "width" | "height"): Promise<boolean> {
  let src: BaseNode | null = null;
  if (n.type === "INSTANCE") src = await n.getMainComponentAsync();
  else {
    const m = n.id.match(/;([^;]+)$/); // a layer inside an instance: "I<instance>;<source>"
    if (m) src = await figma.getNodeByIdAsync(m[1]);
  }
  return !!src && f in src && Math.abs((src as FrameNode)[f] - (n as FrameNode)[f]) < 0.01;
}
const isBoolOptions = (o?: string[]) => !!o && o.length === 2 && o.includes("true") && o.includes("false");

// a local component a design names (a swap value or default) that isn't synced yet is exported too (exportProject)
function useComponent(o: BaseNode | null | undefined, ctx?: ExportCtx) {
  if (ctx?.used && o && (o.type === "COMPONENT" || o.type === "COMPONENT_SET") && !o.remote && !designNameOf(o)) ctx.used.set(slug(o.name), o);
}

export async function deriveFileProps(top: ComponentNode | ComponentSetNode, ctx?: ExportCtx): Promise<Record<string, PropDef>> {
  const out: Record<string, PropDef> = {};
  for (const [key, def] of Object.entries(top.componentPropertyDefinitions)) {
    const name = figmaPropName(key);
    if (def.type === "VARIANT") {
      if (isBoolOptions(def.variantOptions)) out[name] = { type: "boolean", default: def.defaultValue === "true" };
      else out[name] = { type: "enum", values: def.variantOptions ?? [], default: String(def.defaultValue) };
    } else if (def.type === "TEXT") out[name] = { type: "string", default: String(def.defaultValue) };
    else if (def.type === "BOOLEAN") out[name] = { type: "boolean", default: Boolean(def.defaultValue) };
    else if (def.type === "INSTANCE_SWAP") {
      const node = await figma.getNodeByIdAsync(String(def.defaultValue));
      const o = node?.parent?.type === "COMPONENT_SET" ? node.parent : node;
      out[name] = { type: "component", default: o ? designNameOf(o) ?? slug((o as SceneNode).name) : "" };
      useComponent(o, ctx);
    } else if (def.type === "SLOT") out[name] = { type: "slot" }; // its default comes from the slot frame (exportDesign)
    else continue;
    if (def.description) out[name].description = def.description;
  }
  return out;
}

// ---------------------------------------------------------------- overlay + normalize

// unchanged since import -> original value; changed -> derived. Recurses into plain objects.
export function overlay(derived: Obj, snap: { original: Obj; derived: Obj } | undefined): Obj {
  if (!snap) return derived;
  const out: Obj = {};
  const keys = new Set([...Object.keys(snap.original), ...Object.keys(derived)]);
  for (const k of keys) {
    const now = derived[k], then = snap.derived[k], orig = snap.original[k];
    let v: unknown;
    if (deepEqual(now, then)) v = orig;
    else if (isPlain(now) && isPlain(then) && isPlain(orig)) v = overlay(now as Obj, { original: orig as Obj, derived: then as Obj });
    else v = now;
    if (v !== undefined) out[k] = v;
  }
  return out;
}
const isPlain = (v: unknown) => !!v && typeof v === "object" && !Array.isArray(v);

function dropDefaults(obj: Obj, defaults: Obj, original: Obj | undefined) {
  for (const [k, v] of Object.entries(defaults)) if (deepEqual(obj[k], v) && !(original && k in original)) delete obj[k];
}
export function normalize(d: Obj, original?: Obj, keyOrder?: Obj): Obj {
  dropDefaults(d, DEFAULTS, original);
  if (isPlain(d.layout)) dropDefaults(d.layout as Obj, LAYOUT_DEFAULTS, original?.layout as Obj | undefined);
  if (isPlain(d.border)) dropDefaults(d.border as Obj, BORDER_DEFAULTS, original?.border as Obj | undefined);
  if (d.type === "text" && isPlain(d.style) && Object.keys(d.style as Obj).length === 0) delete d.style;
  // key order: original's order first, then canonical
  const order = [...Object.keys(keyOrder ?? original ?? {}), ...NODE_KEY_ORDER];
  const out: Obj = {};
  for (const k of order) if (k in d && !(k in out)) out[k] = d[k];
  for (const k of Object.keys(d)) if (!(k in out)) out[k] = d[k];
  return out;
}

// ---------------------------------------------------------------- trees

async function exportTree(n: SceneNode, ctx: ExportCtx, isRoot = false): Promise<DNode> {
  const derived = await deriveNode(n, { snapshot: true }, ctx);
  if (isRoot) delete derived.name; // a root's layer name is the design / variant name
  const snap = await ownData<{ original: Obj; derived: Obj; keys?: string[] }>(n, "snap");
  const keyOrder = snap ? Object.fromEntries((snap.keys ?? Object.keys(snap.original)).map((k) => [k, true])) : undefined;
  let d = overlay(derived, snap);
  // a copied layer can carry the plugin data, and so the id, of the layer it was copied from: the first one
  // in the tree keeps the id, later ones get new ids
  const forced = ctx.idFor?.get(n.id);
  if (forced && forced !== d.id && !ctx.ids.has(forced)) { d.id = forced; setData(n, "id", forced); markOwn(n); }
  const dup = d.id && ctx.ids.has(d.id as string) ? d.id as string : undefined;
  if (!d.id || dup) {
    let id = slug(n.name), i = 2;
    while (ctx.ids.has(id) || ctx.reserved.has(id)) id = `${slug(n.name)}-${i++}`;
    d.id = id;
    setData(n, "id", id);
    markOwn(n);
    ctx.reserved.add(id);
    if (dup) ctx.log.warn(`${ctx.where}: layer "${n.name}" has the same id as another layer ("${dup}"), probably because it was copied; it gets the new id "${id}"`);
    else ctx.log.info(`${ctx.where}: new node "${n.name}" -> id "${id}"`);
  }
  ctx.ids.add(d.id as string);
  d = normalize(d, snap?.original, keyOrder);
  if (d.type === "box" && "children" in n) {
    // a slot frame places its slot; its content is the slot's default, exported with the props (exportDesign)
    const slot = slotNameOf(n, true);
    if (slot) d.children = `{props.${slot}}`;
    else {
      const kids: DNode[] = [];
      for (const c of (n as FrameNode).children) kids.push(await exportTree(c, ctx));
      if (kids.length) d.children = kids;
    }
    d = normalize(d, snap?.original, keyOrder);
  }
  return d as DNode;
}

function flatten(n: DNode, out = new Map<string, Obj>()): Map<string, Obj> {
  const { children, ...rest } = n;
  out.set(n.id, rest);
  childList(n).forEach((c) => flatten(c, out));
  return out;
}
// Patches change styles only (SPEC.md §8.3), so a variant that changes the tree is mapped as far as styles allow:
// a deleted layer becomes visible: false, and a layer added to some variants joins the base tree hidden (mergeNew).
function diff(base: Map<string, Obj>, other: Map<string, Obj>, parentOf: Map<string, string | null>, ctx: ExportCtx): Record<string, Obj> {
  const patch: Record<string, Obj> = {};
  for (const [id, node] of other) {
    const b = base.get(id);
    if (!b) { ctx.log.warn(`${ctx.where}: node "${id}" exists only in some variants; variants can only change styles, so it's skipped`); continue; }
    if (b.type !== node.type) { ctx.log.warn(`${ctx.where}: node "${id}" is a ${node.type} here but a ${b.type} in the default variant; variants can't change a node's type, so it's skipped`); continue; }
    for (const k of new Set([...Object.keys(b), ...Object.keys(node)])) {
      if (["id", "type", "children", "component"].includes(k) || deepEqual(b[k], node[k])) continue;
      // no fill in this variant: a fully transparent one looks the same, and a patch can set it
      const v = node[k] !== undefined ? node[k] : k === "fill" ? "#00000000" : DEFAULTS[k];
      if (v === undefined) { ctx.log.warn(`${ctx.where}: variant removes "${k}" from "${id}", which a patch can't express`); continue; }
      (patch[id] ??= {})[k] = v;
    }
  }
  for (const [id, b] of base) {
    const parent = parentOf.get(id);
    // only the top of a deleted subtree needs hiding
    if (other.has(id) || !parent || !other.has(parent) || b.visible === false) continue;
    ctx.log.warn(`${ctx.where}: layer "${id}" is deleted in this variant; variants can't change structure, so it's saved as hidden (visible: false) and comes back hidden on the next pull`);
    (patch[id] ??= {}).visible = false;
  }
  return patch;
}
const parents = (n: DNode, out = new Map<string, string | null>(), parent: string | null = null): Map<string, string | null> => {
  out.set(n.id, parent);
  childList(n).forEach((c) => parents(c, out, n.id));
  return out;
};
function findNode(n: DNode, id: string): DNode | undefined {
  if (n.id === id) return n;
  for (const c of childList(n)) { const f = findNode(c, id); if (f) return f; }
}
const orderKeys = (n: Obj): Obj => {
  const rank = (k: string) => { const i = NODE_KEY_ORDER.indexOf(k); return i < 0 ? NODE_KEY_ORDER.length : i; };
  return Object.fromEntries(Object.entries(n).sort(([a], [b]) => rank(a) - rank(b)));
};
// A layer drawn in only some variants joins the base tree hidden, after the same sibling it follows in the
// variant; diff then gives the variants that have it a patch that shows it.
function mergeNew(root: DNode, tree: DNode, ctx: ExportCtx) {
  const ids = new Set(flatten(root).keys());
  const visit = (n: DNode) => {
    const kids = childList(n);
    kids.forEach((c, i) => {
      if (ids.has(c.id)) { visit(c); return; }
      const parent = findNode(root, n.id);
      if (!parent || parent.type !== "box" || typeof parent.children === "string") return; // diff warns and skips it
      const prev = kids.slice(0, i).reverse().find((k) => ids.has(k.id) && parents(root).get(k.id) === n.id);
      const siblings = (parent.children ??= []) as DNode[];
      const at = prev ? siblings.findIndex((x) => x.id === prev.id) + 1 : 0;
      // layers moved in from elsewhere stay where the base has them (checkStructure reports the move)
      const prune = (x: DNode): DNode => {
        const { children, ...rest } = x;
        const kept = (Array.isArray(children) ? children : []).filter((k) => !ids.has(k.id)).map(prune);
        return (kept.length ? { ...rest, children: kept } : rest) as DNode;
      };
      const copy = prune(clone(c));
      siblings.splice(at, 0, orderKeys({ ...copy, visible: false }) as unknown as DNode);
      for (const id of flatten(copy).keys()) ids.add(id);
      ctx.log.warn(`${ctx.where}: layer "${c.id}" is only in some variants; variants can't change structure, so it's added to the base tree hidden (visible: false), and shown by the variants that have it`);
    });
  };
  visit(tree);
}
// What a patch can't express at all: layers moved to another parent, or siblings reordered. Reported like
// direct instance overrides, so pull asks before wiping them.
function checkStructure(root: DNode, tree: DNode, ctx: ExportCtx) {
  const bp = parents(root), vp = parents(tree);
  const report = (msg: string) => { const m = `${ctx.where}: ${msg}; variants can only change styles, so that isn't saved (undo it, or make separate components)`; ctx.log.warn(m); ctx.dropped.push(m); };
  for (const [id, p] of vp) {
    if (bp.has(id) && bp.get(id) !== p) report(`layer "${id}" is moved into "${p}" (in the default variant it's in "${bp.get(id)}")`);
  }
  const kidsOf = (t: DNode, pm: Map<string, string | null>) => {
    const m = new Map<string, string[]>();
    for (const [id, p] of pm) if (p) m.set(p, [...(m.get(p) ?? []), id]);
    return m;
  };
  const bk = kidsOf(root, bp), vk = kidsOf(tree, vp);
  for (const [p, kids] of vk) {
    const shared = (l: string[]) => l.filter((id) => bp.get(id) === p && vp.get(id) === p);
    const a = shared(bk.get(p) ?? []), b = shared(kids);
    if (a.join("\n") !== b.join("\n")) report(`the children of "${p}" are in a different order than in the default variant`);
  }
}
function applyPatch(m: Map<string, Obj>, patch: Record<string, Obj>) {
  for (const [id, ch] of Object.entries(patch)) if (m.has(id)) m.set(id, { ...m.get(id)!, ...ch });
}

// Ids for a variant's layers from the default variant's layers they match: the variant itself to the default,
// then children pairwise, by id and then by layer name and type. A layer only takes an id if its own isn't one
// the default variant uses, so layers pull built (which share ids already) keep theirs.
function matchVariantIds(base: ComponentNode, variant: ComponentNode): Map<string, string> {
  const out = new Map<string, string>();
  const baseIds = new Set([base, ...base.findAll(() => true)].map((n) => getData<string>(n, "id")).filter(Boolean));
  const pair = (a: SceneNode, b: SceneNode) => {
    const ida = getData<string>(a, "id"), idb = getData<string>(b, "id");
    if (ida && ida !== idb && !(idb && baseIds.has(idb))) out.set(b.id, ida);
    if (a.type === "INSTANCE" || b.type === "INSTANCE" || !("children" in a) || !("children" in b)) return;
    const left = [...a.children], pairs: [SceneNode, SceneNode][] = [];
    const rest = b.children.filter((c) => {
      const i = left.findIndex((x) => getData(x, "id") && getData(x, "id") === getData(c, "id"));
      if (i < 0) return true;
      pairs.push([left[i], c]); left.splice(i, 1); return false;
    });
    for (const c of rest) {
      const i = left.findIndex((x) => x.name === c.name && x.type === c.type);
      if (i >= 0) { pairs.push([left[i], c]); left.splice(i, 1); }
    }
    for (const [x, y] of pairs) pair(x, y);
  };
  pair(base, variant);
  return out;
}

async function exportComponentSet(set: ComponentSetNode, props: Record<string, PropDef>, ctx: ExportCtx) {
  const vprops = Object.entries(set.componentPropertyDefinitions).filter(([, d]) => d.type === "VARIANT").map(([k]) => k);
  const defaults = Object.fromEntries(vprops.map((k) => [k, String(set.componentPropertyDefinitions[k].defaultValue)]));
  const comps = set.children.filter((c): c is ComponentNode => c.type === "COMPONENT");
  const comboOf = (c: ComponentNode) => c.variantProperties ?? {};
  const isDefault = (c: ComponentNode) => vprops.every((k) => comboOf(c)[k] === defaults[k]);
  const baseComp = comps.find(isDefault) ?? set.defaultVariant;
  const trees = new Map<ComponentNode, DNode>();
  // ctx.reserved covers every variant, so a new layer in one variant doesn't take an id another variant uses.
  // The default variant goes first; the others' layers then take the ids of the layers they match in it
  // (variants made in Figma have their own layers, which would otherwise all look new)
  for (const c of [baseComp, ...comps.filter((c) => c !== baseComp)]) {
    ctx.ids = new Set(); ctx.where = `${set.name} [${c.name}]`;
    ctx.idFor = c === baseComp ? undefined : matchVariantIds(baseComp, c);
    trees.set(c, await exportTree(c, ctx, true));
  }
  ctx.idFor = undefined;
  const whereOf = (c: ComponentNode) => (ctx.where = `${set.name} [${c.name}]`);
  const root = clone(trees.get(baseComp)!);
  for (const c of comps) if (c !== baseComp) { whereOf(c); mergeNew(root, trees.get(c)!, ctx); }
  for (const c of comps) if (c !== baseComp) { whereOf(c); checkStructure(root, trees.get(c)!, ctx); }
  const base = flatten(root);
  const parentOf = parents(root);
  const variants: Record<string, Record<string, Obj>> = {};
  const fmt = (k: string, v: string) => `${figmaPropName(k)}=${v}`;
  const singles = new Map<string, Record<string, Obj>>();
  for (const c of comps) {
    const changed = vprops.filter((k) => comboOf(c)[k] !== defaults[k]);
    if (changed.length !== 1) continue;
    const key = fmt(changed[0], comboOf(c)[changed[0]]);
    whereOf(c);
    const p = diff(base, flatten(trees.get(c)!), parentOf, ctx);
    singles.set(key, p);
    if (Object.keys(p).length) variants[key] = p;
  }
  for (const c of comps) {
    const changed = vprops.filter((k) => comboOf(c)[k] !== defaults[k]);
    if (changed.length < 2) continue;
    const expected = new Map([...base].map(([k, v]) => [k, { ...v }]));
    for (const k of changed) applyPatch(expected, singles.get(fmt(k, comboOf(c)[k])) ?? {});
    whereOf(c);
    const p = diff(expected, flatten(trees.get(c)!), parentOf, ctx);
    if (Object.keys(p).length) variants[changed.map((k) => fmt(k, comboOf(c)[k])).join(",")] = p;
  }
  // order patches like the original file where possible
  return { root, variants, base: baseComp };
}

// ---------------------------------------------------------------- project

async function exportDesign(top: SceneNode, original: DesignFile | undefined, ctx: ExportCtx): Promise<DesignFile> {
  const name = getData<string>(top, "design") ?? slug(top.name);
  const kind: DesignFile["kind"] = top.type === "COMPONENT" || top.type === "COMPONENT_SET" ? "component" : "screen";
  const meta = getData<Obj>(top, "file") ?? {};
  ctx.where = name;
  ctx.ids = new Set();
  ctx.reserved = idsIn(top);
  const out: Obj = { ...(original ? pick(original as unknown as Obj, ["$schema", "formatVersion"]) : { formatVersion: "0.1" }), ...meta, kind, name };
  if (top.type === "COMPONENT" || top.type === "COMPONENT_SET") {
    if (top.description) out.description = top.description;
    else delete out.description;
  }
  if (kind === "component") {
    const comp = top as ComponentNode | ComponentSetNode;
    const derived = await deriveFileProps(comp, ctx);
    const snap = getData<{ original: Record<string, PropDef>; derived: Record<string, PropDef> }>(comp, "snapProps");
    const props: Obj = {};
    const names = [...Object.keys(snap?.original ?? {}), ...Object.keys(derived)];
    for (const k of new Set(names)) {
      const v = snap ? overlay({ v: derived[k] } as Obj, { original: { v: snap.original[k] }, derived: { v: snap.derived[k] } }).v : derived[k];
      if (v !== undefined) props[k] = v;
    }
    if (Object.keys(props).length) out.props = props;
    // a published component records its key, so projects using this one as a library can link to it
    if (await comp.getPublishStatusAsync() !== "UNPUBLISHED") {
      const ext = { ...((out.$extensions as Obj | undefined) ?? {}) };
      ext["com.figma"] = { ...((ext["com.figma"] as Obj | undefined) ?? {}), key: comp.key };
      out.$extensions = ext;
    }
    let base: ComponentNode = comp as ComponentNode;
    if (comp.type === "COMPONENT_SET") {
      const r = await exportComponentSet(comp, props as Record<string, PropDef>, ctx);
      out.root = r.root;
      base = r.base;
      ctx.ids = new Set(flatten(r.root).keys());
      ctx.where = name;
      const variants = r.variants;
      for (const [k, patch] of Object.entries(variants)) variants[k] = sortLike(patch, original?.variants?.[k] as Obj | undefined);
      if (Object.keys(variants).length) out.variants = sortLike(variants, original?.variants);
    } else out.root = await exportTree(comp, ctx, true);
    // a slot's default is the content of its frame in the (default variant of the) component
    // (including a slot this component passes on to an instance inside it)
    const frames = slotFrames(base, slotKeysOf(comp), { unbound: true });
    for (const [k, p] of Object.entries(props)) {
      if ((p as PropDef).type !== "slot") continue;
      const kids: DNode[] = [];
      for (const c of frames.get(k)?.children ?? []) kids.push(await exportTree(c, ctx));
      const next = { ...(p as Obj) };
      if (kids.length || (snap?.original[k] && "default" in snap.original[k])) next.default = kids;
      else delete next.default;
      props[k] = next;
    }
  } else out.root = await exportTree(top, ctx, true);
  // files that use slots are framesrc 0.2 (SPEC.md §11)
  if (usesSlots(out)) out.formatVersion = "0.2";

  const order = [...Object.keys(original ?? {}), "$schema", "formatVersion", "kind", "name", "description", "props", "root", "variants", "$extensions"];
  const sorted: Obj = {};
  for (const k of order) if (k in out && !(k in sorted)) sorted[k] = out[k];
  for (const k of Object.keys(out)) if (!(k in sorted)) sorted[k] = out[k];
  return sorted as unknown as DesignFile;
}
function usesSlots(file: Obj): boolean {
  const props = Object.values((file.props as Record<string, PropDef> | undefined) ?? {});
  const walk = (n: DNode): boolean =>
    typeof n.children === "string" || childList(n).some(walk) ||
    Object.values(n.props ?? {}).some((v) => Array.isArray(v));
  return props.some((p) => p.type === "slot") || walk(file.root as DNode);
}
// file ids carried by a design's layers; an instance's sublayers belong to its component
function idsIn(n: BaseNode, out = new Set<string>()): Set<string> {
  const id = getData<string>(n, "id");
  if (id) out.add(id);
  if (n.type !== "INSTANCE" && "children" in n) for (const c of (n as ChildrenMixin).children) idsIn(c, out);
  return out;
}
const pick = (o: Obj, keys: string[]) => Object.fromEntries(keys.filter((k) => k in o).map((k) => [k, o[k]]));
function sortLike<T extends Obj>(v: T, like?: Obj): T {
  if (!like) return v;
  const out: Obj = {};
  for (const k of Object.keys(like)) if (k in v) out[k] = v[k];
  for (const k of Object.keys(v)) if (!(k in out)) out[k] = v[k];
  return out as T;
}

export async function exportProject(bundle: ProjectBundle, log: Log): Promise<FileChanges> {
  varCache.clear();
  setLibraryNames(bundle);
  const changes: FileChanges = { json: {}, base64: {}, dropped: [] };
  const ctx: ExportCtx = { log, assets: {}, ids: new Set(), reserved: new Set(), where: "", dropped: changes.dropped!, used: new Map() };

  // tokens
  const tokenFiles = await exportTokens(bundle.tokens, log);
  for (const [path, data] of Object.entries(tokenFiles)) if (!deepEqual(data, bundle.tokens[path])) changes.json[path] = data;

  // designs
  const byName = new Map(Object.entries(bundle.designs).map(([p, d]) => [d.name, { path: p, d }]));
  const seen = new Set<string>();
  // components: everything on the Components page, and components elsewhere that were synced before;
  // screens: the frames linked to screen files, on any page
  const tops: [SceneNode, DesignFile["kind"]][] = [];
  for (const c of await componentNodes()) tops.push([c, "component"]);
  for (const f of await screenFrames()) tops.push([f, "screen"]);
  const nodeOf = new Map<string, SceneNode>();
  const exportOne = async (top: SceneNode, kind: DesignFile["kind"], name: string, why = "") => {
    seen.add(name);
    nodeOf.set(name, top);
    const prev = byName.get(name);
    try {
      const file = await exportDesign(top, prev?.d, ctx);
      const path = prev?.path ?? `${kind === "component" ? "components" : "screens"}/${name}.json`;
      if (!prev) { setData(top, "design", name); log.info(`new ${kind} "${name}" -> ${path}${why}`); }
      if (!deepEqual(file, prev?.d)) changes.json[path] = file;
    } catch (e) { log.error(`${name}: ${(e as Error).message}`); }
  };
  for (const [top, kind] of tops) {
    const name = getData<string>(top, "design") ?? slug(top.name);
    if (seen.has(name)) { log.warn(`two Figma nodes sync to "${name}"; skipping the second`); continue; }
    await exportOne(top, kind, name);
  }
  // components the designs use that aren't synced yet, wherever they are (and the ones those use)
  for (let more = [...ctx.used!]; more.length; more = [...ctx.used!].filter(([n]) => !seen.has(n))) {
    for (const [name, comp] of more) {
      if (seen.has(name)) {
        if (nodeOf.get(name) !== comp) log.warn(`"${comp.name}" on page "${pageOf(comp).name}" has the same name as another synced design, "${name}"; instances of it are saved as instances of that one (rename one of them)`);
        continue;
      }
      await exportOne(comp, "component", name, ` (used by the designs; it's on page "${pageOf(comp).name}")`);
    }
  }
  const off = new Set(unsynced());
  for (const name of byName.keys()) if (!seen.has(name) && !off.has(name)) log.warn(`"${name}" is in the repo but not in Figma; not deleted (remove the file by hand if intended)`);
  // assets the repo already has, byte for byte, aren't changes
  for (const [p, b64] of Object.entries(ctx.assets)) if (bundle.assets?.[p] !== b64) changes.base64[p] = b64;
  return changes;
}

export { clone };
