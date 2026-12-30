// Where designs live in the Figma file. Components are on the Components page, plus components on other pages
// that synced designs use (push exports those too and marks them). Screens can be on any page:
// a screen is a top-level frame (or one in a section) linked to a screen file by plugin data `design` and
// `kind: "screen"`. Pull links the frames it builds; other frames are linked with "Sync selected frames".

import { getData, setData, slug } from "./util";
import { Log } from "./log";

export const PAGE_COMPONENTS = "Components";
export const PAGE_SCREENS = "Screens"; // where pull puts screens that aren't in the file yet
export const PAGE_LIBRARIES = "Libraries"; // local copies of library components; never exported

/** The nodes a page syncs: its top-level nodes, and those inside sections (Figma's way to group frames on a page). */
export function topNodes(parent: { readonly children: readonly SceneNode[] }): SceneNode[] {
  return parent.children.flatMap((n) => (n.type === "SECTION" ? topNodes(n) : [n]));
}

/**
 * A page the plugin syncs, which pull marks with plugin data `page` so it can be renamed. Pages from pulls before
 * the mark existed: the one with this name holding designs of its kind, then any page holding them, then the name.
 */
export async function findPage(name: string): Promise<PageNode | undefined> {
  const pages = figma.root.children;
  const marked = pages.find((p) => getData(p, "page") === name);
  if (marked) return marked;
  const unmarked = pages.filter((p) => !getData(p, "page"));
  const kind = name === PAGE_COMPONENTS ? "component" : name === PAGE_SCREENS ? "screen" : undefined;
  if (kind) {
    const holding: PageNode[] = [];
    for (const p of unmarked) {
      await p.loadAsync();
      if (topNodes(p).some((n) => getData(n, "kind") === kind && !getData(n, "library"))) holding.push(p);
    }
    const found = holding.find((p) => p.name === name) ?? holding[0];
    if (found) return found;
  }
  return unmarked.find((p) => p.name === name);
}

/**
 * Every component synced to a component file: the components on the Components page, and components elsewhere
 * that push exported because a synced design uses them (plugin data `design`). Not library copies.
 */
export async function componentNodes(): Promise<(ComponentNode | ComponentSetNode)[]> {
  const isComp = (n: BaseNode): n is ComponentNode | ComponentSetNode => n.type === "COMPONENT" || n.type === "COMPONENT_SET";
  const compPage = await findPage(PAGE_COMPONENTS);
  const libPage = await findPage(PAGE_LIBRARIES);
  const out: (ComponentNode | ComponentSetNode)[] = [];
  if (compPage) { await compPage.loadAsync(); out.push(...topNodes(compPage).filter(isComp)); }
  for (const page of figma.root.children) {
    if (page === compPage || page === libPage) continue;
    await page.loadAsync();
    for (const n of page.findAllWithCriteria({ types: ["COMPONENT", "COMPONENT_SET"] }))
      if (isComp(n) && n.parent?.type !== "COMPONENT_SET" && getData(n, "design") && !getData(n, "library")) out.push(n);
  }
  return out;
}

export const pageOf = (n: BaseNode): PageNode => {
  let p: BaseNode | null = n;
  while (p && p.type !== "PAGE") p = p.parent;
  return p as PageNode;
};

/** A frame linked to a screen file. */
export const isScreen = (n: BaseNode): n is FrameNode => n.type === "FRAME" && getData(n, "kind") === "screen" && !!getData(n, "design");
const canBeScreen = (n: SceneNode) => n.type === "FRAME" && (n.parent?.type === "PAGE" || n.parent?.type === "SECTION");

/** Every frame linked to a screen file, on any page. */
export async function screenFrames(): Promise<FrameNode[]> {
  const out: FrameNode[] = [];
  for (const page of figma.root.children) {
    await page.loadAsync();
    for (const n of topNodes(page)) if (isScreen(n)) out.push(n);
  }
  return out;
}

/** Screens this Figma file stopped syncing. Pull doesn't add them back. */
export const unsynced = (): string[] => getData<string[]>(figma.root, "unsynced") ?? [];
const setUnsynced = (names: Iterable<string>) => {
  const list = [...new Set(names)].sort();
  setData(figma.root, "unsynced", list.length ? list : undefined);
};

/** A screen name from a layer name: "Settings / Profile" -> "settings/profile". */
export const screenName = (layer: string) => layer.split("/").map(slug).join("/");

/** Link frames to screen files, named after the layers. The next push writes them. */
export async function linkFrames(nodes: readonly SceneNode[], log: Log) {
  const taken = new Set((await screenFrames()).map((f) => getData<string>(f, "design")!));
  for (const n of await componentNodes()) taken.add(getData<string>(n, "design") ?? slug(n.name));
  const off = new Set(unsynced());
  for (const n of nodes) {
    if (isScreen(n)) { log.info(`"${n.name}" already syncs to screens/${getData<string>(n, "design")}.json`); continue; }
    if (!canBeScreen(n)) {
      log.warn(`"${n.name}" isn't a frame at the top of a page or in a section, so it can't be a screen`);
      continue;
    }
    const base = screenName(n.name);
    let name = base;
    for (let i = 2; taken.has(name); i++) name = `${base}-${i}`;
    taken.add(name);
    off.delete(name);
    setData(n, "design", name);
    setData(n, "kind", "screen");
    setData(n, "placed", true); // pull leaves it where it is
    log.info(`"${n.name}" syncs to screens/${name}.json; push to write it`);
  }
  setUnsynced(off);
}

/** Unlink screen frames. Their files stay in the repo (push never deletes), and pull won't add them back. */
export function unlinkFrames(nodes: readonly SceneNode[], log: Log) {
  const off = new Set(unsynced());
  for (const n of nodes) {
    if (!isScreen(n)) continue;
    const name = getData<string>(n, "design")!;
    for (const k of ["design", "kind", "pulled"]) setData(n, k, undefined);
    off.add(name);
    log.info(`"${n.name}" no longer syncs; screens/${name}.json stays in the repo, and pull won't add it to this file`);
  }
  setUnsynced(off);
}

/** Every linked frame, in page order, for the UI's list of synced frames. */
export async function syncedFrames() {
  return (await screenFrames()).map((f) => ({ id: f.id, name: f.name, page: pageOf(f).name, design: getData<string>(f, "design")! }));
}

/** Select a frame, on whatever page it's on, and scroll to it. */
export async function showNode(id: string): Promise<boolean> {
  const node = await figma.getNodeByIdAsync(id);
  if (!node || node.type === "PAGE" || node.type === "DOCUMENT" || node.removed) return false;
  const page = pageOf(node);
  if (figma.currentPage !== page) await figma.setCurrentPageAsync(page);
  page.selection = [node as SceneNode];
  figma.viewport.scrollAndZoomIntoView([node as SceneNode]);
  return true;
}

/** What the selection means for syncing, for the UI. */
export function selectionInfo() {
  const sel = figma.currentPage.selection;
  return {
    synced: sel.filter(isScreen).map((n) => getData<string>(n, "design")!),
    ids: sel.filter(isScreen).map((n) => n.id),
    linkable: sel.filter((n) => !isScreen(n) && canBeScreen(n)).length,
    other: sel.filter((n) => !isScreen(n) && !canBeScreen(n)).length,
  };
}
