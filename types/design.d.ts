// Types for framesrc 0.2 files. They follow schema/design.schema.json and schema/config.schema.json;
// SPEC.md defines what each property means. The schemas are normative: where these types and a schema
// disagree, the schema wins. test/types.test.mjs checks the example projects against these types.

/** A reference to a token, `{group.token}` (DTCG alias syntax), or to a prop, `{props.name}`. */
export type Ref = `{${string}}`;
/** A reference to a prop of the component the file defines. */
export type PropRef = `{props.${string}}`;
/** Tool-specific data under reverse-domain keys, such as `com.figma`. Tools keep keys they don't understand. */
export type Extensions = Record<string, unknown>;

/** A component name, such as `forms/button`, or `ds:forms/button` for one from the library `ds`. */
export type ComponentRef = string;

/** `#rrggbb`, `#rrggbbaa`, or a color token reference. */
export type Color = Ref | `#${string}`;
/** Pixels, or a dimension token reference. */
export type Dimension = number | Ref;
/** `hug` shrinks to the content, `fill` takes the space the parent's layout gives, and a dimension is fixed. */
export type Size = "hug" | "fill" | Dimension;
/** All sides, `[vertical, horizontal]`, or `[top, right, bottom, left]` (CSS order). */
export type Spacing = Dimension | [Dimension, Dimension] | [Dimension, Dimension, Dimension, Dimension];
/** All corners, or `[top-left, top-right, bottom-right, bottom-left]` (CSS order). */
export type Radius = Dimension | [Dimension, Dimension, Dimension, Dimension];

export interface GradientStop {
  color: Color;
  /** 0 to 1. */
  position: number;
}
export interface Gradient {
  type: "linear-gradient" | "radial-gradient";
  /** Degrees, CSS convention (0 = to top). Linear gradients only. */
  angle?: number;
  /** At least two. */
  stops: GradientStop[];
}
export type Paint = Color | Gradient;

export interface Border {
  width: Spacing;
  color: Color;
  style?: "solid" | "dashed";
  placement?: "inside" | "center" | "outside";
}

export interface ShadowLayer {
  color: Color;
  offsetX: Dimension;
  offsetY: Dimension;
  blur: Dimension;
  spread?: Dimension;
  inset?: boolean;
}
/** A shadow token reference, or inline shadow layers. */
export type Shadow = Ref | ShadowLayer[];

export interface TypographyValue {
  fontFamily?: string | Ref;
  fontSize?: Dimension;
  /** 1 to 1000. */
  fontWeight?: number | Ref;
  /** A multiple of the font size (DTCG convention). */
  lineHeight?: number | Ref;
  letterSpacing?: Dimension;
}
/** A typography token reference, or inline values. */
export type Typography = Ref | TypographyValue;

/** A grid track: pixels, `auto`, or a fraction such as `1fr`. */
export type GridTrack = number | "auto" | `${number}fr`;

export interface Layout {
  direction?: "row" | "column" | "grid";
  gap?: Dimension;
  padding?: Spacing;
  /** Cross axis (CSS align-items). */
  align?: "start" | "center" | "end" | "stretch" | "baseline";
  /** Main axis (CSS justify-content). */
  justify?: "start" | "center" | "end" | "space-between";
  wrap?: boolean;
  /** Grid only. */
  columns?: GridTrack[];
  /** Grid only. */
  rows?: GridTrack[];
  rowGap?: Dimension;
}

/** Takes the node out of its parent's layout. */
export interface Position {
  type: "absolute";
  top?: Dimension;
  right?: Dimension;
  bottom?: Dimension;
  left?: Dimension;
}

// ---------- props ----------

interface PropBase {
  description?: string;
}
export interface StringProp extends PropBase { type: "string"; default?: string }
export interface NumberProp extends PropBase { type: "number"; default?: number }
export interface BooleanProp extends PropBase { type: "boolean"; default?: boolean }
export interface EnumProp extends PropBase {
  type: "enum";
  /** At least one; unique. */
  values: string[];
  default: string;
}
export interface ComponentProp extends PropBase {
  type: "component";
  /** Component names an instance may swap in. */
  allowed?: ComponentRef[];
  default?: ComponentRef;
}
/** Content an instance passes into the component. Placed with a box's `children: "{props.name}"`. */
export interface SlotProp extends PropBase {
  type: "slot";
  /** Components the content's top-level nodes may be instances of. */
  allowed?: ComponentRef[];
  /** Shown when an instance doesn't set the slot. Its node ids belong to the component's file. Empty if absent. */
  default?: Node[];
}
export type PropDefinition = StringProp | NumberProp | BooleanProp | EnumProp | ComponentProp | SlotProp;

/** A prop value a variant can set on an instance: a literal, or a reference to a prop of the enclosing component. */
export type PropValue = string | number | boolean;
/**
 * A prop value set on an instance: a `PropValue`, or for a slot prop, an array of nodes. Slot content belongs to
 * the file containing the instance: its ids are unique within that file, and names and assets resolve there.
 */
export type InstancePropValue = PropValue | Node[];

// ---------- nodes ----------

interface NodeBase {
  /** Stable and unique within the file. Editors keep it unchanged. */
  id: string;
  /** A label for people and agents. */
  name?: string;
  description?: string;
  $extensions?: Extensions;
}

export interface CommonStyle {
  visible?: boolean | PropRef;
  /** 0 to 1. */
  opacity?: number;
  width?: Size;
  height?: Size;
  minWidth?: Dimension;
  maxWidth?: Dimension;
  minHeight?: Dimension;
  maxHeight?: Dimension;
  position?: Position;
  /** Grid children: how many columns to span. */
  gridColumn?: number;
  /** Grid children: how many rows to span. */
  gridRow?: number;
}

interface FrameStyle {
  fill?: Paint;
  border?: Border;
  radius?: Radius;
  shadow?: Shadow;
  clip?: boolean;
}

export interface BoxStyle extends FrameStyle {
  layout?: Layout;
}

/** A part of a rich text: literal text, or literal text with its own style and/or color. The text can't be a reference; style and color can be token references. */
export type TextRun =
  | string
  | { text: string; style: Typography; color?: Color }
  | { text: string; style?: Typography; color: Color };

export interface TextStyle {
  /** Literal text, `{props.name}`, or runs (at least one). */
  text?: string | TextRun[];
  style?: Typography;
  color?: Color;
  textAlign?: "start" | "center" | "end";
  /** Truncate with an ellipsis after this many lines. */
  maxLines?: number;
}

export interface BoxNode extends NodeBase, CommonStyle, BoxStyle {
  type: "box";
  /** Child nodes, or in a component, `{props.name}` for a slot prop. */
  children?: Node[] | PropRef;
}

export interface TextNode extends NodeBase, CommonStyle, TextStyle {
  type: "text";
  text: string | TextRun[];
}

export interface ImageNode extends NodeBase, CommonStyle, FrameStyle {
  type: "image";
  /** A path to an image file, relative to the project, or `{props.name}`. */
  src: string;
  alt?: string;
  fit?: "cover" | "contain" | "fill";
}

interface VectorBase extends NodeBase, CommonStyle {
  type: "vector";
  alt?: string;
  fill?: Color;
  stroke?: Color;
  strokeWidth?: Dimension;
}
/** A vector drawn from an `.svg` file, or from inline path data: exactly one of `src` and `path`. */
export type VectorNode =
  | (VectorBase & { /** A path to an .svg file, relative to the project, or `{props.name}`. */ src: string; path?: never })
  | (VectorBase & { /** SVG path data. */ path: string; src?: never });

export interface InstanceNode extends NodeBase, CommonStyle {
  type: "instance";
  /** A component name, or `{props.name}` for a component prop (instance swap). */
  component: ComponentRef | PropRef;
  /** Values for props the component declares. */
  props?: Record<string, InstancePropValue>;
}

export type Node = BoxNode | TextNode | ImageNode | VectorNode | InstanceNode;

/** Style properties a variant can set on a node: styles only, never structure (`id`, `type`, `children`, `component`). */
export interface NodePatch extends CommonStyle, BoxStyle, TextStyle {
  src?: string;
  alt?: string;
  fit?: "cover" | "contain" | "fill";
  path?: string;
  stroke?: Color;
  strokeWidth?: Dimension;
  props?: Record<string, PropValue>;
}

// ---------- files ----------

interface DesignFileBase {
  $schema?: string;
  /** Files that use slots must declare "0.2". A file without it is read as 0.1. */
  formatVersion?: "0.1" | "0.2";
  /** The file's path without the folder and extension: `forms/button` lives at `components/forms/button.json`. */
  name: string;
  description?: string;
  root: Node;
  $extensions?: Extensions;
}

/** A file under `components/`. */
export interface ComponentFile extends DesignFileBase {
  kind: "component";
  props?: Record<string, PropDefinition>;
  /**
   * Patches applied over the base tree when props match. Key: `prop=value` or `a=x,b=y` (all must match).
   * Value: node id -> the properties to replace.
   */
  variants?: Record<string, Record<string, NodePatch>>;
}

/** A file under `screens/`. Screens have no props or variants. */
export interface ScreenFile extends DesignFileBase {
  kind: "screen";
}

export type DesignFile = ComponentFile | ScreenFile;

/** `framesrc.config.json`. */
export interface ConfigFile {
  $schema?: string;
  /** Alias -> path to the library's project folder, relative to this file. */
  libraries?: Record<string, string>;
  $extensions?: Record<string, unknown>;
}
