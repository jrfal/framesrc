// Plugin main thread. The UI iframe talks to the local file server; this side talks to the document.

import type { ProjectBundle } from "./format";
import { importProject } from "./importer";
import { exportProject, findPage, PAGE_COMPONENTS, PAGE_SCREENS } from "./exporter";
import { Log } from "./log";
import { pulledBundle } from "./baseline";

figma.showUI(__html__, { width: 440, height: 560, themeColors: true });

(async () => {
  const server = (await figma.clientStorage.getAsync("server")) ?? "http://localhost:4400";
  figma.ui.postMessage({ type: "settings", server });
})();

type Msg =
  | { type: "pull"; bundle: ProjectBundle; force?: boolean }
  | { type: "push"; bundle: ProjectBundle }
  | { type: "save-settings"; server: string }
  | { type: "notify"; text: string; error?: boolean };

figma.ui.onmessage = async (msg: Msg) => {
  if (msg.type === "save-settings") { await figma.clientStorage.setAsync("server", msg.server); return; }
  if (msg.type === "notify") { figma.notify(msg.text, { error: msg.error }); return; }

  const log = new Log();
  try {
    if (msg.type === "pull") {
      // pulling rebuilds designs from the files; don't silently drop Figma edits that weren't pushed
      if (!msg.force && ((await findPage(PAGE_COMPONENTS)) || (await findPage(PAGE_SCREENS)))) {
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
    }
  } catch (e) {
    log.error((e as Error).stack ?? String(e));
    figma.notify(`Failed: ${(e as Error).message}`, { error: true });
    figma.ui.postMessage({ type: "failed", log: log.lines });
  }
};
