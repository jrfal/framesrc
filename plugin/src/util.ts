// Shared helpers: plugin data, colors, refs, small JSON utilities.

export const NS = "framesrc"; // shared plugin data namespace (readable by other plugins)

export function getData<T = string>(node: PluginDataMixinLike, key: string): T | undefined {
  const raw = node.getSharedPluginData(NS, key);
  if (!raw) return undefined;
  try { return JSON.parse(raw) as T; } catch { return raw as unknown as T; }
}
export function setData(node: PluginDataMixinLike, key: string, value: unknown): void {
  node.setSharedPluginData(NS, key, value === undefined ? "" : JSON.stringify(value));
}
export interface PluginDataMixinLike {
  getSharedPluginData(ns: string, key: string): string;
  setSharedPluginData(ns: string, key: string, value: string): void;
}

export const isRef = (v: unknown): v is string => typeof v === "string" && /^\{.+\}$/.test(v);
export const refPath = (v: string) => v.slice(1, -1);
export const isPropRef = (v: unknown): v is string => isRef(v) && v.startsWith("{props.");
export const propName = (v: string) => v.slice(7, -1);
// ---- slots (SPEC.md §8.4) ----
// A component's slot frames, by slot prop name: layers whose componentPropertyReferences carry slotContentId.
// Works on a component and on an instance (whose sublayers keep the references). Doesn't look inside nested
// instances, whose slots belong to their own components, or inside slot frames, whose content isn't the tree's.
// unbound: also frames that place a slot Figma can't bind (plugin data "slot"; see buildSlot in importer.ts),
// including a component's root.
export function slotFrames(root: BaseNode, { unbound = false } = {}): Map<string, FrameNode> {
  const out = new Map<string, FrameNode>();
  const own = unbound ? slotNameOf(root, true) : undefined;
  if (own) return out.set(own, root as FrameNode);
  const walk = (n: BaseNode) => {
    for (const c of "children" in n ? (n as ChildrenMixin).children : []) {
      const name = slotNameOf(c, unbound);
      if (name) out.set(name, c as FrameNode);
      else if (c.type !== "INSTANCE") walk(c);
    }
  };
  walk(root);
  return out;
}
// the slot property a layer is the slot frame of (the plugin typings don't list slotContentId yet)
export const slotKeyOf = (n: BaseNode): string | undefined =>
  ((n as SceneNode).componentPropertyReferences as Record<string, string> | null | undefined)?.slotContentId;
// the slot prop a frame places: its SLOT property's name or, with unbound, the name the plugin recorded
export const slotNameOf = (n: BaseNode, unbound = false): string | undefined =>
  slotKeyOf(n)?.split("#")[0] ?? (unbound ? getData<string>(n as SceneNode, "slot") : undefined);

export const tokenToFigmaName = (path: string) => path.split(".").join("/");
export const figmaNameToToken = (name: string) => name.split("/").map((s) => s.trim()).join(".");

// ---- colors ----
export interface RGBA { r: number; g: number; b: number; a: number }

export function parseHex(hex: string): RGBA {
  const h = hex.replace("#", "");
  const n = (i: number) => parseInt(h.slice(i, i + 2), 16) / 255;
  return { r: n(0), g: n(2), b: n(4), a: h.length === 8 ? n(6) : 1 };
}
export function toHex(c: RGBA): string {
  const b = (x: number) => Math.round(Math.max(0, Math.min(1, x)) * 255).toString(16).padStart(2, "0");
  return `#${b(c.r)}${b(c.g)}${b(c.b)}${c.a < 0.999 ? b(c.a) : ""}`;
}
// DTCG 2025.10 color value -> RGBA (srgb only; other spaces fall back to hex if present)
export function dtcgColorToRGBA(v: unknown): RGBA {
  if (typeof v === "string") return parseHex(v);
  const c = v as { colorSpace?: string; components?: (number | "none")[]; alpha?: number; hex?: string };
  if (c.colorSpace && c.colorSpace !== "srgb" && c.hex) return { ...parseHex(c.hex), a: c.alpha ?? 1 };
  if (c.components) {
    const [r, g, b] = c.components.map((x) => (x === "none" ? 0 : x));
    return { r, g, b, a: c.alpha ?? 1 };
  }
  if (c.hex) return { ...parseHex(c.hex), a: c.alpha ?? 1 };
  throw new Error(`unsupported color value ${JSON.stringify(v)}`);
}
export function rgbaToDtcg(c: RGBA): Record<string, unknown> {
  const round = (x: number) => Math.round(x * 10000) / 10000;
  const out: Record<string, unknown> = { colorSpace: "srgb", components: [round(c.r), round(c.g), round(c.b)] };
  if (c.a < 0.999) out.alpha = round(c.a);
  out.hex = toHex({ ...c, a: 1 });
  return out;
}
export function dtcgDimToPx(v: unknown): number {
  if (typeof v === "number") return v;
  const d = v as { value: number; unit: string };
  if (d && typeof d.value === "number") return d.unit === "rem" ? d.value * 16 : d.value;
  throw new Error(`unsupported dimension ${JSON.stringify(v)}`);
}

// ---- fonts ----
const WEIGHTS: [number, string[]][] = [
  [100, ["Thin", "Hairline"]], [200, ["Extra Light", "ExtraLight", "Ultra Light"]], [300, ["Light"]],
  [400, ["Regular", "Normal", "Book"]], [500, ["Medium"]], [600, ["Semi Bold", "SemiBold", "Demi Bold"]],
  [700, ["Bold"]], [800, ["Extra Bold", "ExtraBold", "Ultra Bold"]], [900, ["Black", "Heavy"]],
];
export const weightStyleNames = (w: number) => (WEIGHTS.find(([n]) => n === Math.round(w / 100) * 100) ?? WEIGHTS[3])[1];
export function styleNameToWeight(style: string): number {
  const s = style.replace(/italic/i, "").trim().toLowerCase();
  for (const [w, names] of WEIGHTS) if (names.some((n) => n.toLowerCase() === s)) return w;
  return 400;
}

// ---- json ----
export function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== typeof b || a === null || b === null || typeof a !== "object") return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a as object), kb = Object.keys(b as object);
  if (ka.length !== kb.length) return false;
  return ka.every((k) => deepEqual((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}
export const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v));
export const round2 = (n: number) => Math.round(n * 100) / 100;

export function slug(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "node";
}
