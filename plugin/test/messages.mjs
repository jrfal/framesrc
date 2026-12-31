// Drives the built plugin (dist/code.js) through the same messages the UI sends.
import { readFileSync, readdirSync, statSync, existsSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { installFigma } from "./mock-figma.mjs";

// every file of the project, as GET /project sends them (lib/serve.mjs)
const project = process.argv[2];
const walk = (dir, test) => !existsSync(dir) ? [] : readdirSync(dir).flatMap((f) => { const p = join(dir, f); return statSync(p).isDirectory() ? walk(p, test) : test(p) ? [p] : []; });
const rel = (p) => relative(project, p).split(sep).join("/");
const read = (p) => JSON.parse(readFileSync(p, "utf8"));
const bundle = {
  tokens: Object.fromEntries(walk(join(project, "tokens"), (p) => p.endsWith(".tokens.json")).map((p) => [rel(p), read(p)])),
  designs: Object.fromEntries(["components", "screens"].flatMap((d) => walk(join(project, d), (p) => p.endsWith(".json"))).map((p) => [rel(p), read(p)])),
  assets: Object.fromEntries(walk(join(project, "assets"), () => true).map((p) => [rel(p), readFileSync(p).toString("base64")])),
};

const figma = installFigma();
const sent = [];
let resolveNext;
figma.showUI = () => {};
figma.ui = { postMessage: (m) => { sent.push(m); if (m.type !== "settings" && m.type !== "selection" && m.type !== "synced") resolveNext?.(m); } };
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
// an empty project (a new repo, served before its first push) pulls nothing and keeps what Figma has
const varsBefore = (await figma.variables.getLocalVariablesAsync()).length;
r = await send({ type: "pull", bundle: { root: "/new", tokens: {}, designs: {}, assets: {} } });
check(r.type === "pulled" && r.log.some((l) => l.msg.includes("nothing to pull")) && (await figma.variables.getLocalVariablesAsync()).length === varsBefore && varsBefore > 0,
  `pulling an empty project changes nothing (${r.type}, ${varsBefore} variables)`);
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
// real Figma can report a fixed size as overridden when it was only set to the value it had: nothing to save
const follow = byId(byId(screens.children[0], "card-ada")[0], "follow")[0];
follow._base.height = JSON.stringify(follow.height + 1); // the mock reports fields that differ from _base
const reported = screens.children[0].findAll((n) => n.type === "INSTANCE").some((i) => i.overrides.some((o) => o.id === follow.id && o.overriddenFields.includes("height")));
r = await send({ type: "push", bundle });
check(reported && follow.layoutSizingVertical === "FIXED" && r.changes.dropped.length === 0,
  `push ignores a size override that equals the source's size (${r.changes.dropped})`);
follow._base.height = JSON.stringify(follow.height);
follow.resize(follow.width, 50);
r = await send({ type: "push", bundle });
check(r.changes.dropped.some((m) => m.includes('"follow" has height')), `push still reports a size override that differs from the source's (${r.changes.dropped})`);
r = await send({ type: "pull", bundle, force: true });

// files that changed in the repo since the last pull aren't Figma edits: pull goes through and updates Figma
const changed = structuredClone(bundle);
changed.designs["screens/team.json"].root.children[0].children[0].text = "Changed in the repo";
const tokenPath = Object.keys(changed.tokens)[0];
const tokenFile = changed.tokens[tokenPath];
const firstToken = (g) => { for (const [k, v] of Object.entries(g)) if (!k.startsWith("$") && v && typeof v === "object") return "$value" in v ? v : firstToken(v); };
const tok = firstToken(tokenFile);
tok.$description = "changed in the repo";
r = await send({ type: "pull", bundle: changed });
const repoTitle = screens.children[0].findAll((n) => n.type === "TEXT" && n.characters === "Changed in the repo").length;
check(r.type === "pulled" && repoTitle === 1, `pull goes through when only the repo changed, and updates the screen (${r.type}: ${r.files ?? ""})`);
// a Figma edit still pauses the pull when the repo changed too
const changedTitle = screens.children[0].findAll((n) => n.type === "TEXT" && n.characters === "Changed in the repo")[0];
changedTitle.characters = "Edited in Figma again";
r = await send({ type: "pull", bundle });
check(r.type === "confirm-pull" && r.files.includes("screens/team.json"), `pull still pauses for a Figma edit after a repo change (${r.type}: ${r.files})`);
r = await send({ type: "pull", bundle, force: true });
// a file the repo removed isn't a Figma edit either
const fewer = structuredClone(bundle);
delete fewer.designs["screens/team.json"];
r = await send({ type: "pull", bundle: fewer });
check(r.type === "pulled", `pull goes through when the repo removed a file Figma hasn't changed (${r.type}: ${r.files ?? ""})`);

// renamed pages and frames moved into sections are still updated in place, not rebuilt on a new page
const teamFrames = () => figma.root.children.flatMap((p) => p.findAll((n) => n.getSharedPluginData("framesrc", "design") === '"team"'));
const pageCount = figma.root.children.length;
r = await send({ type: "pull", bundle, force: true });
screens.name = "App screens";
figma.root.children.find((p) => p.name === "Components").name = "Design system";
r = await send({ type: "pull", bundle: changed });
check(r.type === "pulled" && figma.root.children.length === pageCount && teamFrames().length === 1 && teamFrames()[0].parent === screens
  && screens.findAll((n) => n.type === "TEXT" && n.characters === "Changed in the repo").length === 1,
  `pull updates renamed pages in place (${r.type}: ${figma.root.children.map((p) => p.name)}, ${teamFrames().length} team frames)`);
// a page from a pull before pages were marked: found by the designs on it
for (const p of figma.root.children) p.setSharedPluginData("framesrc", "page", "");
r = await send({ type: "pull", bundle, force: true });
check(r.type === "pulled" && figma.root.children.length === pageCount && teamFrames().length === 1 && teamFrames()[0].parent === screens,
  `pull finds an unmarked renamed page by its designs (${figma.root.children.map((p) => p.name)}, ${teamFrames().length} team frames)`);
const section = figma.createSection();
screens.appendChild(section);
section.appendChild(teamFrames()[0]);
r = await send({ type: "pull", bundle });
check(r.type === "pulled", `pull goes through with a screen inside a section (${r.type}: ${r.files ?? ""})`);
r = await send({ type: "pull", bundle: changed });
check(r.type === "pulled" && teamFrames().length === 1 && teamFrames()[0].parent === section
  && section.findAll((n) => n.type === "TEXT" && n.characters === "Changed in the repo").length === 1,
  `pull updates a screen inside a section in place (${teamFrames().length} team frames, parent ${teamFrames()[0]?.parent?.type})`);
r = await send({ type: "push", bundle: changed });
check(r.type === "changes" && Object.keys(r.changes.json).length === 0, `push sees the screen inside a section (${Object.keys(r.changes?.json ?? {})})`);

// once Write files succeeds, the repo holds the pushed files: a pull right after a push must not take the
// pushed edits for unpushed ones (it used to pause and list the file just pushed)
{
  r = await send({ type: "pull", bundle: changed, force: true });
  const text = teamFrames()[0].findAll((n) => n.type === "TEXT" && n.characters === "Changed in the repo")[0];
  text.characters = "Edited in Figma";
  const color = (await figma.variables.getLocalVariablesAsync()).find((v) => v.resolvedType === "COLOR");
  const mode = Object.keys(color.valuesByMode)[0];
  color.setValueForMode(mode, { r: 0.5, g: 0.25, b: 0.75, a: 1 });
  r = await send({ type: "push", bundle: changed });
  const files = Object.keys(r.changes.json);
  check(files.includes("screens/team.json") && files.some((f) => f.endsWith(".tokens.json")), `push lists the edited screen and token file (${files})`);
  // the UI reports what the server wrote
  await figma.ui.onmessage({ type: "written", json: r.changes.json, written: files });
  const repo = structuredClone(changed);
  for (const f of files) (f.endsWith(".tokens.json") ? repo.tokens : repo.designs)[f] = r.changes.json[f];
  r = await send({ type: "pull", bundle: repo });
  check(r.type === "pulled", `pull right after a written push goes straight through (${r.type}: ${r.files ?? ""})`);
  check(teamFrames()[0].findAll((n) => n.type === "TEXT" && n.characters === "Edited in Figma").length === 1, "the pushed edit is still there after the pull");
  // a push that wasn't written (Cancel, or the write failed) leaves the edit unpushed
  teamFrames()[0].findAll((n) => n.type === "TEXT" && n.characters === "Edited in Figma")[0].characters = "Not written";
  r = await send({ type: "push", bundle: repo });
  r = await send({ type: "pull", bundle: repo });
  check(r.type === "confirm-pull" && r.files.includes("screens/team.json"), `pull still pauses for an edit whose push wasn't written (${r.type}: ${r.files ?? ""})`);
}

console.log(fail ? `${fail} failed` : "all passed");
process.exit(fail ? 1 : 0);
