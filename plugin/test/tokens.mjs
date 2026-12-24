// Token import tests on small inline projects: real plugin code against the mock Figma API.
import { installFigma } from "./mock-figma.mjs";

const { importProject, exportProject, Log } = await import("./dist/entry.mjs");
let failures = 0;
const check = (ok, msg) => { console.log(`${ok ? "PASS" : "FAIL"}  ${msg}`); if (!ok) failures++; };
const errors = (log) => log.lines.filter((l) => l.level === "error").map((l) => l.msg);
const tokens = { "tokens/base.tokens.json": {
  color: { $type: "color", ink: { $value: "#111111" }, paper: { $value: "#ffffff" } },
  space: { $type: "dimension", "4": { $value: { value: 16, unit: "px" } } },
} };
const designs = { "screens/s.json": { kind: "screen", name: "s", root: { id: "root", type: "box", fill: "{color.paper}", layout: { direction: "column", gap: "{space.4}" } } } };
const bundle = () => ({ root: "x", tokens: structuredClone(tokens), designs: structuredClone(designs), assets: {}, libraries: {}, deps: {} });

// A file can already have variables with the tokens' names that this plugin didn't create (made by hand,
// by another plugin, or copied from another file), in a collection pull reuses by name. Pull adopts them
// instead of failing on Figma's "duplicate variable name".
{
  const figma = installFigma();
  const c = figma.variables.createVariableCollection("base");
  const ink = figma.variables.createVariable("color/ink", c, "COLOR");
  const gap = figma.variables.createVariable("space/4", c, "FLOAT");
  let log = new Log();
  let threw;
  try { await importProject(bundle(), log); } catch (e) { threw = e; }
  check(!threw && errors(log).length === 0, `pull succeeds when the collection already has variables with the tokens' names (${threw?.message ?? (errors(log).join("; ") || "no errors")})`);
  const vars = await figma.variables.getLocalVariablesAsync();
  check(vars.length === 3 && vars.includes(ink) && vars.includes(gap), `the existing variables are reused, not duplicated (${vars.map((v) => v.name).join(", ")})`);
  check(ink.getSharedPluginData("framesrc", "token") === JSON.stringify("color.ink"), "a reused variable is linked to its token");
  check(JSON.stringify(ink.valuesByMode[c.defaultModeId]) === JSON.stringify({ r: 0x11 / 255, g: 0x11 / 255, b: 0x11 / 255, a: 1 }), "a reused variable gets the token's value");
  const changes = await exportProject(bundle(), (log = new Log()));
  check(Object.keys(changes.json).length === 0, `push right after pull changes nothing (got: ${Object.keys(changes.json).join(", ") || "none"})`);
}

// a same-named variable of another type can't hold the token: pull says so and goes on with the rest
{
  const figma = installFigma();
  const c = figma.variables.createVariableCollection("base");
  figma.variables.createVariable("color/ink", c, "STRING");
  const log = new Log();
  let threw;
  try { await importProject(bundle(), log); } catch (e) { threw = e; }
  check(!threw, `pull doesn't fail on a same-named variable of another type (${threw?.message ?? "ok"})`);
  check(log.lines.some((l) => l.level === "warn" && l.msg.includes("color.ink") && l.msg.includes("color/ink")), "it warns about the token it couldn't create");
  const names = (await figma.variables.getLocalVariablesAsync()).map((v) => v.name).sort();
  check(JSON.stringify(names) === JSON.stringify(["color/ink", "color/paper", "space/4"]), `the other tokens still become variables (${names.join(", ")})`);
}

if (failures) { console.log(`${failures} failed`); process.exit(1); }
