// Types for framesrc files (mirrors schema/design.schema.json, v0.1; see SPEC.md).

export type Ref = string; // "{group.token}" or "{props.name}"
export type Dim = number | Ref;
export type Size = "hug" | "fill" | Dim;
export type Spacing = Dim | [Dim, Dim] | [Dim, Dim, Dim, Dim];
export type Radius = Dim | [Dim, Dim, Dim, Dim];
export type Gradient = {
  type: "linear-gradient" | "radial-gradient";
  angle?: number;
  stops: { color: string; position: number }[];
};
export type Paint = string | Gradient;
export type Border = { width: Spacing; color: string; style?: "solid" | "dashed"; placement?: "inside" | "center" | "outside" };
export type InlineShadow = { color: string; offsetX: Dim; offsetY: Dim; blur: Dim; spread?: Dim; inset?: boolean };
export type Typography =
  | Ref
  | { fontFamily?: string; fontSize?: Dim; fontWeight?: number | Ref; lineHeight?: number | Ref; letterSpacing?: Dim };
export type Layout = {
  direction?: "row" | "column" | "grid";
  gap?: Dim;
  padding?: Spacing;
  align?: "start" | "center" | "end" | "stretch" | "baseline";
  justify?: "start" | "center" | "end" | "space-between";
  wrap?: boolean;
  columns?: (number | string)[];
  rows?: (number | string)[];
  rowGap?: Dim;
};
export type Position = { type: "absolute"; top?: Dim; right?: Dim; bottom?: Dim; left?: Dim };

export interface DNode {
  id: string;
  type: "box" | "text" | "image" | "vector" | "instance";
  name?: string;
  description?: string;
  $extensions?: Record<string, unknown>;
  visible?: boolean | Ref;
  opacity?: number;
  width?: Size;
  height?: Size;
  minWidth?: Dim;
  maxWidth?: Dim;
  minHeight?: Dim;
  maxHeight?: Dim;
  position?: Position;
  gridColumn?: number;
  gridRow?: number;
  // box / image
  layout?: Layout;
  fill?: Paint;
  border?: Border;
  radius?: Radius;
  shadow?: Ref | InlineShadow[];
  clip?: boolean;
  /** Child nodes, or in a component, "{props.x}" for a slot prop (SPEC.md §8.4). */
  children?: DNode[] | string;
  // text
  text?: string | TextRun[];
  style?: Typography;
  color?: string;
  textAlign?: "start" | "center" | "end";
  maxLines?: number;
  // image / vector
  src?: string;
  alt?: string;
  fit?: "cover" | "contain" | "fill";
  path?: string;
  stroke?: string;
  strokeWidth?: Dim;
  // instance
  component?: string;
  /** Prop values; a slot prop takes an array of nodes, which belong to the file containing the instance. */
  props?: Record<string, string | number | boolean | DNode[]>;
  [key: string]: unknown;
}

/** A node's children as an array: empty when it has none, or when they're a slot reference. */
export const childList = (n: DNode): DNode[] => (Array.isArray(n.children) ? n.children : []);

export interface PropDef {
  type: "string" | "number" | "boolean" | "enum" | "component" | "slot";
  values?: string[];
  allowed?: string[];
  default?: string | number | boolean | DNode[];
  description?: string;
}

/** Part of a rich text: literal text, optionally with its own style and color (SPEC.md §4.3.1). */
export type TextRun = string | { text: string; style?: Typography; color?: string };

export interface DesignFile {
  $schema?: string;
  formatVersion?: string;
  kind: "component" | "screen";
  name: string;
  description?: string;
  props?: Record<string, PropDef>;
  root: DNode;
  variants?: Record<string, Record<string, Partial<DNode>>>;
  $extensions?: Record<string, unknown>;
}

// One project's files: project-relative path -> content.
export interface ProjectFiles {
  tokens: Record<string, unknown>; // tokens/**/*.tokens.json
  designs: Record<string, DesignFile>; // components/**, screens/**
  assets: Record<string, string>; // assets/** as base64
  /** alias -> key of the library project (see deps), from framesrc.config.json */
  libraries?: Record<string, string>;
}

// What the local server sends: the project's own files, plus its libraries' (read-only).
export interface ProjectBundle extends ProjectFiles {
  root: string;
  /** library projects by key: "ds:" for a library, "ds>icons:" for a library's library (as in lib/project.mjs) */
  deps?: Record<string, ProjectFiles>;
}

// What the plugin sends back.
export interface FileChanges {
  json: Record<string, unknown>;
  base64: Record<string, string>;
  /** Figma edits the format can't hold (e.g. direct overrides inside instances); not written anywhere. */
  dropped?: string[];
}

export const NODE_KEY_ORDER = [
  "id", "type", "name", "description", "component", "props", "text", "style", "color", "textAlign", "maxLines",
  "src", "alt", "fit", "path", "layout", "width", "height", "minWidth", "maxWidth", "minHeight", "maxHeight",
  "position", "gridColumn", "gridRow", "fill", "stroke", "strokeWidth", "border", "radius", "shadow", "clip",
  "opacity", "visible", "children", "$extensions",
];

// Values that mean "not set"; dropped on export unless the original file wrote them.
export const DEFAULTS: Record<string, unknown> = {
  width: "hug", height: "hug", visible: true, opacity: 1, clip: false, textAlign: "start", fit: "cover",
};
export const LAYOUT_DEFAULTS: Record<string, unknown> = { align: "start", justify: "start", wrap: false };
export const BORDER_DEFAULTS: Record<string, unknown> = { style: "solid", placement: "inside" };
