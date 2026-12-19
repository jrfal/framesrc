// framesrc: the reference implementation of the framesrc format (https://framesrc.dev/spec/).

import { readFileSync } from "node:fs";

export { validate, formatReport } from "./validate.mjs";
export { render } from "./render.mjs";
export { formatJson, formatFiles } from "./format-json.mjs";
export { loadProjects, resolveName, CONFIG_FILE } from "./project.mjs";
export { serve, readProject, DEFAULT_PORT } from "./serve.mjs";

const schema = (name) => JSON.parse(readFileSync(new URL(`../schema/${name}.schema.json`, import.meta.url), "utf8"));

/** JSON Schema (2020-12) for component and screen files. */
export const designSchema = schema("design");
/** JSON Schema (2020-12) for framesrc.config.json. */
export const configSchema = schema("config");
