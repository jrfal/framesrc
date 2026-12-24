// What the last pull put into Figma. Before pulling again, the plugin compares Figma with this,
// not with the incoming files: a file that changed in the repo isn't an unpushed Figma edit.
import type { DesignFile, ProjectBundle } from "./format";
import { getData, setData, type PluginDataMixinLike } from "./util";
import { PAGE_COMPONENTS, PAGE_SCREENS, findPage, topNodes } from "./exporter";

// plugin data entries are capped at 100 kB; a bigger file isn't remembered, and the check falls back to the incoming file
const MAX = 90_000;
const fits = (v: unknown) => JSON.stringify(v).length <= MAX;

export function rememberDesign(top: PluginDataMixinLike, path: string, d: DesignFile) {
  setData(top, "pulled", fits(d) ? { path, file: d } : undefined);
}

export function rememberTokens(tokens: Record<string, unknown>) {
  for (const p of getData<string[]>(figma.root, "pulledTokens") ?? []) setData(figma.root, `pulled:${p}`, undefined);
  const kept = Object.keys(tokens).filter((p) => fits(tokens[p]));
  for (const p of kept) setData(figma.root, `pulled:${p}`, tokens[p]);
  setData(figma.root, "pulledTokens", kept);
}

/** The bundle with each file replaced by what the last pull put into Figma, where that is known. */
export async function pulledBundle(bundle: ProjectBundle): Promise<ProjectBundle> {
  const tokens: Record<string, unknown> = { ...bundle.tokens };
  for (const p of getData<string[]>(figma.root, "pulledTokens") ?? []) {
    const t = getData<unknown>(figma.root, `pulled:${p}`);
    if (t !== undefined) tokens[p] = t;
  }
  const designs: Record<string, DesignFile> = { ...bundle.designs };
  for (const name of [PAGE_COMPONENTS, PAGE_SCREENS]) {
    const page = await findPage(name);
    if (!page) continue;
    await page.loadAsync();
    for (const top of topNodes(page)) {
      const pulled = getData<{ path: string; file: DesignFile }>(top, "pulled");
      if (!pulled) continue;
      // the repo may have renamed the file; key by name, which is what the export matches on
      for (const [p, d] of Object.entries(designs)) if (d.name === pulled.file.name && p !== pulled.path) delete designs[p];
      designs[pulled.path] = pulled.file;
    }
  }
  return { ...bundle, tokens, designs };
}
