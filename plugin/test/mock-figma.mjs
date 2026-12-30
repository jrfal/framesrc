// A small in-memory stand-in for the Figma plugin API: just enough surface for importer/exporter tests.
// It stores properties faithfully but does not compute auto-layout sizes.

let nextId = 1;
const newId = () => `${nextId}:${nextId++}`;
const registry = new Map();
const mixed = Symbol("mixed");

class Base {
  constructor(type) {
    this.id = newId(); this.type = type; this.name = type; this.parent = null;
    this._data = {}; this.visible = true; this.opacity = 1;
    this.x = 0; this.y = 0; this.width = 100; this.height = 100;
    this.componentPropertyReferences = null;
    this.boundVariables = {};
    this.removed = false;
    registry.set(this.id, this);
  }
  getSharedPluginData(ns, k) { return this._data[`${ns}:${k}`] ?? ""; }
  setSharedPluginData(ns, k, v) { this._data[`${ns}:${k}`] = v; }
  remove() {
    if (this.parent) this.parent.children.splice(this.parent.children.indexOf(this), 1);
    this.parent = null; this.removed = true; registry.delete(this.id);
    for (const c of this.children ?? []) c.remove?.();
  }
  _get(f) { return f === "characters" ? this._chars : this[f]; }
  // like Figma's resize: children with SCALE constraints scale along
  resize(w, h) {
    const sx = this.width ? w / this.width : 1, sy = this.height ? h / this.height : 1;
    for (const c of this.children ?? []) {
      if (c.constraints?.horizontal === "SCALE") { c.x = (c.x ?? 0) * sx; c.width *= sx; }
      if (c.constraints?.vertical === "SCALE") { c.y = (c.y ?? 0) * sy; c.height *= sy; }
    }
    this.width = w; this.height = h;
  }
  rescale(f) { this.width *= f; this.height *= f; }
  setBoundVariable(field, v) {
    const alias = v ? { type: "VARIABLE_ALIAS", id: v.id } : undefined;
    if (field === "cornerRadius") for (const k of ["topLeftRadius", "topRightRadius", "bottomLeftRadius", "bottomRightRadius"]) this.boundVariables[k] = alias;
    else this.boundVariables[field] = alias;
  }
}

// Like Figma: a layer becomes a slot frame through componentPropertyReferences.slotContentId, which only frames
// without grid layout accept (the errors are Figma's names).
Object.defineProperty(Base.prototype, "componentPropertyReferences", {
  get() { return this._refs ?? null; },
  set(v) {
    if (v?.slotContentId) {
      if (!["FRAME", "SLOT"].includes(this.type)) throw new Error("cannotApplySlotPropertyToNonFrameNode");
      if (this.layoutMode === "GRID") throw new Error("cannotApplySlotPropertyToFrameWithGrid");
    }
    this._refs = v;
  },
});
// an instance's sublayer (id "I…"): Figma only lets you add layers to the ones that are slot frames
const isSublayer = (n) => typeof n.id === "string" && n.id.startsWith("I") && n.type !== "INSTANCE";
class Parent extends Base {
  constructor(type) { super(type); this.children = []; }
  _canAdd() { if (isSublayer(this) && !this._refs?.slotContentId) throw new Error(`can't add a layer to instance sublayer ${this.id}, which isn't a slot`); }
  appendChild(n) { this._canAdd(); if (n.parent) n.parent.children.splice(n.parent.children.indexOf(n), 1); n.parent = this; this.children.push(n); }
  insertChild(i, n) { this._canAdd(); if (n.parent) n.parent.children.splice(n.parent.children.indexOf(n), 1); n.parent = this; this.children.splice(i, 0, n); }
  findAll(fn) { const out = []; const walk = (n) => { for (const c of n.children ?? []) { if (fn(c)) out.push(c); walk(c); } }; walk(this); return out; }
  findAllWithCriteria({ types }) { return this.findAll((n) => !types || types.includes(n.type)); }
}

const geometry = (o) => Object.assign(o, {
  fills: [], strokes: [], effects: [], strokeWeight: 1, strokeAlign: "INSIDE", dashPattern: [],
  strokeTopWeight: 1, strokeRightWeight: 1, strokeBottomWeight: 1, strokeLeftWeight: 1,
  _radius: [0, 0, 0, 0], effectStyleId: "", constraints: { horizontal: "MIN", vertical: "MIN" },
  layoutPositioning: "AUTO", layoutSizingHorizontal: "FIXED", layoutSizingVertical: "FIXED",
  minWidth: null, maxWidth: null, minHeight: null, maxHeight: null, gridColumnSpan: 1, gridRowSpan: 1,
});
function radiusProps(proto) {
  Object.defineProperty(proto, "cornerRadius", {
    get() { return this._radius.every((r) => r === this._radius[0]) ? this._radius[0] : mixed; },
    set(v) { this._radius = [v, v, v, v]; },
  });
  ["topLeftRadius", "topRightRadius", "bottomRightRadius", "bottomLeftRadius"].forEach((k, i) =>
    Object.defineProperty(proto, k, { get() { return this._radius[i]; }, set(v) { this._radius[i] = v; } }));
  const orig = Object.getOwnPropertyDescriptor(proto, "strokeWeight");
  if (!orig) {
    Object.defineProperty(proto, "strokeWeight", {
      get() { const w = [this.strokeTopWeight, this.strokeRightWeight, this.strokeBottomWeight, this.strokeLeftWeight]; return w.every((x) => x === w[0]) ? w[0] : mixed; },
      set(v) { this.strokeTopWeight = this.strokeRightWeight = this.strokeBottomWeight = this.strokeLeftWeight = v; },
    });
  }
  proto.setEffectStyleIdAsync = async function (id) { this.effectStyleId = id; this.effects = registry.get(id).effects; };
}

class Frame extends Parent {
  constructor(type = "FRAME") {
    super(type);
    const g = geometry({});
    delete g.strokeWeight;
    Object.assign(this, g);
    this.fills = [{ type: "SOLID", color: { r: 1, g: 1, b: 1 } }];
    this.clipsContent = true;
    Object.assign(this, {
      layoutMode: "NONE", itemSpacing: 0, counterAxisSpacing: 0, paddingTop: 0, paddingRight: 0, paddingBottom: 0, paddingLeft: 0,
      primaryAxisAlignItems: "MIN", counterAxisAlignItems: "MIN", layoutWrap: "NO_WRAP",
      gridRowGap: 0, gridColumnGap: 0, gridAutoTracks: "NONE", gridItemsPositioning: "MANUAL",
      gridColumnSizes: [], gridRowSizes: [], description: "",
    });
  }
  set gridColumnCount(n) { this.gridColumnSizes = Array.from({ length: n }, () => ({ type: "FLEX", value: 1 })); }
  get gridColumnCount() { return this.gridColumnSizes.length; }
  set gridRowCount(n) { this.gridRowSizes = Array.from({ length: n }, () => ({ type: "FLEX", value: 1 })); }
  get gridRowCount() { return this.gridRowSizes.length; }
  async exportAsync() { return `<svg xmlns="http://www.w3.org/2000/svg"><!-- ${this._svg ?? this.name} --></svg>`; } // tests set _svg for the shape
}
radiusProps(Frame.prototype);

// Publishing (test helper `publish`) and importing by key stand in for Figma team libraries.
const publishable = (proto) => {
  proto.getPublishStatusAsync = async function () { return this._published ? "CURRENT" : "UNPUBLISHED"; };
};

class Component extends Frame {
  constructor() { super("COMPONENT"); this.key = `key-${this.id}`; this._defs = {}; this._n = 0; this.remote = false; }
  get componentPropertyDefinitions() {
    if (this.parent?.type === "COMPONENT_SET") return this.parent.componentPropertyDefinitions;
    return this._defs;
  }
  get variantProperties() {
    if (this.parent?.type !== "COMPONENT_SET") return null;
    return Object.fromEntries(this.name.split(",").map((p) => p.trim().split("=")));
  }
  addComponentProperty(name, type, def, opts = {}) { const k = `${name}#${newId()}`; // unique in the file, like Figma's
    this._defs[k] = { type, defaultValue: def, ...opts }; return k; }
  editComponentProperty(k, v) { Object.assign(this._defs[k], v); return k; }
  deleteComponentProperty(k) { delete this._defs[k]; }
  createInstance() { const i = new Instance(this); return i; }
}

class ComponentSet extends Frame {
  constructor() { super("COMPONENT_SET"); this.key = `key-${this.id}`; this._defs = {}; this._n = 0; this.fills = []; this.remote = false; }
  get defaultVariant() { return this.children[0]; }
  get componentPropertyDefinitions() {
    const out = { ...this._defs };
    const variantKeys = new Map();
    for (const c of this.children) for (const [k, v] of Object.entries(c.variantProperties)) {
      if (!variantKeys.has(k)) variantKeys.set(k, []);
      if (!variantKeys.get(k).includes(v)) variantKeys.get(k).push(v);
    }
    const def = this.children[0]?.variantProperties ?? {};
    for (const [k, opts] of variantKeys) out[k] = { type: "VARIANT", defaultValue: def[k], variantOptions: opts };
    return out;
  }
  addComponentProperty(name, type, def, opts = {}) { const k = `${name}#${newId()}`; // unique in the file, like Figma's
    this._defs[k] = { type, defaultValue: def, ...opts }; return k; }
  editComponentProperty(k, v) { Object.assign(this._defs[k], v); return k; }
  deleteComponentProperty(k) { delete this._defs[k]; }
}

// Fields the mock compares to report `overrides`. Real Figma tracks more; these cover what tests edit.
const OVERRIDE_FIELDS = ["characters", "visible", "opacity", "fills", "strokes", "effects", "fontName", "fontSize", "width", "height", "itemSpacing", "paddingTop", "paddingRight", "paddingBottom", "paddingLeft"];
const SKIP_CLONE = new Set(["id", "parent", "children", "removed", "_base", "main", "_values"]);
// A sublayer of an instance: a copy of the main component's node, remembering where it came from.
// Like Figma, its id is "I<instance id>;<source id>".
function cloneSublayer(src, inst) {
  const n = src.type === "INSTANCE" ? new Instance(src.main) : new src.constructor(src.type);
  registry.delete(n.id);
  n.id = `I${inst.id};${src.id}`;
  registry.set(n.id, n);
  for (const [k, v] of Object.entries(src)) if (!SKIP_CLONE.has(k)) n[k] = structuredClone(v);
  n._base = {};
  if (src.type === "INSTANCE") n._values = structuredClone(src._values);
  // a nested instance copies its source's sublayers, so overrides made inside the main component count as inherited
  if (src.children) { for (const c of [...(n.children ?? [])]) c.remove(); n.children = []; for (const c of src.children) { const k = cloneSublayer(c, inst); k.parent = n; n.children.push(k); } }
  for (const f of OVERRIDE_FIELDS) if (n._get(f) !== undefined) n._base[f] = JSON.stringify(n._get(f));
  if (n.type === "INSTANCE") Object.assign(n._base, { main: n.main, _values: JSON.stringify(n._values) });
  return n;
}

publishable(Component.prototype);
publishable(ComponentSet.prototype);

class Instance extends Frame {
  constructor(main) {
    super("INSTANCE");
    this.main = main; this.fills = []; this.name = main.name; this.width = main.width; this.height = main.height;
    // like Figma: an instance starts with its main component's layout and sizing
    for (const k of ["layoutMode", "layoutSizingHorizontal", "layoutSizingVertical", "itemSpacing", "paddingTop", "paddingRight", "paddingBottom", "paddingLeft", "primaryAxisAlignItems", "counterAxisAlignItems"]) this[k] = main[k];
    this._values = {};
    this.syncChildren();
  }
  // rebuild sublayers from the main component (on creation and variant switch), then apply prop values
  syncChildren() {
    for (const c of [...this.children]) c.remove();
    for (const c of this.main.children ?? []) this.appendChild(cloneSublayer(c, this));
    this.applyValues();
  }
  applyValues() {
    const props = this.componentProperties;
    for (const n of this.findAll((x) => x.componentPropertyReferences)) {
      const r = n.componentPropertyReferences;
      if (r.characters && props[r.characters]) n._chars = String(props[r.characters].value);
      if (r.visible && props[r.visible]) n.visible = Boolean(props[r.visible].value);
      // like Figma: a swap set on this instance replaces the bound nested instance's main component outright,
      // without keeping the variant properties it had (so the importer has to pick the matching variant)
      if (r.mainComponent && n.type === "INSTANCE" && r.mainComponent in this._values) {
        const m = registry.get(String(this._values[r.mainComponent]));
        if (m && n.main !== m) { n.main = m; n.syncChildren(); }
      }
    }
  }
  // like Figma: direct overrides inside this instance (prop-driven changes show up too; inherited ones don't).
  // A sublayer counts as overridden where it differs from the values it was cloned with, so edits to the
  // main component (which Figma would propagate) don't show up here.
  get overrides() {
    const out = [];
    for (const n of this.findAll((x) => x._base)) {
      const fields = OVERRIDE_FIELDS.filter((f) => f in n._base && JSON.stringify(n._get(f)) !== n._base[f]);
      if (n.type === "INSTANCE" && (n.main !== n._base.main || JSON.stringify(n._values) !== n._base._values)) fields.push("componentProperties");
      if (fields.length) out.push({ id: n.id, overriddenFields: fields });
    }
    return out;
  }
  get owner() { return this.main.parent?.type === "COMPONENT_SET" ? this.main.parent : this.main; }
  get componentProperties() {
    const out = {};
    for (const [k, d] of Object.entries(this.owner.componentPropertyDefinitions)) {
      const value = d.type === "VARIANT" ? this.main.variantProperties[k] : (k in this._values ? this._values[k] : d.defaultValue);
      out[k] = { type: d.type, value };
    }
    return out;
  }
  setProperties(p) {
    for (const [k, v] of Object.entries(p)) {
      const d = this.owner.componentPropertyDefinitions[k];
      if (!d) throw new Error(`no property ${k}`);
      if (d.type === "VARIANT") {
        const want = { ...this.main.variantProperties, [k]: v };
        const m = this.owner.children.find((c) => Object.entries(want).every(([a, b]) => c.variantProperties[a] === b));
        if (!m) throw new Error(`no variant for ${JSON.stringify(want)}`);
        this.main = m;
        this.syncChildren();
      } else this._values[k] = v;
    }
    this.applyValues();
  }
  async getMainComponentAsync() { return this.main; }
  // like Figma: an instance reads its main component's plugin data where it has none of its own
  getSharedPluginData(ns, k) { return this._data[`${ns}:${k}`] ?? this.main.getSharedPluginData(ns, k); }
}

// Text styles can differ per character, as in Figma: node-level fields read figma.mixed when ranges differ,
// setting one applies it to all the text, and setRange* applies to [start, end).
const TEXT_FIELDS = ["fontName", "fontSize", "lineHeight", "letterSpacing", "textStyleId", "fills"];
class Text extends Base {
  constructor() {
    super("TEXT");
    this._style = {}; // node-wide values of the per-character fields (accessors below)
    this._ranges = []; // [{ start, end, props }], later ones win
    geometry(this);
    delete this.strokeWeight;
    this.strokeWeight = 1;
    Object.assign(this, {
      _chars: "", fontName: { family: "Inter", style: "Regular" }, fontSize: 12, lineHeight: { unit: "AUTO" },
      letterSpacing: { unit: "PERCENT", value: 0 }, textAutoResize: "WIDTH_AND_HEIGHT", textAlignHorizontal: "LEFT",
      textTruncation: "DISABLED", maxLines: null, textStyleId: "", layoutSizingHorizontal: "HUG", layoutSizingVertical: "HUG", fills: [{ type: "SOLID", color: { r: 0, g: 0, b: 0 } }],
    });
  }
  get characters() { return this._chars; }
  set characters(v) {
    if (!loadedFonts.has(`${this.fontName.family}|${this.fontName.style}`)) throw new Error(`font not loaded: ${this.fontName.family} ${this.fontName.style}`);
    this._chars = v;
    this._ranges = []; // simplification: new text takes the node-wide style
  }
  _at(i) {
    const out = { ...this._style };
    for (const r of this._ranges) if (i >= r.start && i < r.end) Object.assign(out, r.props);
    return out;
  }
  _setRange(start, end, props) {
    if (start < 0 || end > this._chars.length || start >= end) throw new Error(`bad range ${start}-${end}`);
    if (props.fontName && !loadedFonts.has(`${props.fontName.family}|${props.fontName.style}`)) throw new Error(`font not loaded: ${props.fontName.family} ${props.fontName.style}`);
    this._ranges.push({ start, end, props: structuredClone(props) });
  }
  async setTextStyleIdAsync(id) {
    const s = registry.get(id);
    Object.assign(this, { textStyleId: id, fontName: s.fontName, fontSize: s.fontSize, lineHeight: s.lineHeight, letterSpacing: s.letterSpacing });
  }
  async setRangeTextStyleIdAsync(start, end, id) {
    const s = registry.get(id);
    this._setRange(start, end, { textStyleId: id, fontName: s.fontName, fontSize: s.fontSize, lineHeight: s.lineHeight, letterSpacing: s.letterSpacing });
  }
  // changing a font property of a range detaches it from its text style, as in Figma
  setRangeFontName(start, end, v) { this._setRange(start, end, { fontName: v, textStyleId: "" }); }
  setRangeFontSize(start, end, v) { this._setRange(start, end, { fontSize: v, textStyleId: "" }); }
  setRangeLineHeight(start, end, v) { this._setRange(start, end, { lineHeight: v, textStyleId: "" }); }
  setRangeLetterSpacing(start, end, v) { this._setRange(start, end, { letterSpacing: v, textStyleId: "" }); }
  setRangeFills(start, end, v) { this._setRange(start, end, { fills: v }); }
  getStyledTextSegments(fields) {
    const out = [];
    for (let i = 0; i < this._chars.length; i++) {
      const props = Object.fromEntries(fields.map((f) => [f, this._at(i)[f]]));
      const last = out[out.length - 1];
      if (last && JSON.stringify(fields.map((f) => last[f])) === JSON.stringify(fields.map((f) => props[f]))) { last.end = i + 1; last.characters += this._chars[i]; }
      else out.push({ characters: this._chars[i], start: i, end: i + 1, ...structuredClone(props) });
    }
    return out;
  }
  getRangeFontName(start) { return this._at(start).fontName; }
  getRangeFontSize(start) { return this._at(start).fontSize; }
  getRangeLineHeight(start) { return this._at(start).lineHeight; }
  getRangeLetterSpacing(start) { return this._at(start).letterSpacing; }
}
for (const f of TEXT_FIELDS) Object.defineProperty(Text.prototype, f, {
  get() {
    const values = new Set([JSON.stringify(this._style[f]), ...this._ranges.filter((r) => f in r.props && r.end <= this._chars.length).map((r) => JSON.stringify(r.props[f]))]);
    return values.size > 1 ? mixed : this._style[f];
  },
  set(v) { this._style[f] = v; for (const r of this._ranges) delete r.props[f]; },
});

class Rect extends Base { constructor() { super("RECTANGLE"); geometry(this); delete this.strokeWeight; } }
radiusProps(Rect.prototype);
class Vector extends Base {
  constructor() { super("VECTOR"); geometry(this); }
  async exportAsync() { return `<svg xmlns="http://www.w3.org/2000/svg"><!-- ${this._svg ?? this.name} --></svg>`; } // tests set _svg for the shape
}

// a section groups top-level frames on a page; like Figma, it has no auto layout
class Section extends Parent { constructor() { super("SECTION"); this.name = "Section"; } }

class Page extends Parent {
  constructor(name) { super("PAGE"); this.name = name; this.selection = []; }
  async loadAsync() {}
}

// ---- variables & styles ----
class Collection {
  constructor(name) { this.id = `VC:${newId()}`; this.key = `ckey-${this.id}`; this.remote = false; this.name = name; this.modes = [{ modeId: `m:${newId()}`, name: "Mode 1" }]; this._data = {}; registry.set(this.id, this); }
  remove() { registry.delete(this.id); for (const v of all(Variable).filter((x) => x.variableCollectionId === this.id)) v.remove(); }
  get defaultModeId() { return this.modes[0].modeId; }
  renameMode(id, name) { this.modes.find((m) => m.modeId === id).name = name; }
  getSharedPluginData(ns, k) { return this._data[`${ns}:${k}`] ?? ""; }
  setSharedPluginData(ns, k, v) { this._data[`${ns}:${k}`] = v; }
}
// Like Figma, a variable's name is unique within its collection: creating or renaming to a taken name throws.
const nameTaken = (name, collectionId, self) => [...registry.values()].some((x) => x instanceof Variable && x !== self && x.variableCollectionId === collectionId && x._name === name);
class Variable {
  get name() { return this._name; }
  set name(v) { if (v !== this._name && nameTaken(v, this.variableCollectionId, this)) throw new Error("in set_name: duplicate variable name"); this._name = v; }
  constructor(name, collection, type) {
    if (nameTaken(name, collection.id)) throw new Error("in createVariable: duplicate variable name");
    this.id = `VariableID:${newId()}`; this.key = `vkey-${this.id}`; this.remote = false; this._name = name; this.variableCollectionId = collection.id; this.resolvedType = type;
    this.valuesByMode = {}; this.description = ""; this._data = {}; registry.set(this.id, this);
  }
  setValueForMode(m, v) { if (this.remote) throw new Error("can't change a remote variable"); this.valuesByMode[m] = v; }
  remove() { registry.delete(this.id); }
  getSharedPluginData(ns, k) { return this._data[`${ns}:${k}`] ?? ""; }
  setSharedPluginData(ns, k, v) { this._data[`${ns}:${k}`] = v; }
}
class Style {
  constructor(type) { this.id = `S:${newId()}`; this.key = `skey-${this.id}`; this.remote = false; this.type = type; this.name = ""; this.description = ""; this._data = {}; registry.set(this.id, this); }
  remove() { registry.delete(this.id); }
  getSharedPluginData(ns, k) { return this._data[`${ns}:${k}`] ?? ""; }
  setSharedPluginData(ns, k, v) { this._data[`${ns}:${k}`] = v; }
}

const loadedFonts = new Set();
const images = new Map();
publishable(Collection.prototype);
publishable(Variable.prototype);
publishable(Style.prototype);
// local ones only: imported library items are registered too, but Figma doesn't list them as local
const all = (cls) => [...registry.values()].filter((x) => x instanceof cls && !x.remote);

// Marks a file's components and component sets as published, so they can be imported into other files.
export function publish(nodes) { for (const n of nodes) n._published = true; }

// `library`: published components other files can import, as returned by `publish`ed nodes of an earlier
// install. Like Figma, an imported component is remote: read-only, and not on any local page.
export function installFigma({ library = [] } = {}) {
  registry.clear(); loadedFonts.clear(); images.clear();
  const byKey = new Map(library.filter((n) => n._published).map((n) => [n.key, n]));
  const byKeyOf = (cls) => new Map(library.filter((n) => n instanceof cls && n._published).map((n) => [n.key, n]));
  const importItem = (cls, what) => async (key) => {
    const n = byKeyOf(cls).get(key);
    if (!n) throw new Error(`no published ${what} with key ${key}`);
    n.remote = true;
    registry.set(n.id, n);
    return n;
  };
  const importByKey = (type) => async (key) => {
    const n = byKey.get(key);
    if (!n || n.type !== type) throw new Error(`no published ${type.toLowerCase().replace("_", " ")} with key ${key}`);
    n.remote = true;
    const reg = (x) => { registry.set(x.id, x); (x.children ?? []).forEach(reg); };
    reg(n);
    return n;
  };
  const root = new Parent("DOCUMENT");
  const first = new Page("Page 1");
  root.appendChild(first);
  globalThis.figma = {
    mixed, root,
    currentPage: first,
    // events: tests fire them with figma._emit("selectionchange")
    _handlers: {},
    on: (ev, fn) => { (figma._handlers[ev] ??= []).push(fn); },
    _emit: (ev) => { for (const fn of figma._handlers[ev] ?? []) fn(); },
    setCurrentPageAsync: async (page) => { await page.loadAsync?.(); figma.currentPage = page; figma._emit("currentpagechange"); },
    // the mock doesn't draw, so the viewport only remembers what it was asked to show
    viewport: { scrollAndZoomIntoView(nodes) { this.shown = nodes; } },
    createPage: () => { const p = new Page("Page"); root.appendChild(p); return p; },
    createSection: () => { const s = new Section(); figma.currentPage.appendChild(s); return s; },
    createFrame: () => new Frame(),
    createComponent: () => new Component(),
    createText: () => new Text(),
    createRectangle: () => new Rect(),
    createVector: () => new Vector(),
    createNodeFromSvg: (svg) => {
      const f = new Frame(); f.fills = [];
      const v = new Vector();
      v.fills = svg.includes('fill="none"') ? [] : [{ type: "SOLID", color: { r: 0, g: 0, b: 0 } }];
      v.strokes = svg.includes("stroke=") ? [{ type: "SOLID", color: { r: 0, g: 0, b: 0 } }] : [];
      f.appendChild(v);
      const m = svg.match(/width="(\d+)"[^>]*height="(\d+)"/);
      if (m) { f.width = +m[1]; f.height = +m[2]; v.x = 0; v.y = 0; v.width = +m[1]; v.height = +m[2]; } // like Figma: the shape spans the SVG's box
      return f;
    },
    combineAsVariants: (comps, parent) => {
      const set = new ComponentSet();
      parent.appendChild(set);
      for (const c of comps) set.appendChild(c);
      return set;
    },
    createImage: (bytes) => { const hash = `img${bytes.length}-${bytes[bytes.length - 1]}`; images.set(hash, bytes); return { hash }; },
    getImageByHash: (h) => ({ getBytesAsync: async () => images.get(h) }),
    base64Decode: (s) => new Uint8Array(Buffer.from(s, "base64")),
    base64Encode: (b) => Buffer.from(b).toString("base64"),
    listAvailableFontsAsync: async () => ["Regular", "Medium", "Semi Bold", "Bold"].map((style) => ({ fontName: { family: "Inter", style } })),
    loadFontAsync: async (f) => { loadedFonts.add(`${f.family}|${f.style}`); },
    getLocalTextStylesAsync: async () => all(Style).filter((s) => s.type === "TEXT"),
    getLocalEffectStylesAsync: async () => all(Style).filter((s) => s.type === "EFFECT"),
    createTextStyle: () => new Style("TEXT"),
    createEffectStyle: () => new Style("EFFECT"),
    getStyleByIdAsync: async (id) => registry.get(id) ?? null,
    getNodeByIdAsync: async (id) => registry.get(id) ?? null,
    importComponentByKeyAsync: importByKey("COMPONENT"),
    importComponentSetByKeyAsync: importByKey("COMPONENT_SET"),
    importStyleByKeyAsync: importItem(Style, "style"),
    teamLibrary: {
      getVariablesInLibraryCollectionAsync: async (key) => {
        const c = byKeyOf(Collection).get(key);
        if (!c) throw new Error(`no published collection with key ${key}`);
        return library.filter((v) => v instanceof Variable && v._published && v.variableCollectionId === c.id)
          .map((v) => ({ name: v.name, key: v.key, resolvedType: v.resolvedType }));
      },
    },
    notify: () => {},
    variables: {
      getLocalVariableCollectionsAsync: async () => all(Collection),
      getLocalVariablesAsync: async () => all(Variable),
      createVariableCollection: (n) => new Collection(n),
      createVariable: (n, c, t) => new Variable(n, c, t),
      createVariableAlias: (v) => ({ type: "VARIABLE_ALIAS", id: v.id }),
      setBoundVariableForPaint: (p, field, v) => ({ ...p, boundVariables: { ...(p.boundVariables ?? {}), [field]: { type: "VARIABLE_ALIAS", id: v.id } } }),
      getVariableByIdAsync: async (id) => registry.get(id) ?? null,
      getVariableCollectionByIdAsync: async (id) => registry.get(id) ?? null,
      importVariableByKeyAsync: importItem(Variable, "variable"),
    },
  };
  return globalThis.figma;
}
