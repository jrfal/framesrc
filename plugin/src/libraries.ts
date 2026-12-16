// Libraries: other design projects whose components and tokens this project uses (framesrc.config.json).
// Names follow tools/project.mjs: each project has a key ("" for the project itself, "ds:" for a library,
// "ds>icons:" for a library's library), and a name written in a project's file resolves against that
// project: "forms/button" -> key + name, "ds:forms/button" -> the "ds" library's key + name.

import type { DesignFile, ProjectBundle, ProjectFiles } from "./format";

export interface ProjectRef { key: string; files: ProjectFiles }
export interface DesignEntry { key: string; d: DesignFile; project: ProjectRef }

export const rootProject = (bundle: ProjectBundle): ProjectRef => ({ key: "", files: bundle });
export const isLibraryKey = (key: string) => /^[a-z0-9>-]+:/.test(key);

/** The global key for a component name written in `project`, or undefined for an unknown alias. */
export function resolveName(name: string, project: ProjectRef): string | undefined {
  const m = name.match(/^([a-z0-9][a-z0-9-]*):(.+)$/);
  if (!m) return project.key + name;
  const lib = project.files.libraries?.[m[1]];
  return lib === undefined ? undefined : lib + m[2];
}

/** Every design in the bundle (the project's and its libraries'), by global key. */
export function allDesigns(bundle: ProjectBundle): Map<string, DesignEntry> {
  const out = new Map<string, DesignEntry>();
  const projects: ProjectRef[] = [rootProject(bundle), ...Object.entries(bundle.deps ?? {}).map(([key, files]) => ({ key, files }))];
  for (const project of projects) for (const d of Object.values(project.files.designs)) out.set(project.key + d.name, { key: project.key + d.name, d, project });
  return out;
}

/** Token files of the project and its libraries. Library paths get their project's key: "ds:tokens/base.tokens.json". */
export function allTokenFiles(bundle: ProjectBundle): Record<string, unknown> {
  const out: Record<string, unknown> = { ...bundle.tokens };
  for (const [key, files] of Object.entries(bundle.deps ?? {})) for (const [p, t] of Object.entries(files.tokens)) out[key + p] = t;
  return out;
}

/** The Figma component key recorded in a library design file (by a push from the library's Figma file). */
export const figmaKeyOf = (d: DesignFile): string | undefined =>
  ((d.$extensions?.["com.figma"] as { key?: unknown } | undefined)?.key as string | undefined) ?? undefined;
