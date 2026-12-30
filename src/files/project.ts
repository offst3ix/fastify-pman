import { existsSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import type { AdapterResult } from '../adapter.js';
import { blankSource, readComparedMethods, readExports } from './source.js';

export const HTTP_EXPORTS = ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'];

export type FileFramework = {
  id: string;
  label: string;
  /** Packages that identify the framework in package.json. */
  packages: string[];
  defaultBaseUrl: string;
  /** Folders with routes, relative to the project. Used for reading and for --watch. */
  folders: string[];
  read: (project: Project) => Promise<AdapterResult> | AdapterResult;
};

export type Project = {
  root: string;
  /** Existing route folders as absolute paths. */
  folders: string[];
};

/** Every file below a folder as a path with forward slashes, in a stable order. */
export async function listFiles(folder: string): Promise<string[]> {
  if (!existsSync(folder)) return [];
  const entries = await readdir(folder, { recursive: true, withFileTypes: true });
  return entries
    .filter((e) => !e.isDirectory())
    .map((e) => relative(folder, join(e.parentPath ?? e.path, e.name)).replaceAll('\\', '/'))
    .filter((f) => !f.split('/').includes('node_modules'))
    .sort();
}

export async function readRouteFile(file: string): Promise<{ exports: Set<string>; star: boolean; methods: string[] }> {
  const { code, bare } = blankSource(await readFile(file, 'utf8'));
  const { names, star } = readExports(bare);
  return { exports: names, star, methods: readComparedMethods(code) };
}

/** Adds one route per exported HTTP method. `any` is the export that answers all other methods. */
export async function addExportedMethods(
  result: AdapterResult,
  args: { folder: string; file: string; root: string; paths: string[]; any?: string },
): Promise<void> {
  const full = join(args.folder, args.file);
  const shown = relative(args.root, full).replaceAll('\\', '/');
  const { exports, star, methods: compared } = await readRouteFile(full);
  const methods = HTTP_EXPORTS.filter((m) => exports.has(m));
  const any = args.any !== undefined && exports.has(args.any);
  for (const path of args.paths) {
    for (const method of methods) result.routes.push({ method, path });
    // Next to exported methods, the catch-all only answers what is left.
    if (any && !methods.length) result.routes.push({ method: 'ANY', path, methods: compared });
  }
  if (star) result.notes.push(`${shown} uses "export * from", methods exported that way were not found`);
  else if (!methods.length && !any) result.notes.push(`${shown} exports no HTTP method and was left out`);
}
