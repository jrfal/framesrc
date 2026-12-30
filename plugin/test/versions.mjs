// Format versions (SPEC.md §11): pull refuses files in a version the plugin doesn't support, and push never
// writes over one. Drives the built plugin (dist/code.js) through the messages the UI sends.
import { readFileSync } from "node:fs";
import { installFigma } from "./mock-figma.mjs";

const figma = installFigma();
let resolveNext;
figma.showUI = () => {};
figma.ui = { postMessage: (m) => { if (m.type !== "selection" && m.type !== "synced") resolveNext?.(m); } };
globalThis.__html__ = "";
new Function(readFileSync("dist/code.js", "utf8"))();
const send = (m) => new Promise((r) => { resolveNext = r; figma.ui.onmessage(m); });
let fail = 0;
const check = (ok, msg) => { console.log(`${ok ? "PASS" : "FAIL"}  ${msg}`); if (!ok) fail++; };
const errors = (r) => r.log.filter((l) => l.level === "error").map((l) => l.msg).join(" | ");
const frames = () => figma.root.children.flatMap((p) => p.findAll((n) => n.type === "FRAME" && n.getSharedPluginData("framesrc", "kind") === '"screen"'));
const textNode = (t) => figma.root.children.flatMap((p) => p.findAll((n) => n.type === "TEXT" && n.characters === t))[0];

const label = (text, version) => ({
  ...(version ? { formatVersion: version } : {}), kind: "component", name: "label",
  root: { id: "root", type: "text", text, style: { fontFamily: "Inter", fontSize: 12, fontWeight: 400 }, color: "#222222" },
});
const screen = (name, text, version) => ({
  ...(version ? { formatVersion: version } : {}), kind: "screen", name,
  root: { id: "root", type: "box", width: 200, layout: { direction: "column" }, children: [
    { id: "title", type: "text", text, style: { fontFamily: "Inter", fontSize: 12, fontWeight: 400 }, color: "#222222" },
  ] },
});
const bundle = (designs, deps) => ({ root: "/p", tokens: {}, designs, assets: {}, ...(deps ? { libraries: { ds: "ds:" }, deps } : {}) });

// a project file in an unknown version stops the pull before anything is built
let r = await send({ type: "pull", bundle: bundle({ "screens/home.json": screen("home", "Home", "0.2"), "screens/next.json": screen("next", "Next", "0.3") }) });
check(r.type === "failed" && /screens\/next\.json \(0\.3\)/.test(errors(r)) && !/home/.test(errors(r)), `pull refuses a file in an unsupported version and names it (${errors(r)})`);
check(frames().length === 0, `nothing is built when pull refuses (${frames().length} screens)`);
r = await send({ type: "pull", bundle: bundle({ "screens/next.json": screen("next", "Next", "0.3") }), force: true });
check(r.type === "failed", `Pull anyway refuses too (${r.type})`);

// so does one in a library
r = await send({ type: "pull", bundle: bundle({ "screens/home.json": screen("home", "Home") }, { "ds:": { tokens: {}, designs: { "components/label.json": label("Hi", "1.0") }, assets: {} } }) });
check(r.type === "failed" && /ds:components\/label\.json \(1\.0\)/.test(errors(r)), `pull refuses a library file in an unsupported version (${errors(r)})`);

// 0.1, 0.2 and no formatVersion at all are fine
const ok = bundle({ "screens/home.json": screen("home", "Home"), "screens/about.json": screen("about", "About", "0.1"), "screens/team.json": screen("team", "Team", "0.2") });
r = await send({ type: "pull", bundle: ok });
check(r.type === "pulled" && frames().length === 3, `pull reads 0.1, 0.2 and files without formatVersion (${r.type}, ${frames().length} screens; ${errors(r)})`);

// push leaves a repo file in an unknown version alone, and still writes the others
textNode("Home").characters = "Home, edited";
textNode("Team").characters = "Team, edited";
const newer = structuredClone(ok);
newer.designs["screens/team.json"].formatVersion = "0.3";
r = await send({ type: "push", bundle: newer });
const written = Object.keys(r.changes.json);
check(r.type === "changes" && !written.includes("screens/team.json") && written.includes("screens/home.json"),
  `push doesn't write over a file in an unsupported version, and writes the rest (${written})`);
check(r.log.some((l) => l.level === "warn" && /screens\/team\.json is framesrc 0\.3/.test(l.msg)), "push says why it left that file unchanged");
check(r.changes.json["screens/home.json"]?.formatVersion === undefined, `push keeps a file's missing formatVersion missing (${r.changes.json["screens/home.json"]?.formatVersion})`);

console.log(fail ? `${fail} failed` : "all passed");
process.exit(fail ? 1 : 0);
