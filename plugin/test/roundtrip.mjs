// Round-trip tests: real plugin code against the mock Figma API.
import { readFileSync, readdirSync, statSync, existsSync, writeFileSync, mkdirSync, rmSync, cpSync } from "node:fs";
import { join, relative, sep, dirname } from "node:path";
import { execSync } from "node:child_process";
import { installFigma } from "./mock-figma.mjs";
import { formatJson } from "../../lib/format-json.mjs";

const project = process.argv[2];
const { importProject, exportProject, Log } = await import("./dist/entry.mjs");

const walk = (dir, test) => !existsSync(dir) ? [] : readdirSync(dir).flatMap((f) => { const p = join(dir, f); return statSync(p).isDirectory() ? walk(p, test) : test(p) ? [p] : []; });
function bundle(root) {
  const rel = (p) => relative(root, p).split(sep).join("/");
  const read = (p) => JSON.parse(readFileSync(p, "utf8"));
  return {
    root,
    tokens: Object.fromEntries(walk(join(root, "tokens"), (p) => p.endsWith(".tokens.json")).map((p) => [rel(p), read(p)])),
    designs: Object.fromEntries(["components", "screens"].flatMap((d) => walk(join(root, d), (p) => p.endsWith(".json")).map((p) => [rel(p), read(p)]))),
    assets: Object.fromEntries(walk(join(root, "assets"), () => true).map((p) => [rel(p), readFileSync(p).toString("base64")])),
  };
}
const showLog = (log, label) => { for (const l of log.lines) if (l.level !== "info") console.log(`  [${label}] ${l.level}: ${l.msg}`); };
const changed = (c) => [...Object.keys(c.json), ...Object.keys(c.base64)];
let failures = 0;
const check = (ok, msg) => { console.log(`${ok ? "PASS" : "FAIL"}  ${msg}`); if (!ok) failures++; };
function writeChanges(dir, c) {
  for (const [p, d] of Object.entries(c.json)) { mkdirSync(dirname(join(dir, p)), { recursive: true }); writeFileSync(join(dir, p), formatJson(d)); }
  for (const [p, b] of Object.entries(c.base64)) { mkdirSync(dirname(join(dir, p)), { recursive: true }); writeFileSync(join(dir, p), Buffer.from(b, "base64")); }
}
const findById = (root, id) => root.findAll ? root.findAll((n) => n.getSharedPluginData("framesrc", "id") === JSON.stringify(id)) : [];

// 1. pull, push without edits
let figma = installFigma();
const b = bundle(project);
let log = new Log();
await importProject(b, log); showLog(log, "pull");
check(!log.lines.some((l) => l.level === "error"), "pull completes without errors");
log = new Log();
let c = await exportProject(b, log); showLog(log, "push");
check(changed(c).length === 0, `push right after pull changes nothing (got: ${changed(c).join(", ") || "none"})`);

// 1b. sizing modes (files can't show these; this is what decides how designs look in Figma)
{
  const pg = Object.fromEntries(figma.root.children.map((p) => [p.name, p]));
  const sizing = (n) => n && `${n.layoutSizingHorizontal}/${n.layoutSizingVertical}`;
  const cardComp = pg.Components.children.find((n) => n.name === "display/user-card");
  const teamFrame = pg.Screens.children[0];
  const cards = ["card-ada", "card-grace", "card-alan"].map((id) => findById(teamFrame, id)[0]);
  check(cardComp.layoutSizingHorizontal === "FIXED" && cardComp.width === 320, `user-card root ("fill") is fixed at 320 in the component (${sizing(cardComp)}, ${cardComp.width})`);
  check(cards.every((c) => c.layoutSizingHorizontal === "FILL"), `card instances fill their grid cells (${cards.map(sizing).join(", ")})`);
  check(findById(cardComp, "follow")[0].layoutSizingHorizontal === "FILL", `Follow button fills the card (${sizing(findById(cardComp, "follow")[0])})`);
  check(["header", "titles"].every((id) => findById(cardComp, id)[0].layoutSizingHorizontal === "FILL"), "card header and titles fill the card width");
  const invite = findById(teamFrame, "invite")[0];
  check(invite.layoutSizingHorizontal === "HUG" && invite.layoutSizingVertical === "FIXED" && invite.height === 40, `Invite button hugs its label and is 40 high (${sizing(invite)}, h=${invite.height})`);
}

// 2. pull again in place
const compPage = figma.root.children.find((p) => p.name === "Components");
const setBefore = compPage.children.find((n) => n.name === "forms/button").id;
log = new Log();
await importProject(b, log); showLog(log, "pull 2");
check(compPage.children.find((n) => n.name === "forms/button").id === setBefore, "second pull updates the component set in place");
const componentCount = Object.keys(b.designs).filter((p) => p.startsWith("components/")).length;
check(compPage.children.length === componentCount, `no duplicate components after second pull (${compPage.children.length} for ${componentCount} component files)`);
c = await exportProject(b, new Log());
check(changed(c).length === 0, `push after second pull changes nothing (got: ${changed(c).join(", ") || "none"})`);

// 3. raw mapping: strip snapshots and see what the exporter derives on its own
const strip = (n) => { for (const k of Object.keys(n._data ?? {})) if (/:(snap|snapProps)$/.test(k)) delete n._data[k]; (n.children ?? []).forEach(strip); };
strip(figma.root);
c = await exportProject(b, new Log());
rmSync("/tmp/raw", { recursive: true, force: true }); cpSync(project, "/tmp/raw", { recursive: true });
execSync("cd /tmp/raw && git init -q && git add -A && git -c user.email=t@t -c user.name=t commit -qm base");
writeChanges("/tmp/raw", c);
console.log("\n--- raw exporter output vs files (no snapshots) ---");
console.log(execSync("cd /tmp/raw && git --no-pager diff --stat; git --no-pager diff -U1 | head -150").toString());

// 4. edits in Figma
figma = installFigma();
await importProject(b, new Log());
const pages = Object.fromEntries(figma.root.children.map((p) => [p.name, p]));
const team = pages.Screens.children[0];
findById(team, "title")[0].characters = "Our team";
const card = pages.Components.children.find((n) => n.name === "display/user-card");
card.itemSpacing = 20; delete card.boundVariables.itemSpacing;
const primary = (await figma.variables.getLocalVariablesAsync()).find((v) => v.name === "palette/blue-600");
primary.setValueForMode(Object.keys(primary.valuesByMode)[0], { r: 0.486, g: 0.227, b: 0.929, a: 1 });
const button = pages.Components.children.find((n) => n.name === "forms/button");
const secondary = button.children.find((c) => c.name === "variant=secondary");
findById(secondary, "label")[0].fills = [{ type: "SOLID", color: { r: 1, g: 0, b: 0 }, opacity: 1 }];
const header = findById(team, "header")[0];
const beta = figma.createText(); await figma.loadFontAsync(beta.fontName); beta.characters = "Beta"; beta.name = "Beta badge"; header.insertChild(1, beta);
const alan = findById(team, "card-alan")[0];
alan.setProperties({ [Object.keys(alan.componentProperties).find((k) => k.startsWith("online"))]: false });
log = new Log();
c = await exportProject(b, log); showLog(log, "push edits");
check(c.dropped.length === 0, `prop changes on instances (text, booleans) aren't reported as overrides (${c.dropped.join("; ") || "none"})`);
check(JSON.stringify(changed(c).sort()) === JSON.stringify(["components/display/user-card.json", "components/forms/button.json", "screens/team.json", "tokens/base.tokens.json"]), `edits touch exactly the expected files (${changed(c).join(", ")})`);
rmSync("/tmp/edit", { recursive: true, force: true }); cpSync(project, "/tmp/edit", { recursive: true });
execSync("cd /tmp/edit && git init -q && git add -A && git -c user.email=t@t -c user.name=t commit -qm base");
writeChanges("/tmp/edit", c);
console.log("\n--- diff after edits ---");
console.log(execSync("cd /tmp/edit && git --no-pager diff -U1").toString());

// 5. edited files still validate, and pulling them back is stable
let valid = true;
try { execSync("node ../bin/framesrc.mjs validate /tmp/edit", { stdio: "pipe" }); } catch (e) { valid = false; console.log(e.stdout.toString()); }
check(valid, "edited project passes the validator");
figma = installFigma();
const b2 = bundle("/tmp/edit");
await importProject(b2, new Log());
c = await exportProject(b2, new Log());
check(changed(c).length === 0, `pull of edited files then push changes nothing (got: ${changed(c).join(", ") || "none"})`);

// 6. direct overrides inside an instance (not through a prop) can't be saved: warn, don't touch files
figma = installFigma();
await importProject(b, new Log());
{
  const team = figma.root.children.find((p) => p.name === "Screens").children[0];
  const ada = findById(team, "card-ada")[0];
  const name = findById(ada, "name")[0];
  const label = findById(findById(ada, "follow")[0], "label")[0];
  name.fills = [{ type: "SOLID", color: { r: 1, g: 0, b: 0 } }]; // the text comes from a prop; its color doesn't
  label._chars = "Unfollow"; // the button's own label prop, but the card can't set it per instance
  log = new Log();
  c = await exportProject(b, log);
  check(changed(c).length === 0, `direct overrides inside an instance write no files (got: ${changed(c).join(", ") || "none"})`);
  const has = (layer, fields) => c.dropped.some((m) => m.startsWith("team>card-ada:") && m.includes(`layer "${layer}" has ${fields} changed`));
  check(c.dropped.length === 2 && has("name", "fills") && has("label", "characters"),
    `both overrides are reported, naming instance, layer and fields (${c.dropped.join("; ")})`);
  check(log.lines.some((l) => l.level === "warn" && l.msg === c.dropped[0]), "the override is logged as a warning");
}

// 7. rich text runs (SPEC.md §4.3.1): Figma's styled segments in both directions
figma = installFigma();
await importProject(b, new Log());
{
  const team = figma.root.children.find((p) => p.name === "Screens").children[0];
  const summary = findById(team, "summary")[0];
  const segs = summary.getStyledTextSegments(["textStyleId", "fills"]);
  const styleName = async (id) => (await figma.getStyleByIdAsync(id))?.name;
  const varName = async (g) => (await figma.variables.getVariableByIdAsync(g.fills[0]?.boundVariables?.color?.id))?.name;
  const got = await Promise.all(segs.map(async (g) => `${g.characters}|${await styleName(g.textStyleId)}|${await varName(g)}`));
  check(JSON.stringify(got) === JSON.stringify(["Showing |type/body|color/text/secondary", "3 people|type/label|color/text/primary", " in your team|type/body|color/text/secondary"]),
    `pull applies each run's style and color to its range (${got.join(" / ")})`);

  // without its snapshot, the exporter derives the same runs on its own
  const snapBackup = summary._data["framesrc:snap"];
  delete summary._data["framesrc:snap"];
  let c = await exportProject(b, new Log());
  const original = b.designs["screens/team.json"].root.children.find((n) => n.id === "summary");
  const derived = c.json["screens/team.json"]?.root.children.find((n) => n.id === "summary") ?? original;
  check(JSON.stringify(derived.text) === JSON.stringify(original.text) && derived.style === original.style && derived.color === original.color,
    `runs derive from Figma's segments without a snapshot (${JSON.stringify(derived.text)})`);
  summary._data["framesrc:snap"] = snapBackup;

  // a plain text styled partly in Figma becomes runs; the node keeps the most used style
  const title = findById(team, "title")[0];
  title.setRangeFills(0, 1, [{ type: "SOLID", color: { r: 1, g: 0, b: 0 }, opacity: 1 }]);
  // a rich text made uniform in Figma becomes a plain string again
  const body = (await figma.getLocalTextStylesAsync()).find((x) => x.name === "type/body");
  await summary.setTextStyleIdAsync(body.id);
  summary.fills = summary.getStyledTextSegments(["fills"])[0].fills;
  let log = new Log();
  c = await exportProject(b, log);
  const nodes = c.json["screens/team.json"]?.root.children ?? [];
  const t = nodes.find((n) => n.id === "header")?.children.find((n) => n.id === "title");
  check(JSON.stringify(t?.text) === JSON.stringify([{ text: "T", color: "#ff0000" }, "eam"]) && t?.style === "{type.heading}" && t?.color === "{color.text.primary}",
    `a partly styled text exports as runs over the node's style (${JSON.stringify(t?.text)})`);
  const sm = nodes.find((n) => n.id === "summary");
  check(sm?.text === "Showing 3 people in your team" && sm?.style === "{type.body}", `a text made uniform exports as a plain string (${JSON.stringify(sm?.text)})`);
  check(!log.lines.some((l) => l.level !== "info"), `no warnings (${log.lines.filter((l) => l.level !== "info").map((l) => l.msg).join("; ") || "none"})`);

  // text bound to a prop can't hold runs: warn, and keep the prop reference
  const card = figma.root.children.find((p) => p.name === "Components").children.find((n) => n.name === "display/user-card");
  findById(card, "name")[0].setRangeFills(0, 2, [{ type: "SOLID", color: { r: 1, g: 0, b: 0 }, opacity: 1 }]);
  c = await exportProject(b, (log = new Log()));
  const nameNode = JSON.stringify(c.json["components/display/user-card.json"] ?? "").includes('"text":"{props.name}"') || !c.json["components/display/user-card.json"];
  check(nameNode && log.lines.some((l) => l.level === "warn" && l.msg.includes("text bound to a prop has mixed styles")), "mixed styles in prop-bound text warn and keep the reference");
}

// 8. variants that change the tree (SPEC.md §8.3: patches change styles only)
figma = installFigma();
await importProject(b, new Log());
{
  const set = () => figma.root.children.find((p) => p.name === "Components").children.find((n) => n.name === "forms/button");
  const variant = (name) => set().children.find((c) => c.name === name);
  const sec = variant("variant=secondary");
  findById(sec, "icon")[0].remove();
  const badge = figma.createText(); await figma.loadFontAsync(badge.fontName); badge.characters = "New"; badge.name = "Badge";
  sec.appendChild(badge);
  let log = new Log();
  let c = await exportProject(b, log);
  const btn = c.json["components/forms/button.json"];
  const kids = btn?.root.children.map((n) => `${n.id}${n.visible === false ? "(hidden)" : ""}`);
  check(JSON.stringify(kids) === JSON.stringify(["icon", "label", "badge(hidden)"]), `a layer added to one variant joins the base tree hidden, in place (${kids})`);
  const patch = btn?.variants["variant=secondary"];
  check(patch?.badge?.visible === true && patch?.icon?.visible === false, `the variant shows the added layer and hides the deleted one (${JSON.stringify({ badge: patch?.badge, icon: patch?.icon })})`);
  check(c.dropped.length === 0 && log.lines.filter((l) => l.level === "warn").length === 2, `both are reported as warnings, not dropped (${log.lines.filter((l) => l.level === "warn").map((l) => l.msg).join("; ")})`);

  rmSync("/tmp/variants", { recursive: true, force: true }); cpSync(project, "/tmp/variants", { recursive: true });
  writeChanges("/tmp/variants", c);
  let valid = true;
  try { execSync("node ../bin/framesrc.mjs validate /tmp/variants", { stdio: "pipe" }); } catch (e) { valid = false; console.log(e.stdout.toString()); }
  check(valid, "the result passes the validator");
  figma = installFigma();
  const b3 = bundle("/tmp/variants");
  await importProject(b3, new Log());
  const shown = (v) => Object.fromEntries(["icon", "badge"].map((id) => [id, findById(variant(v), id)[0]?.visible]));
  check(JSON.stringify(shown("variant=primary")) === '{"icon":false,"badge":false}' && JSON.stringify(shown("variant=secondary")) === '{"icon":false,"badge":true}',
    `after pull, each variant has every layer, hidden where it was missing (${JSON.stringify(shown("variant=primary"))} / ${JSON.stringify(shown("variant=secondary"))})`);
  c = await exportProject(b3, (log = new Log()));
  check(changed(c).length === 0 && !log.lines.some((l) => l.level === "warn"), `pushing that again changes nothing and warns about nothing (${changed(c).join(", ") || "no files"})`);

  // moves and reorders can't be saved: dropped, so pull asks first
  const s2 = variant("variant=secondary");
  const label = findById(s2, "label")[0];
  s2.insertChild(0, label);
  const wrap = figma.createFrame(); wrap.name = "Wrap"; s2.appendChild(wrap); wrap.appendChild(findById(s2, "badge")[0]);
  c = await exportProject(b3, (log = new Log()));
  const has = (s) => c.dropped.some((m) => m.startsWith("forms/button [variant=secondary]: ") && m.includes(s));
  check(c.dropped.length === 2 && has('the children of "root" are in a different order') && has('layer "badge" is moved into "wrap"'),
    `a reorder and a move are reported as dropped (${c.dropped.join("; ")})`);
  const root = c.json["components/forms/button.json"]?.root;
  const ids = JSON.stringify(root?.children.map((n) => [n.id, (n.children ?? []).map((k) => k.id)]));
  check(ids === '[["icon",[]],["wrap",[]],["label",[]],["badge",[]]]', `the new frame follows the sibling it follows in the variant, the base keeps its own order, and the moved layer isn't copied into the new frame (${ids})`);
}

// 9. duplicate ids: a copied layer carries the original's plugin data
figma = installFigma();
await importProject(b, new Log());
{
  const team = figma.root.children.find((p) => p.name === "Screens").children[0];
  const header = findById(team, "header")[0];
  const title = findById(team, "title")[0];
  const copy = figma.createText(); await figma.loadFontAsync(copy.fontName); copy.characters = "Copy"; copy.name = "Title copy";
  copy._data = { ...title._data }; // what duplicating a layer in Figma does
  header.insertChild(header.children.indexOf(title) + 1, copy);
  // a new layer named like an id that comes later in the tree
  const early = figma.createText(); await figma.loadFontAsync(early.fontName); early.characters = "Early"; early.name = "Summary";
  team.insertChild(0, early);
  let log = new Log();
  let c = await exportProject(b, log);
  const root = c.json["screens/team.json"]?.root;
  const all = []; const walkIds = (n) => { all.push(n.id); (n.children ?? []).forEach(walkIds); }; if (root) walkIds(root);
  const hdr = root?.children.find((n) => n.id === "header");
  const t = hdr?.children.find((n) => n.id === "title"), cp = hdr?.children.find((n) => n.id === "title-copy");
  check(new Set(all).size === all.length, `pushed ids are unique (${all.join(", ")})`);
  check(t?.text === "Team" && cp?.text === "Copy", `the first layer keeps the id, the copy gets a new one (${JSON.stringify([t?.text, cp?.text])})`);
  check(root?.children[0]?.id === "summary-2" && root?.children.some((n) => n.id === "summary" && Array.isArray(n.text)), `a new layer doesn't take an id a later layer has (${root?.children.map((n) => n.id)})`);
  check(log.lines.some((l) => l.level === "warn" && l.msg.includes('has the same id as another layer ("title")')), "the duplicate is reported as a warning");
  check(copy.getSharedPluginData("framesrc", "id") === JSON.stringify("title-copy"), "the copy's new id is stored in Figma");
  c = await exportProject(b, (log = new Log()));
  check(!log.lines.some((l) => l.msg.includes("same id")), "the next push doesn't report it again");
}

console.log(failures ? `\n${failures} failed` : "\nall passed");
process.exit(failures ? 1 : 0);
