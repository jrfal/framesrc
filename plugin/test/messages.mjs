// Drives the built plugin (dist/code.js) through the same messages the UI sends.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { installFigma } from "./mock-figma.mjs";

const project = process.argv[2];
const read = (p) => JSON.parse(readFileSync(join(project, p), "utf8"));
const bundle = {
  tokens: { "tokens/base.tokens.json": read("tokens/base.tokens.json") },
  designs: Object.fromEntries(["components/forms/button.json", "components/display/user-card.json", "screens/team.json"].map((p) => [p, read(p)])),
  assets: Object.fromEntries(["assets/icons/arrow-right.svg", "assets/images/avatar-placeholder.png"].map((p) => [p, readFileSync(join(project, p)).toString("base64")])),
};

const figma = installFigma();
const sent = [];
let resolveNext;
figma.showUI = () => {};
figma.ui = { postMessage: (m) => { sent.push(m); if (m.type !== "settings") resolveNext?.(m); } };
figma.clientStorage = { getAsync: async () => undefined, setAsync: async () => {} };
globalThis.__html__ = "";
new Function(readFileSync("dist/code.js", "utf8"))();
const send = (m) => new Promise((r) => { resolveNext = r; figma.ui.onmessage(m); });

let fail = 0;
const check = (ok, msg) => { console.log(`${ok ? "PASS" : "FAIL"}  ${msg}`); if (!ok) fail++; };

let r = await send({ type: "pull", bundle });
check(r.type === "pulled", `first pull imports (${r.type})`);
r = await send({ type: "pull", bundle });
check(r.type === "pulled", `pull with nothing unpushed goes straight through (${r.type})`);
const screens = figma.root.children.find((p) => p.name === "Screens");
const title = screens.children[0].findAll((n) => n.type === "TEXT" && n.characters === "Team")[0];
title.characters = "Edited in Figma";
r = await send({ type: "pull", bundle });
check(r.type === "confirm-pull" && r.files.includes("screens/team.json"), `pull pauses when Figma has unpushed edits (${r.type}: ${r.files})`);
r = await send({ type: "push", bundle });
check(r.type === "changes" && r.changes.json["screens/team.json"]?.root.children[0].children[0].text === "Edited in Figma", "push returns the edited screen");
r = await send({ type: "pull", bundle, force: true });
const after = screens.children[0].findAll((n) => n.type === "TEXT" && n.characters === "Team").length;
check(r.type === "pulled" && after === 1, "forced pull restores the repo version");
// a direct override inside an instance never reaches a file, but pull would still wipe it: it must pause too
const byId = (root, id) => root.findAll((n) => n.getSharedPluginData("framesrc", "id") === JSON.stringify(id));
const label = byId(byId(byId(screens.children[0], "card-ada")[0], "follow")[0], "label")[0];
label._chars = "Unfollow";
r = await send({ type: "pull", bundle });
check(r.type === "confirm-pull" && r.files.length === 0 && r.dropped?.length === 1 && r.dropped[0].includes('"label"'),
  `pull pauses for an instance override the format can't save (${r.type}: files ${r.files}, dropped ${r.dropped})`);
r = await send({ type: "pull", bundle, force: true });
const relabel = byId(byId(byId(screens.children[0], "card-ada")[0], "follow")[0], "label")[0];
check(r.type === "pulled" && relabel.characters === "Follow", `forced pull resets the override (${relabel?.characters})`);
console.log(fail ? `${fail} failed` : "all passed");
process.exit(fail ? 1 : 0);
