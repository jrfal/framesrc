// Validator and renderer tests for libraries (framesrc.config.json). Builds small projects in a temp folder.
// Usage: node test/libraries.test.mjs
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, cpSync, readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { tmpdir } from "node:os";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const repo = join(dirname(fileURLToPath(import.meta.url)), "..");
const tmp = mkdtempSync(join(tmpdir(), "design-libs-"));
let fail = 0;
const check = (ok, msg, detail = "") => { console.log(`${ok ? "PASS" : "FAIL"}  ${msg}`); if (!ok) { fail++; if (detail) console.log(detail.replace(/^/gm, "      ")); } };

const write = (dir, path, data) => {
  const p = join(tmp, dir, path);
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, typeof data === "string" ? data : JSON.stringify(data, null, 2));
};
const validate = (dir) => {
  const r = spawnSync("node", [join(repo, "bin/framesrc.mjs"), "validate", join(tmp, dir)], { encoding: "utf8" });
  return { ok: r.status === 0, out: r.stdout + r.stderr };
};
const has = (r, text) => r.out.includes(text);
const tokens = (names) => Object.fromEntries(names.map((n) => [n, { $type: "color", $value: "#112233" }]));
const comp = (name, extra = {}) => ({ kind: "component", name, root: { id: "root", type: "box" }, ...extra });
const screen = (children) => ({ kind: "screen", name: "main", root: { id: "root", type: "box", children } });
const inst = (id, component, props) => ({ id, type: "instance", component, ...(props ? { props } : {}) });

// a library with one component that uses its own (unqualified) names and asset, and has a warning
write("lib", "tokens/lib.tokens.json", { lib: tokens(["ink"]) });
write("lib", "assets/dot.svg", `<svg xmlns="http://www.w3.org/2000/svg"/>`);
write("lib", "components/chip.json", comp("chip", {
  props: { label: { type: "string", default: "Chip" }, unused: { type: "string", default: "" } },
  root: { id: "root", type: "box", fill: "#ff0000", children: [
    { id: "dot", type: "vector", src: "assets/dot.svg" },
    { id: "text", type: "text", text: "{props.label}", color: "{lib.ink}" },
  ] },
}));
write("lib", "components/badge.json", comp("badge", { root: { id: "root", type: "box", children: [inst("chip", "chip")] } }));
// a library component whose swap prop lists library-local names
write("lib", "components/holder.json", comp("holder", {
  props: { content: { type: "component", default: "chip", allowed: ["chip", "badge"] } },
  root: { id: "root", type: "box", children: [inst("content", "{props.content}")] },
}));

// 1. a project using the library
write("app", "framesrc.config.json", { libraries: { ui: "../lib" } });
write("app", "tokens/app.tokens.json", { app: tokens(["bg"]) });
write("app", "components/slot.json", comp("slot", {
  props: { content: { type: "component", default: "ui:chip", allowed: ["ui:chip", "ui:badge"] } },
  root: { id: "root", type: "box", fill: "{lib.ink}", children: [inst("content", "{props.content}")] },
}));
write("app", "screens/main.json", screen([
  inst("a", "ui:chip", { label: "Hi" }),
  inst("b", "slot", { content: "ui:badge" }),
  inst("c", "ui:holder", { content: "ui:badge" }),
]));
let r = validate("app");
check(r.ok, "a project using library components, tokens and swap values validates", r.out);
check(/2 design files \(\+3 from 1 library\)/.test(r.out), "the summary counts library files separately", r.out);
check(!has(r, "never used") && !has(r, "raw color"), "library warnings aren't shown in the project's report", r.out);

// 2. bad references
write("app", "screens/main.json", screen([
  inst("a", "nope:chip"),
  inst("b", "ui:missing"),
  inst("c", "chip"),
  inst("d", "slot", { content: "ui:nope" }),
  inst("e", "slot", { content: "slot" }),
]));
r = validate("app");
check(has(r, `"nope:chip": unknown library "nope"`), "an unknown library alias is an error", r.out);
check(has(r, `component "ui:missing" not found`), "a missing library component is an error", r.out);
check(has(r, `component "chip" not found`), "an unqualified name doesn't reach into libraries", r.out);
check(has(r, `prop "content"="ui:nope"`) && has(r, `prop "content"="slot"`), "swap values must exist and be allowed, compared across projects", r.out);

// 3. the same name in a library and the project are different components
write("app", "components/chip.json", comp("chip"));
write("app", "screens/main.json", screen([inst("a", "chip"), inst("b", "ui:chip")]));
r = validate("app");
check(r.ok, "a project may define a component with a library component's name", r.out);
rmSync(join(tmp, "app/components/chip.json"));

// 4. errors inside a library are reported, with the library file's path
write("lib", "components/broken.json", comp("broken", { root: { id: "root", type: "box", children: [inst("x", "ghost")] } }));
r = validate("app");
check(!r.ok && has(r, `../lib/components/broken.json: root>x: component "ghost" not found`), "errors in library files are reported with their path", r.out);
rmSync(join(tmp, "lib/components/broken.json"));

// 5. token names share one namespace
write("app", "tokens/dup.tokens.json", { lib: tokens(["ink"]) });
r = validate("app");
check(has(r, "token {lib.ink} also defined in"), "a token defined in both the project and a library is an error", r.out);
rmSync(join(tmp, "app/tokens/dup.tokens.json"));

// 6. config problems
write("app", "framesrc.config.json", { libraries: { ui: "../lib", gone: "../nowhere" } });
r = validate("app");
check(has(r, `library "gone" folder not found: ../nowhere`), "a missing library folder is an error", r.out);
write("app", "framesrc.config.json", { libraries: { UI: "../lib" }, extra: true });
r = validate("app");
check(has(r, "framesrc.config.json: schema:") && has(r, `"extra"`), "the config file is checked against its schema", r.out);
write("app", "framesrc.config.json", { libraries: { ui: "../lib" } });
write("lib", "framesrc.config.json", { libraries: { app: "../app" } });
r = validate("app");
check(has(r, "library cycle"), "a library cycle is an error", r.out);
rmSync(join(tmp, "lib/framesrc.config.json"));

// 7. a library shared by two libraries (diamond) loads once
write("base", "tokens/base.tokens.json", { base: tokens(["one"]) });
write("base", "components/dot.json", comp("dot"));
write("lib", "framesrc.config.json", { libraries: { base: "../base" } });
write("lib", "components/badge.json", comp("badge", { root: { id: "root", type: "box", children: [inst("chip", "chip"), inst("dot", "base:dot")] } }));
write("app", "framesrc.config.json", { libraries: { ui: "../lib", base: "../base" } });
write("app", "screens/main.json", screen([inst("a", "ui:badge"), inst("b", "base:dot")]));
r = validate("app");
check(r.ok && !has(r, "also defined"), "a library reached twice is loaded once", r.out);

// 8. rendering: assets resolve against the project that wrote the path
cpSync(join(repo, "example-app"), join(tmp, "example-app"), { recursive: true });
cpSync(join(repo, "example"), join(tmp, "example"), { recursive: true });
const out = join(tmp, "example-app/render.html");
const rr = spawnSync("node", [join(repo, "bin/framesrc.mjs"), "render", join(tmp, "example-app"), "-o", out], { encoding: "utf8" });
const html = rr.status === 0 ? readFileSync(out, "utf8") : "";
check(rr.status === 0, "example-app renders", rr.stderr);
check(html.includes(`src="../example/assets/images/avatar-placeholder.png"`), "a library prop default resolves against the library", html.match(/src="[^"]*"/g)?.join("\n"));
check(html.includes(`src="assets/images/linus.png"`), "an instance's prop value resolves against the project that set it", html.match(/src="[^"]*"/g)?.join("\n"));
check(!html.includes("Screen · team"), "library screens aren't rendered as the project's own");

rmSync(tmp, { recursive: true, force: true });
console.log(fail ? `\n${fail} failed` : "\nall passed");
process.exit(fail ? 1 : 0);
