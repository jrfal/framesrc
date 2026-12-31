// Plugin main thread. The UI iframe talks to the local file server (npx framesrc serve); this side talks to the document.

import type { ProjectBundle } from "./format";
import { importProject } from "./importer";
import { exportProject } from "./exporter";
import { findPage, screenFrames, linkFrames, unlinkFrames, selectionInfo, syncedFrames, showNode, PAGE_COMPONENTS } from "./pages";
import { Log } from "./log";
import { pulledBundle, rememberPushed } from "./baseline";
import { unsupportedFiles, keepSupported, updateHint } from "./versions";

figma.showUI(__html__, { width: 440, height: 600, themeColors: true });

// the UI shows which selected frames sync, and offers to link or unlink them
const postSelection = () => figma.ui.postMessage({ type: "selection", ...selectionInfo() });
// ...and lists every frame that syncs. Checking on selection changes catches renames and moves soon enough;
// the list reads only the pages' top nodes and sections
const postSynced = async () => figma.ui.postMessage({ type: "synced", frames: await syncedFrames() });
const onSelection = () => { postSelection(); postSynced().catch(() => {}); };
figma.on("selectionchange", onSelection);
figma.on("currentpagechange", onSelection);
onSelection();

type Msg =
  | { type: "pull"; bundle: ProjectBundle; force?: boolean }
  | { type: "push"; bundle: ProjectBundle }
  | { type: "link" }
  | { type: "unlink" }
  | { type: "show"; id: string }
  | { type: "written"; json: Record<string, unknown>; written: string[] }
  | { type: "notify"; text: string; error?: boolean };

figma.ui.onmessage = async (msg: Msg) => {
  if (msg.type === "notify") { figma.notify(msg.text, { error: msg.error }); return; }
  if (msg.type === "written") { await rememberPushed(msg.json, msg.written); return; }
  if (msg.type === "show") {
    if (!(await showNode(msg.id))) figma.notify("That frame isn't in this file any more");
    onSelection();
    return;
  }

  const log = new Log();
  try {
    if (msg.type === "pull") {
      // an empty project (a new repo) has nothing to pull, and pulling it would remove the tokens an earlier pull made
      if (!Object.keys(msg.bundle.tokens).length && !Object.keys(msg.bundle.designs).length) {
        log.info("The project has no design files yet, so there is nothing to pull. Push to create them from this Figma file.");
        figma.notify("Nothing to pull: the project is empty");
        figma.ui.postMessage({ type: "pulled", log: log.lines });
        return;
      }
      // a file in a format version this plugin doesn't know could be misread, and a later push would write that back
      const unknown = unsupportedFiles(msg.bundle);
      if (unknown.length) {
        log.error(`Pull stopped: ${unknown.length === 1 ? "this file is" : "these files are"} in a framesrc version this plugin doesn't support:\n${unknown.map((f) => `  ${f}`).join("\n")}\n${updateHint}`);
        figma.notify("Pull stopped: the project needs a newer plugin", { error: true });
        figma.ui.postMessage({ type: "failed", log: log.lines });
        return;
      }
      // pulling rebuilds designs from the files; don't silently drop Figma edits that weren't pushed
      if (!msg.force && ((await findPage(PAGE_COMPONENTS)) || (await screenFrames()).length)) {
        // compare Figma with what the last pull put there: files that changed in the repo since aren't Figma edits
        const pending = await exportProject(await pulledBundle(msg.bundle), new Log());
        const files = [...Object.keys(pending.json), ...Object.keys(pending.base64)];
        // direct instance overrides never reach a file, so push can't save them, but pull would still wipe them
        const dropped = pending.dropped ?? [];
        if (files.length || dropped.length) { figma.ui.postMessage({ type: "confirm-pull", files, dropped }); return; }
      }
      await importProject(msg.bundle, log);
      figma.notify(`Pulled from repo${log.warnings ? ` with ${log.warnings} warnings` : ""}`);
      await postSynced();
      figma.ui.postMessage({ type: "pulled", log: log.lines });
    } else if (msg.type === "push") {
      const changes = keepSupported(await exportProject(msg.bundle, log), msg.bundle, log);
      figma.ui.postMessage({ type: "changes", changes, log: log.lines });
    } else if (msg.type === "link" || msg.type === "unlink") {
      const sel = figma.currentPage.selection;
      if (msg.type === "link") await linkFrames(sel, log);
      else unlinkFrames(sel, log);
      await postSynced();
      postSelection();
      figma.ui.postMessage({ type: "linked", log: log.lines });
    }
  } catch (e) {
    log.error((e as Error).stack ?? String(e));
    figma.notify(`Failed: ${(e as Error).message}`, { error: true });
    figma.ui.postMessage({ type: "failed", log: log.lines });
  }
};
