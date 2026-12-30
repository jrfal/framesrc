// Screens on any page, linked explicitly: drives the built plugin (dist/code.js) through the messages the UI sends.
import { readFileSync, readdirSync, statSync, existsSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { installFigma } from "./mock-figma.mjs";

const project = "../example";
const walk = (dir, test) => !existsSync(dir) ? [] : readdirSync(dir).flatMap((f) => { const p = join(dir, f); return statSync(p).isDirectory() ? walk(p, test) : test(p) ? [p] : []; });
const rel = (p) => relative(project, p).split(sep).join("/");
const read = (p) => JSON.parse(readFileSync(p, "utf8"));
const bundle = {
  tokens: Object.fromEntries(walk(join(project, "tokens"), (p) => p.endsWith(".tokens.json")).map((p) => [rel(p), read(p)])),
  designs: Object.fromEntries(["components", "screens"].flatMap((d) => walk(join(project, d), (p) => p.endsWith(".json"))).map((p) => [rel(p), read(p)])),
  assets: Object.fromEntries(walk(join(project, "assets"), () => true).map((p) => [rel(p), readFileSync(p).toString("base64")])),
};

const figma = installFigma();
let selection = null, synced = null;
let resolveNext;
figma.showUI = () => {};
figma.ui = { postMessage: (m) => { if (m.type === "selection") { selection = m; return; } if (m.type === "synced") { synced = m.frames; return; } resolveNext?.(m); } };
figma.clientStorage = { getAsync: async () => undefined, setAsync: async () => {} };
globalThis.__html__ = "";
new Function(readFileSync("dist/code.js", "utf8"))();
const send = (m) => new Promise((r) => { resolveNext = r; figma.ui.onmessage(m); });
const select = (page, nodes) => { figma.currentPage = page; page.selection = nodes; figma._emit("selectionchange"); };

let fail = 0;
const check = (ok, msg) => { console.log(`${ok ? "PASS" : "FAIL"}  ${msg}`); if (!ok) fail++; };
const data = (n, k) => { const v = n.getSharedPluginData("framesrc", k); return v ? JSON.parse(v) : undefined; };
const page = (name) => figma.root.children.find((p) => p.name === name);
const teamFrames = () => figma.root.children.flatMap((p) => p.findAll((n) => data(n, "design") === "team" && n.type === "FRAME"));
const pages = () => figma.root.children.map((p) => p.name).join(",");

let r = await send({ type: "pull", bundle });
check(r.type === "pulled" && teamFrames().length === 1 && teamFrames()[0].parent === page("Screens"), `first pull puts new screens on the Screens page (${pages()})`);
const listed = () => (synced ?? []).map((f) => `${f.name}@${f.page}=${f.design}`).join(", ");
check(synced?.length === 1 && synced[0].design === "team" && synced[0].page === "Screens" && synced[0].id === teamFrames()[0].id, `after a pull the UI lists the synced frames (${listed()})`);

// a synced screen can live on any page
const flows = figma.createPage(); flows.name = "Flows";
const team = teamFrames()[0];
flows.appendChild(team);
r = await send({ type: "pull", bundle });
check(r.type === "pulled", `pull goes through after moving a screen to another page (${r.type}: ${r.files ?? ""})`);
const changed = structuredClone(bundle);
changed.designs["screens/team.json"].root.children[0].children[0].text = "Changed in the repo";
r = await send({ type: "pull", bundle: changed });
check(r.type === "pulled" && teamFrames().length === 1 && teamFrames()[0].parent === flows && page("Screens").children.length === 0
  && flows.findAll((n) => n.type === "TEXT" && n.characters === "Changed in the repo").length === 1,
  `pull updates a screen on another page in place (${teamFrames().length} team frames, ${page("Screens").children.length} on Screens)`);
r = await send({ type: "push", bundle: changed });
check(r.type === "changes" && Object.keys(r.changes.json).length === 0, `push reads a screen on another page (${Object.keys(r.changes.json)})`);
r = await send({ type: "pull", bundle, force: true });

// frames sync only when linked
const sketch = figma.createFrame(); sketch.name = "Settings / Profile"; page("Screens").appendChild(sketch);
const scratch = figma.createFrame(); scratch.name = "Scratch"; flows.appendChild(scratch);
r = await send({ type: "push", bundle });
check(Object.keys(r.changes.json).length === 0, `push ignores frames that aren't linked, even on the Screens page (${Object.keys(r.changes.json)})`);
select(page("Screens"), [sketch]);
check(selection?.linkable === 1 && selection.synced.length === 0, `the UI hears about a selected frame that isn't synced (${JSON.stringify(selection)})`);
r = await send({ type: "link" });
check(r.type === "linked" && data(sketch, "design") === "settings/profile" && data(sketch, "kind") === "screen", `linking names the screen after the layer (${data(sketch, "design")})`);
check(selection?.synced?.[0] === "settings/profile" && selection.linkable === 0, `the UI hears the selection is synced now (${JSON.stringify(selection)})`);
check(synced?.some((f) => f.design === "settings/profile" && f.name === "Settings / Profile" && f.page === "Screens") && synced.length === 2, `the list shows a newly linked frame (${listed()})`);
check(selection?.ids?.[0] === sketch.id, `the UI hears which listed frame is selected (${JSON.stringify(selection?.ids)})`);
// clicking a row selects the frame on its own page and scrolls to it
await figma.ui.onmessage({ type: "show", id: teamFrames()[0].id });
check(figma.currentPage === flows && flows.selection[0] === teamFrames()[0] && figma.viewport.shown?.[0] === teamFrames()[0] && selection.ids?.[0] === teamFrames()[0].id,
  `showing a listed frame switches to its page and selects it (${figma.currentPage.name}, ${flows.selection.map((n) => n.name)})`);
// a renamed frame shows its new name once the selection changes
teamFrames()[0].name = "Team members";
select(flows, [teamFrames()[0]]);
await new Promise((res) => setTimeout(res, 0));
check(synced?.some((f) => f.name === "Team members" && f.design === "team"), `a renamed frame shows its new name in the list (${listed()})`);
teamFrames()[0].name = "team";
r = await send({ type: "push", bundle });
const out = r.changes.json["screens/settings/profile.json"];
check(out?.kind === "screen" && out.name === "settings/profile" && Object.keys(r.changes.json).length === 1, `push writes a linked frame as a new screen file (${Object.keys(r.changes.json)})`);
// a name that's taken gets a suffix
const another = figma.createFrame(); another.name = "Team"; flows.appendChild(another);
select(flows, [another]);
r = await send({ type: "link" });
check(data(another, "design") === "team-2", `linking a frame whose name is taken adds a suffix (${data(another, "design")})`);
// layers that can't be screens
const inner = figma.createFrame(); inner.name = "Inner"; scratch.appendChild(inner);
select(flows, [inner]);
check(selection.other === 1 && selection.linkable === 0, `the UI hears a nested frame can't be a screen (${JSON.stringify(selection)})`);
r = await send({ type: "link" });
check(!data(inner, "design") && r.log.some((l) => l.level === "warn" && /can't be a screen/.test(l.msg)), "linking a nested frame warns and does nothing");
// a frame in a section can be linked
const section = figma.createSection(); flows.appendChild(section);
const inSection = figma.createFrame(); inSection.name = "Onboarding"; section.appendChild(inSection);
select(flows, [inSection]);
r = await send({ type: "link" });
check(data(inSection, "design") === "onboarding", `a frame in a section can be linked (${data(inSection, "design")})`);
for (const n of [another, inSection, scratch]) n.remove();

// stopping: the file stays, pull doesn't add it back, push doesn't complain
select(flows, [teamFrames()[0]]);
r = await send({ type: "unlink" });
check(r.type === "linked" && teamFrames().length === 0, "stop syncing unlinks the frame");
check(!synced?.some((f) => f.design === "team"), `an unlinked frame leaves the list (${listed()})`);
r = await send({ type: "push", bundle });
check(!r.log.some((l) => /"team" is in the repo but not in Figma/.test(l.msg)) && !r.changes.json["screens/team.json"],
  `push doesn't warn about a screen this file stopped syncing (${r.log.map((l) => l.msg)})`);
r = await send({ type: "pull", bundle, force: true });
check(r.type === "pulled" && teamFrames().length === 0 && r.log.some((l) => /stopped syncing them: team/.test(l.msg)), `pull doesn't add back a screen this file stopped syncing (${teamFrames().length} team frames)`);
// linking a frame with the name again syncs it again
const old = flows.children.find((n) => n.name === "team");
select(flows, [old]);
r = await send({ type: "link" });
check(data(old, "design") === "team", `relinking a frame named like the screen syncs it again (${data(old, "design")})`);
r = await send({ type: "pull", bundle, force: true });
check(r.type === "pulled" && teamFrames().length === 1 && teamFrames()[0] === old, `pull rebuilds the relinked frame in place (${teamFrames().length})`);

console.log(fail ? `${fail} failed` : "all passed");
process.exit(fail ? 1 : 0);
