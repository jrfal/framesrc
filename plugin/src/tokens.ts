// DTCG token files <-> Figma variables (simple types) and styles (typography, shadow).

import {
  NS, getData, setData, isRef, refPath, tokenToFigmaName, figmaNameToToken, dtcgColorToRGBA, rgbaToDtcg,
  dtcgDimToPx, toHex, deepEqual, clone, weightStyleNames, styleNameToWeight, slug, RGBA,
} from "./util";
import { Log } from "./log";
import { isLibraryKey } from "./libraries";

export interface FlatToken {
  file: string;
  path: string;
  type?: string;
  value: unknown;
  description?: string;
}

const VARIABLE_TYPES: Record<string, VariableResolvedDataType> = {
  color: "COLOR", dimension: "FLOAT", number: "FLOAT", fontWeight: "FLOAT", fontFamily: "STRING", duration: "FLOAT",
};

export function flattenTokens(files: Record<string, unknown>): Map<string, FlatToken> {
  const out = new Map<string, FlatToken>();
  for (const [file, data] of Object.entries(files)) {
    const walk = (node: unknown, path: string[], type?: string) => {
      if (!node || typeof node !== "object") return;
      const n = node as Record<string, unknown>;
      const t = (n.$type as string | undefined) ?? type;
      if ("$value" in n) {
        out.set(path.join("."), { file, path: path.join("."), type: t, value: n.$value, description: n.$description as string | undefined });
        return;
      }
      for (const [k, v] of Object.entries(n)) if (!k.startsWith("$")) walk(v, [...path, k], t);
    };
    walk(data, [], undefined);
  }
  // alias-only tokens inherit the type of what they point to
  for (const t of out.values()) {
    let cur: FlatToken | undefined = t;
    const seen = new Set<string>();
    while (cur && !cur.type && isRef(cur.value) && !seen.has(cur.path)) {
      seen.add(cur.path);
      cur = out.get(refPath(cur.value as string));
    }
    if (cur?.type) t.type = cur.type;
  }
  return out;
}

// Resolve aliases (including aliases inside composite values) to raw DTCG values.
export function resolveValue(tokens: Map<string, FlatToken>, value: unknown, depth = 0): unknown {
  if (depth > 20) throw new Error("token alias loop");
  if (isRef(value)) {
    const t = tokens.get(refPath(value));
    if (!t) throw new Error(`unknown token ${value}`);
    return resolveValue(tokens, t.value, depth + 1);
  }
  if (value && typeof value === "object" && !Array.isArray(value) && !("colorSpace" in value) && !("unit" in value)) {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, resolveValue(tokens, v, depth + 1)]));
  }
  if (Array.isArray(value)) return value.map((v) => resolveValue(tokens, v, depth + 1));
  return value;
}

// ------------------------------------------------------------------ import

export interface TokenIndex {
  tokens: Map<string, FlatToken>;
  variables: Map<string, Variable>;
  textStyles: Map<string, TextStyle>;
  effectStyles: Map<string, EffectStyle>;
  resolve(ref: string): unknown;
}

export function fontFor(t: { fontFamily?: unknown; fontWeight?: unknown }, available: Font[]): FontName {
  const family = Array.isArray(t.fontFamily) ? String(t.fontFamily[0]) : String(t.fontFamily ?? "Inter");
  const weight = typeof t.fontWeight === "number" ? t.fontWeight : 400;
  const styles = available.filter((f) => f.fontName.family === family).map((f) => f.fontName.style);
  const wanted = weightStyleNames(weight);
  const style = wanted.find((w) => styles.includes(w)) ?? (styles.includes("Regular") ? "Regular" : styles[0]);
  if (!style) return { family: "Inter", style: wanted.find((w) => ["Regular", "Medium", "Semi Bold", "Bold"].includes(w)) ?? "Regular" };
  return { family, style };
}

export function shadowToEffects(v: unknown, toRGBA: (c: unknown) => RGBA): Effect[] {
  const list = Array.isArray(v) ? v : [v];
  return list.map((s: Record<string, unknown>) => {
    const c = toRGBA(s.color);
    const base = {
      color: { r: c.r, g: c.g, b: c.b, a: c.a },
      offset: { x: dtcgDimToPx(s.offsetX), y: dtcgDimToPx(s.offsetY) },
      radius: dtcgDimToPx(s.blur),
      spread: s.spread !== undefined ? dtcgDimToPx(s.spread) : 0,
      visible: true,
      blendMode: "NORMAL" as BlendMode,
    };
    return s.inset ? ({ ...base, type: "INNER_SHADOW" } as InnerShadowEffect) : ({ ...base, type: "DROP_SHADOW", showShadowBehindNode: false } as DropShadowEffect);
  });
}

// Figma keys a library's token file records at its root (written by a push from the library's Figma file):
// "$extensions": { "com.figma": { "collection": "<variable collection key>", "styles": { "<token path>": "<style key>" } } }
interface FileKeys { collection?: string; styles?: Record<string, string> }
const fileKeysOf = (data: unknown): FileKeys =>
  (((data as Record<string, unknown> | undefined)?.$extensions as Record<string, unknown> | undefined)?.["com.figma"] as FileKeys | undefined) ?? {};

// Library tokens: link the published library's variables and styles where the files record keys.
// Whatever can't be linked is left out of the result, and importTokens makes a local copy of it.
async function linkLibraryTokens(files: Record<string, unknown>, tokens: Map<string, FlatToken>, log: Log) {
  const variables = new Map<string, Variable>();
  const textStyles = new Map<string, TextStyle>();
  const effectStyles = new Map<string, EffectStyle>();
  for (const [file, data] of Object.entries(files)) {
    if (!isLibraryKey(file)) continue;
    const keys = fileKeysOf(data);
    const own = [...tokens.values()].filter((t) => t.file === file);
    if (!keys.collection && !keys.styles) {
      if (own.length) log.info(`${file}: no Figma keys in the library file (publish the library and push from its Figma file); using local copies of its tokens`);
      continue;
    }
    if (keys.collection) {
      try {
        const published = new Map((await figma.teamLibrary.getVariablesInLibraryCollectionAsync(keys.collection)).map((v) => [v.name, v]));
        for (const t of own) {
          if (!(t.type && VARIABLE_TYPES[t.type])) continue;
          const lv = published.get(tokenToFigmaName(t.path));
          if (!lv) { log.warn(`{${t.path}}: not in the published library (republish it?); using a local copy`); continue; }
          try { variables.set(t.path, await figma.variables.importVariableByKeyAsync(lv.key)); }
          catch (e) { log.warn(`{${t.path}}: couldn't import the library variable (${(e as Error).message}); using a local copy`); }
        }
      } catch (e) {
        log.warn(`${file}: couldn't load the library's variables (${(e as Error).message}); using local copies. Is the library published and enabled in this file?`);
      }
    }
    for (const [path, key] of Object.entries(keys.styles ?? {})) {
      if (tokens.get(path)?.file !== file) continue;
      try {
        const st = await figma.importStyleByKeyAsync(key);
        if (st.type === "TEXT") textStyles.set(path, st as TextStyle);
        else if (st.type === "EFFECT") effectStyles.set(path, st as EffectStyle);
      } catch (e) { log.warn(`{${path}}: couldn't import the library style (${(e as Error).message}); using a local copy`); }
    }
  }
  return { variables, textStyles, effectStyles };
}

export async function importTokens(files: Record<string, unknown>, log: Log): Promise<TokenIndex> {
  const tokens = flattenTokens(files);
  const variables = new Map<string, Variable>();
  const textStyles = new Map<string, TextStyle>();
  const effectStyles = new Map<string, EffectStyle>();
  const linked = await linkLibraryTokens(files, tokens, log);

  const collections = await figma.variables.getLocalVariableCollectionsAsync();
  const allVars = await figma.variables.getLocalVariablesAsync();
  const varByToken = new Map(allVars.filter((v) => getData(v, "token")).map((v) => [getData<string>(v, "token")!, v]));

  // one collection per token file
  const collectionFor = new Map<string, VariableCollection>();
  const getCollection = (file: string) => {
    let c = collectionFor.get(file);
    if (c) return c;
    // a library's file ("ds:tokens/base.tokens.json") becomes "ds / base"
    const lib = file.match(/^([a-z0-9>-]+):/)?.[1];
    const stem = file.replace(/^[a-z0-9>-]+:/, "").replace(/^tokens\//, "").replace(/\.tokens\.json$/, "");
    const name = lib ? `${lib} / ${stem}` : stem;
    c = collections.find((x) => getData(x, "file") === file) ?? collections.find((x) => x.name === name);
    if (!c) {
      c = figma.variables.createVariableCollection(name);
      c.renameMode(c.modes[0].modeId, "Default");
      log.info(`created variable collection "${name}"`);
    }
    setData(c, "file", file);
    collectionFor.set(file, c);
    return c;
  };

  const variablesHas = (x: Variable) => [...variables.values()].includes(x);
  // pass 1: create variables
  for (const t of tokens.values()) {
    const rt = t.type && VARIABLE_TYPES[t.type];
    if (!rt) continue;
    const remote = linked.variables.get(t.path);
    if (remote) { variables.set(t.path, remote); continue; }
    const collection = getCollection(t.file);
    const name = tokenToFigmaName(t.path);
    let v = varByToken.get(t.path);
    if (v && (v.resolvedType !== rt || v.variableCollectionId !== collection.id)) { v.remove(); v = undefined; }
    // Names are unique in a collection, so a variable this plugin didn't make (by hand, by another plugin, or
    // copied from another file), or one left over from a deleted token, can already have this token's name.
    // Adopt it (layers bound to it stay bound) rather than fail to create a second one.
    if (!v) {
      const same = allVars.find((x) => x.variableCollectionId === collection.id && x.name === name && !variablesHas(x));
      const owner = same && getData<string>(same, "token");
      if (same && same.resolvedType === rt && !(owner && tokens.has(owner))) {
        v = same;
        if (owner) varByToken.delete(owner);
        log.info(`token {${t.path}}: using the existing variable "${name}"`);
      } else if (same) {
        log.warn(`token {${t.path}}: the collection "${collection.name}" already has a variable "${name}" that can't hold it (${same.resolvedType === rt ? `it belongs to token {${owner}}` : `it's a ${same.resolvedType} variable`}); rename or delete that variable, then pull again`);
        continue;
      }
    }
    try {
      if (!v) v = figma.variables.createVariable(name, collection, rt);
      v.name = name;
    } catch (e) {
      log.warn(`token {${t.path}}: couldn't create the variable "${name}" (${(e as Error).message})`);
      continue;
    }
    v.description = t.description ?? "";
    setData(v, "token", t.path);
    setData(v, "type", t.type);
    variables.set(t.path, v);
  }
  // pass 2: values (aliases need every variable to exist first)
  for (const t of tokens.values()) {
    const v = variables.get(t.path);
    if (!v || v.remote) continue; // a linked library variable gets its value from the library
    const modeId = getCollection(t.file).defaultModeId;
    try {
      if (isRef(t.value) && variables.get(refPath(t.value))) {
        v.setValueForMode(modeId, figma.variables.createVariableAlias(variables.get(refPath(t.value))!));
        continue;
      }
      const raw = resolveValue(tokens, t.value);
      if (t.type === "color") v.setValueForMode(modeId, dtcgColorToRGBA(raw));
      else if (t.type === "dimension") v.setValueForMode(modeId, dtcgDimToPx(raw));
      else if (t.type === "duration") v.setValueForMode(modeId, (raw as { value: number; unit: string }).unit === "s" ? (raw as { value: number }).value * 1000 : (raw as { value: number }).value);
      else if (t.type === "fontFamily") v.setValueForMode(modeId, Array.isArray(raw) ? String(raw[0]) : String(raw));
      else v.setValueForMode(modeId, Number(raw));
    } catch (e) {
      log.warn(`token {${t.path}}: ${(e as Error).message}`);
    }
  }
  // delete variables we created for tokens that no longer exist
  for (const [path, v] of varByToken) {
    if (!tokens.has(path) || !variables.has(path)) { log.info(`removed variable for deleted token {${path}}`); v.remove(); }
    else if (variables.get(path) !== v) { log.info(`removed local copy of {${path}}: linked to the library now`); v.remove(); }
  }
  // a library's collection is only needed for copies: drop it once everything in it links
  const left = new Set((await figma.variables.getLocalVariablesAsync()).map((v) => v.variableCollectionId));
  for (const c of collections) {
    const file = getData<string>(c, "file");
    if (file && isLibraryKey(file) && !left.has(c.id) && ![...collectionFor.values()].includes(c)) c.remove();
  }

  // composite tokens -> styles
  const available = await figma.listAvailableFontsAsync();
  const localText = await figma.getLocalTextStylesAsync();
  const localEffect = await figma.getLocalEffectStylesAsync();
  const seenText = new Set<string>(), seenEffect = new Set<string>();
  for (const t of tokens.values()) {
    try {
      const remote = linked.textStyles.get(t.path) ?? linked.effectStyles.get(t.path);
      if (remote) { (remote.type === "TEXT" ? textStyles : effectStyles).set(t.path, remote as TextStyle & EffectStyle); continue; }
      if (t.type === "typography") {
        const raw = resolveValue(tokens, t.value) as Record<string, unknown>;
        let s = localText.find((x) => getData(x, "token") === t.path) ?? localText.find((x) => x.name === tokenToFigmaName(t.path));
        if (!s) s = figma.createTextStyle();
        const font = fontFor(raw, available);
        await figma.loadFontAsync(font);
        s.name = tokenToFigmaName(t.path);
        s.description = t.description ?? "";
        s.fontName = font;
        if (raw.fontSize !== undefined) s.fontSize = dtcgDimToPx(raw.fontSize);
        s.lineHeight = typeof raw.lineHeight === "number" ? { unit: "PERCENT", value: raw.lineHeight * 100 } : { unit: "AUTO" };
        s.letterSpacing = { unit: "PIXELS", value: raw.letterSpacing !== undefined ? dtcgDimToPx(raw.letterSpacing) : 0 };
        setData(s, "token", t.path);
        setData(s, "file", t.file);
        textStyles.set(t.path, s);
        seenText.add(s.id);
      } else if (t.type === "shadow") {
        const raw = resolveValue(tokens, t.value);
        let s = localEffect.find((x) => getData(x, "token") === t.path) ?? localEffect.find((x) => x.name === tokenToFigmaName(t.path));
        if (!s) s = figma.createEffectStyle();
        s.name = tokenToFigmaName(t.path);
        s.description = t.description ?? "";
        s.effects = shadowToEffects(raw, dtcgColorToRGBA);
        setData(s, "token", t.path);
        setData(s, "file", t.file);
        effectStyles.set(t.path, s);
        seenEffect.add(s.id);
      }
    } catch (e) {
      log.warn(`token {${t.path}}: ${(e as Error).message}`);
    }
  }
  for (const s of [...localText, ...localEffect]) {
    if (getData(s, "token") && !seenText.has(s.id) && !seenEffect.has(s.id)) { log.info(`removed style for deleted token {${getData(s, "token")}}`); s.remove(); }
  }

  // remember which tokens came from files, so export can tell deletions from tokens it never managed
  setData(figma.root, "managedTokens", [...variables.keys(), ...textStyles.keys(), ...effectStyles.keys()]);

  return {
    tokens, variables, textStyles, effectStyles,
    resolve: (ref: string) => resolveValue(tokens, ref),
  };
}

// ------------------------------------------------------------------ export

interface ExportedToken { file: string; path: string; type: string; value: unknown; description: string }

async function variableValueToDtcg(v: Variable, type: string, log: Log): Promise<unknown> {
  const collection = await figma.variables.getVariableCollectionByIdAsync(v.variableCollectionId);
  const val = v.valuesByMode[collection!.defaultModeId];
  if (val && typeof val === "object" && "type" in val && val.type === "VARIABLE_ALIAS") {
    const target = await figma.variables.getVariableByIdAsync(val.id);
    if (!target) { log.warn(`variable ${v.name} aliases a missing variable`); return null; }
    return `{${getData<string>(target, "token") ?? figmaNameToToken(target.name)}}`;
  }
  if (type === "color") return rgbaToDtcg(val as RGBA);
  if (type === "dimension") return { value: val as number, unit: "px" };
  if (type === "duration") return { value: val as number, unit: "ms" };
  return val;
}

function guessType(v: Variable): string | undefined {
  if (v.resolvedType === "COLOR") return "color";
  if (v.resolvedType === "FLOAT") return /weight/i.test(v.name) ? "fontWeight" : "dimension";
  if (v.resolvedType === "STRING") return /font|family/i.test(v.name) ? "fontFamily" : undefined;
  return undefined;
}

export async function exportTokens(original: Record<string, unknown>, log: Log): Promise<Record<string, unknown>> {
  const out: ExportedToken[] = [];
  const collections = await figma.variables.getLocalVariableCollectionsAsync();
  const fileOfCollection = new Map(collections.map((c) => [c.id, getData<string>(c, "file") ?? `tokens/${slug(c.name)}.tokens.json`]));
  for (const c of collections) if (c.modes.length > 1) log.warn(`collection "${c.name}": only the default mode is exported (modes map to DTCG resolver sets, not supported yet)`);

  for (const v of await figma.variables.getLocalVariablesAsync()) {
    const type = getData<string>(v, "type") ?? guessType(v);
    if (!type) { log.warn(`variable "${v.name}" (${v.resolvedType}) has no DTCG equivalent; skipped`); continue; }
    out.push({
      file: fileOfCollection.get(v.variableCollectionId)!,
      path: getData<string>(v, "token") ?? figmaNameToToken(v.name),
      type, value: await variableValueToDtcg(v, type, log), description: v.description,
    });
  }
  for (const s of await figma.getLocalTextStylesAsync()) {
    const lh = s.lineHeight;
    out.push({
      file: getData<string>(s, "file") ?? "tokens/styles.tokens.json",
      path: getData<string>(s, "token") ?? figmaNameToToken(s.name),
      type: "typography",
      value: {
        fontFamily: s.fontName.family,
        fontSize: { value: s.fontSize, unit: "px" },
        fontWeight: styleNameToWeight(s.fontName.style),
        letterSpacing: { value: s.letterSpacing.unit === "PIXELS" ? s.letterSpacing.value : (s.letterSpacing.value / 100) * s.fontSize, unit: "px" },
        lineHeight: lh.unit === "PERCENT" ? Math.round(lh.value) / 100 : lh.unit === "PIXELS" ? Math.round((lh.value / s.fontSize) * 100) / 100 : 1.2,
      },
      description: s.description,
    });
  }
  for (const s of await figma.getLocalEffectStylesAsync()) {
    const shadows = s.effects.filter((e): e is DropShadowEffect | InnerShadowEffect => e.type === "DROP_SHADOW" || e.type === "INNER_SHADOW");
    if (shadows.length !== s.effects.length || !shadows.length) { log.warn(`effect style "${s.name}" isn't only shadows; skipped`); continue; }
    const vals = shadows.map((e) => ({
      color: rgbaToDtcg(e.color),
      offsetX: { value: e.offset.x, unit: "px" }, offsetY: { value: e.offset.y, unit: "px" },
      blur: { value: e.radius, unit: "px" }, spread: { value: e.spread ?? 0, unit: "px" },
      ...(e.type === "INNER_SHADOW" ? { inset: true } : {}),
    }));
    out.push({
      file: getData<string>(s, "file") ?? "tokens/styles.tokens.json",
      path: getData<string>(s, "token") ?? figmaNameToToken(s.name),
      type: "shadow", value: vals.length === 1 ? vals[0] : vals, description: s.description,
    });
  }
  // library tokens are copies of another project's files: never written back from here
  const own = out.filter((t) => !isLibraryKey(t.file));
  const files = mergeTokens(original, own, getData<string[]>(figma.root, "managedTokens") ?? [], log);
  await recordKeys(files, collections);
  return files;
}

// Published collections and styles record their keys at the root of their token file, so projects that
// use this one as a library can link to them (see linkLibraryTokens).
async function recordKeys(files: Record<string, unknown>, collections: VariableCollection[]) {
  const keys: Record<string, FileKeys> = {};
  for (const c of collections) {
    const file = getData<string>(c, "file");
    if (file && file in files && await c.getPublishStatusAsync() !== "UNPUBLISHED") (keys[file] ??= {}).collection = c.key;
  }
  for (const s of [...await figma.getLocalTextStylesAsync(), ...await figma.getLocalEffectStylesAsync()]) {
    const file = getData<string>(s, "file"), path = getData<string>(s, "token");
    if (file && path && file in files && await s.getPublishStatusAsync() !== "UNPUBLISHED") ((keys[file] ??= {}).styles ??= {})[path] = s.key;
  }
  for (const [file, k] of Object.entries(keys)) {
    const data = files[file] as Record<string, unknown>;
    const ext = { ...((data.$extensions as Record<string, unknown> | undefined) ?? {}) };
    const prev = (ext["com.figma"] as Record<string, unknown> | undefined) ?? {};
    // sorted, so the order doesn't depend on Figma's style order
    const styles = k.styles ? Object.fromEntries(Object.entries({ ...(prev.styles as Record<string, string> | undefined), ...k.styles }).sort(([a], [b]) => a.localeCompare(b))) : prev.styles;
    ext["com.figma"] = { ...prev, ...(k.collection ? { collection: k.collection } : {}), ...(styles ? { styles } : {}) };
    data.$extensions = ext;
  }
}

// Same meaning? Then keep the original spelling (avoids float/unit churn in diffs).
function sameValue(type: string, a: unknown, b: unknown): boolean {
  if (deepEqual(a, b)) return true;
  if (isRef(a) || isRef(b)) return false;
  try {
    if (type === "color") {
      const x = dtcgColorToRGBA(a), y = dtcgColorToRGBA(b);
      return toHex(x) === toHex(y) && Math.abs(x.a - y.a) < 0.005;
    }
    if (type === "dimension") return Math.abs(dtcgDimToPx(a) - dtcgDimToPx(b)) < 0.01;
    if (type === "typography" || type === "shadow") {
      if (Array.isArray(a) !== Array.isArray(b)) return false;
      const ao = a as Record<string, unknown>, bo = b as Record<string, unknown>;
      const keys = new Set([...Object.keys(ao), ...Object.keys(bo)]);
      const sub: Record<string, string> = { color: "color", fontFamily: "fontFamily", fontWeight: "number", lineHeight: "number", inset: "boolean" };
      return [...keys].every((k) => sameValue(sub[k] ?? "dimension", ao[k] ?? (k === "spread" || k === "letterSpacing" ? { value: 0, unit: "px" } : undefined), bo[k] ?? (k === "spread" || k === "letterSpacing" ? { value: 0, unit: "px" } : undefined)));
    }
  } catch { return false; }
  return false;
}

export function mergeTokens(original: Record<string, unknown>, exported: ExportedToken[], managed: string[], log: Log): Record<string, unknown> {
  const files: Record<string, Record<string, unknown>> = clone(original) as Record<string, Record<string, unknown>>;
  const before = flattenTokens(original);
  const exportedPaths = new Set(exported.map((t) => t.path));

  for (const t of exported) {
    if (t.value === null) continue;
    const prev = before.get(t.path);
    const file = prev?.file ?? t.file;
    files[file] ??= {};
    // walk/create groups, tracking the inherited $type
    let node: Record<string, unknown> = files[file];
    let inherited = node.$type as string | undefined;
    const parts = t.path.split(".");
    for (const p of parts.slice(0, -1)) {
      node[p] ??= {};
      node = node[p] as Record<string, unknown>;
      inherited = (node.$type as string | undefined) ?? inherited;
    }
    const leafKey = parts[parts.length - 1];
    const leaf = (node[leafKey] ??= {}) as Record<string, unknown>;
    if (!prev) leaf.$value = t.value;
    else if (isRef(prev.value) || isRef(t.value)) { if (prev.value !== t.value) leaf.$value = t.value; }
    // same meaning -> keep the original spelling (inner aliases, rem units, float precision)
    else if (!sameValue(t.type, resolveForCompare(before, prev.value), t.value)) leaf.$value = t.value;
    if ((leaf.$type ?? inherited) !== t.type) leaf.$type = t.type;
    if (t.description) leaf.$description = t.description;
    else delete leaf.$description;
    if (!prev) log.info(`new token {${t.path}} -> ${file}`);
  }
  for (const path of managed) {
    if (exportedPaths.has(path)) continue;
    const prev = before.get(path);
    if (!prev) continue;
    const parts = path.split(".");
    let node = files[prev.file] as Record<string, unknown>;
    for (const p of parts.slice(0, -1)) node = node?.[p] as Record<string, unknown>;
    if (node) { delete node[parts[parts.length - 1]]; log.info(`deleted token {${path}} (removed in Figma)`); }
  }
  return files;
}

function resolveForCompare(tokens: Map<string, FlatToken>, v: unknown): unknown {
  if (isRef(v)) return v;
  try { return resolveValue(tokens, v); } catch { return v; }
}

export { NS };
