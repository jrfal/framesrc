// Types for the framesrc package's library API (lib/index.mjs).

import type { Server } from "node:http";
import type { ConfigFile } from "./design.js";

export * from "./design.js";

export interface Problem {
  /** The file, relative to the project folder that was validated. Library files start with their relative path, such as `../ds/`. */
  file: string;
  message: string;
}

export interface ValidationResult {
  /** True when there are no errors. Warnings don't count. */
  ok: boolean;
  errors: Problem[];
  /** Warnings from the project's own files. Library warnings are left out; validate the library to see them. */
  warnings: Problem[];
  counts: {
    /** The project's own component and screen files. */
    designs: number;
    /** Component and screen files from libraries. */
    libraryDesigns: number;
    libraries: number;
    /** Tokens, the project's and its libraries'. */
    tokens: number;
  };
}

/**
 * Validates a project and the libraries it uses: the schemas, plus the rules in SPEC.md §12.1.
 * @param dir the project folder (default: the current folder)
 */
export function validate(dir?: string, options?: {
  /** Treat literal colors as errors instead of warnings. */
  strict?: boolean;
}): ValidationResult;

/** The text report `framesrc validate` prints for a result. */
export function formatReport(result: ValidationResult): string;

/**
 * Renders a project's screens, and a sheet of each component's variants, to a standalone HTML page.
 * Throws if the project or a design can't be loaded.
 * @param dir the project folder (default: the current folder)
 */
export function render(dir?: string, options?: {
  /** The folder the page will be saved in. Image and SVG paths are relative to it. Default: `dir`. */
  outDir?: string;
}): string;

/** Formats a value as canonical JSON (SPEC.md §13), with a final newline. */
export function formatJson(value: unknown, width?: number): string;

/**
 * Rewrites JSON files in canonical form (SPEC.md §13).
 * @param paths files, or project folders: for a folder, its framesrc.config.json and the .json files
 *   under tokens/, components/ and screens/. Default: the current folder.
 */
export function formatFiles(paths?: string | string[], options?: {
  /** Write nothing; only report. */
  check?: boolean;
}): {
  /** Files that weren't canonical (and, without `check`, have been rewritten). */
  changed: string[];
  /** Missing paths and files that aren't valid JSON. */
  errors: Problem[];
};

/** A project or library, as loadProjects returns it. */
export interface Project {
  /** Absolute path of the project folder. */
  dir: string;
  /** The prefix that makes this project's names unique in the load: "" for the root, "ds:" for library ds, "ds>icons:" for its library icons. */
  key: string;
  /** The alias the project was loaded under; null for the root. */
  alias: string | null;
  config: ConfigFile;
  /** alias -> library */
  libraries: Record<string, Project>;
}

/** Loads a project and, recursively, the libraries in its framesrc.config.json. `projects[0]` is the root. */
export function loadProjects(dir: string): {
  projects: Project[];
  /** Config problems: invalid JSON, missing library folders, cycles. */
  problems: { dir: string; msg: string }[];
};

/** Resolves a component name written in `project` (such as `forms/button` or `ds:forms/button`) to its key in the load. */
export function resolveName(name: string, project: Project): { key: string; error?: undefined } | { key?: undefined; error: string };

/** "framesrc.config.json" */
export const CONFIG_FILE: string;

/** The port `serve` uses by default: 4400. */
export const DEFAULT_PORT: number;

/** The data GET /project sends to the Figma plugin: a project's files, and its libraries' files under `deps`. */
export interface ProjectBundle {
  /** Absolute path of the project folder. */
  root: string;
  /** Path -> parsed JSON, for files under tokens/. */
  tokens: Record<string, unknown>;
  /** Path -> parsed JSON, for files under components/ and screens/. */
  designs: Record<string, unknown>;
  /** Path -> base64 contents, for files under assets/. */
  assets: Record<string, string>;
  /** alias -> library key */
  libraries: Record<string, string>;
  /** library key -> that library's files */
  deps: Record<string, Omit<ProjectBundle, "root" | "deps">>;
}

/** Reads a project and its libraries as the Figma plugin receives them. Throws on config problems. */
export function readProject(dir: string): ProjectBundle;

/**
 * Serves a project to the Figma plugin on 127.0.0.1. Writes only under tokens/, components/, screens/ and
 * assets/, and validates after each write. Serves an empty folder too, with a warning: the first push creates its files.
 * @param dir the project folder (default: the current folder)
 */
export function serve(dir?: string, options?: {
  /** Default: 4400. 0 picks a free port. */
  port?: number;
  /** Receives one line per event. Default: console.log. */
  log?: (line: string) => void;
}): Server;

/** JSON Schema (2020-12) for component and screen files. */
export const designSchema: Record<string, unknown>;
/** JSON Schema (2020-12) for framesrc.config.json. */
export const configSchema: Record<string, unknown>;
