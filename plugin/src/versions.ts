// Format versions (SPEC.md §11): a tool must reject a file whose formatVersion it doesn't support, or open it
// read-only, and must never write one, since it could drop or misread what it doesn't know.

import type { DesignFile, FileChanges, ProjectBundle } from "./format";
import type { Log } from "./log";

export const SUPPORTED_VERSIONS = ["0.1", "0.2"];

/** A file without formatVersion is read as 0.1. */
export const versionOf = (d: Partial<DesignFile> | undefined): string => String(d?.formatVersion ?? "0.1");
const supported = (d: Partial<DesignFile> | undefined) => SUPPORTED_VERSIONS.includes(versionOf(d));

/** Design files the plugin can't read, the project's and its libraries', as "path (version)". */
export function unsupportedFiles(b: ProjectBundle): string[] {
  const out: string[] = [];
  const scan = (designs: Record<string, DesignFile> | undefined, prefix: string) => {
    for (const [path, d] of Object.entries(designs ?? {})) if (!supported(d)) out.push(`${prefix}${path} (${versionOf(d)})`);
  };
  scan(b.designs, "");
  for (const [key, dep] of Object.entries(b.deps ?? {})) scan(dep.designs, key);
  return out;
}

export const updateHint = `This plugin reads framesrc ${SUPPORTED_VERSIONS.join(" and ")}. Update the plugin, or check the files' formatVersion.`;

/** Drop changes to repo files the plugin can't read: it must not overwrite what it may have misread. */
export function keepSupported(changes: FileChanges, b: ProjectBundle, log: Log): FileChanges {
  for (const path of Object.keys(changes.json)) {
    const repo = b.designs[path];
    if (repo && !supported(repo)) {
      delete changes.json[path];
      log.warn(`${path} is framesrc ${versionOf(repo)}, which this plugin doesn't support, so push leaves it unchanged. ${updateHint}`);
    }
  }
  return changes;
}
