// Plugin main thread. The UI iframe talks to the local file server (npx framesrc serve); this side talks to the document.

import type { ProjectBundle } from "./format";
import { importProject } from "./importer";
import { exportProject } from "./exporter";
import { findPage, screenFrames, linkFrames, unlinkFrames, selectionInfo, PAGE_COMPONENTS } from "./pages";
import { Log } from "./log";
import { pulledBundle } from "./baseline";

figma.showUI(__html__, { width: 440, height: 600, themeColors: true });

// the UI shows which selected frames sync, and offers to link or unlink them
const postSelection = () => figma.ui.postMessage({ type: "selection", ...selectionInfo() });
figma.on("selectionchange", postSelection);
figma.on("currentpagechange", postSelection);
postSelection();

type Msg =
  | { type: "pull"; bundle: ProjectBundle; force?: boolean }
  | { type: "push"; bundle: ProjectBundle }
  | { type: "link" }
  | { type: "unlink" }
  | { type: "notify"; text: string; error?: boolean };

figma.ui.onmessage = async (msg: Msg) => {
  if (msg.type === "notify") { figma.notify(msg.text, { error: msg.error }); return; }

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
      figma.ui.postMessage({ type: "pulled", log: log.lines });
    } else if (msg.type === "push") {
      const changes = await exportProject(msg.bundle, log);
      figma.ui.postMessage({ type: "changes", changes, log: log.lines });
    } else if (msg.type === "link" || msg.type === "unlink") {
      const sel = figma.currentPage.selection;
      if (msg.type === "link") await linkFrames(sel, log);
      else unlinkFrames(sel, log);
      figma.ui.postMessage({ type: "linked", log: log.lines });
      postSelection();
    }
  } catch (e) {
    log.error((e as Error).stack ?? String(e));
    figma.notify(`Failed: ${(e as Error).message}`, { error: true });
    figma.ui.postMessage({ type: "failed", log: log.lines });
  }
};
