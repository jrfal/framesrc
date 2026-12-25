#!/usr/bin/env node
// The framesrc command. Run `framesrc help` for usage.

import { readFileSync, writeFileSync, existsSync, statSync } from "node:fs";
import { resolve, join, dirname, relative } from "node:path";
import { parseArgs } from "node:util";
import { validate, formatReport } from "../lib/validate.mjs";
import { render } from "../lib/render.mjs";
import { formatFiles } from "../lib/format-json.mjs";
import { serve, DEFAULT_PORT } from "../lib/serve.mjs";

const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));

const HELP = `framesrc ${pkg.version}: tools for framesrc design projects (https://framesrc.dev)

Usage:
  framesrc validate [dir] [--strict]     check a project against the spec; exits 1 on errors
  framesrc render [dir] [-o out.html]    render screens and components to HTML (default: <dir>/render.html)
  framesrc format [paths...] [--check]   rewrite a project's JSON files (or the files given) in canonical form
  framesrc serve [dir] [--port ${DEFAULT_PORT}]     serve the project to the Figma plugin

dir defaults to the current folder.
  --strict  treat literal colors as errors instead of warnings
  --check   list files that aren't canonical and exit 1, without writing anything

Also: framesrc help, framesrc --version`;

const OPTIONS = {
  strict: { type: "boolean" },
  out: { type: "string", short: "o" },
  check: { type: "boolean" },
  port: { type: "string" },
  help: { type: "boolean", short: "h" },
  version: { type: "boolean", short: "v" },
};

function main(argv) {
  let parsed;
  try { parsed = parseArgs({ args: argv, options: OPTIONS, allowPositionals: true }); }
  catch (e) { return fail(e.message); }
  const { values, positionals } = parsed;
  const [command, ...args] = positionals;

  if (values.version) return console.log(pkg.version), 0;
  if (values.help || !command || command === "help") return console.log(HELP), 0;

  if (command === "format") {
    const { changed, errors } = formatFiles(args.length ? args : ["."], { check: values.check });
    for (const f of changed) console.log(`${values.check ? "not canonical" : "formatted"}  ${relative(process.cwd(), f)}`);
    for (const e of errors) console.log(`error ${relative(process.cwd(), e.file) || "."}: ${e.message}`);
    if (!changed.length && !errors.length) console.log("all files canonical");
    return errors.length || (values.check && changed.length) ? 1 : 0;
  }

  // the other commands take one project folder
  const [dir = ".", ...rest] = args;
  if (rest.length) return fail(`unexpected argument: ${rest[0]}`);
  if (["validate", "render", "serve"].includes(command) && !(existsSync(dir) && statSync(dir).isDirectory()))
    return fail(`project folder not found: ${dir}`);

  switch (command) {
    case "validate": {
      const result = validate(dir, { strict: values.strict });
      console.log(formatReport(result));
      return result.ok ? 0 : 1;
    }
    case "render": {
      const out = resolve(values.out ?? join(dir, "render.html"));
      writeFileSync(out, render(dir, { outDir: dirname(out) }));
      console.log(`wrote ${relative(process.cwd(), out)}`);
      return 0;
    }
    case "serve": {
      const port = values.port === undefined ? DEFAULT_PORT : Number(values.port);
      if (!Number.isInteger(port) || port <= 0 || port > 65535) return fail(`invalid port: ${values.port}`);
      const server = serve(dir, { port });
      server.on("error", (e) => {
        const why = e.code === "EADDRINUSE" ? `port ${port} is already in use. Is another framesrc serve running? Stop it, or pass --port (the published Figma plugin only connects to ${DEFAULT_PORT})` : e.message;
        console.error(`framesrc: ${why}`);
        process.exit(1);
      });
      return null; // keep running
    }
    default:
      return fail(`unknown command "${command}"\n\n${HELP}`);
  }
}

function fail(message) {
  console.error(`framesrc: ${message}`);
  return 2;
}

let code;
try { code = main(process.argv.slice(2)); }
catch (e) { console.error(`framesrc: ${e.message}`); code = 1; }
if (code !== null) process.exitCode = code;
