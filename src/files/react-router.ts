import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import type { AdapterResult } from '../adapter.js';
import { toOpenApiPaths } from '../path-syntax.js';
import { readRouteFile } from './project.js';
import type { FileFramework, Project } from './project.js';

type RouteNode = { path?: string; file: string; children?: RouteNode[] };

function findPackage(root: string, name: string): string | undefined {
  for (let dir = root; ; dir = dirname(dir)) {
    const candidate = join(dir, 'node_modules', name);
    if (existsSync(join(candidate, 'package.json'))) return candidate;
    if (dirname(dir) === dir) return undefined;
  }
}

/** Asks the framework's own command for the route tree, so every route config works. */
async function loadRouteTree(root: string): Promise<RouteNode[]> {
  const found = findPackage(root, '@react-router/dev') ?? findPackage(root, '@remix-run/dev');
  if (!found) throw new Error('install the packages of your project first (npm install)');
  const { bin } = JSON.parse(await readFile(join(found, 'package.json'), 'utf8')) as { bin: string | Record<string, string> };
  const script = join(found, typeof bin === 'string' ? bin : Object.values(bin)[0]);
  // The API key is not handed on to the other command.
  const env = { ...process.env };
  delete env.POSTMAN_API_KEY;
  const { stdout } = await promisify(execFile)(process.execPath, [script, 'routes', '--json'], {
    cwd: root,
    env,
    maxBuffer: 32 * 1024 * 1024,
    timeout: 120_000,
  });
  const start = /^\[/m.exec(stdout);
  if (!start) throw new Error('the "routes --json" command of React Router returned no routes');
  return JSON.parse(stdout.slice(start.index)) as RouteNode[];
}

async function read({ root, folders }: Project): Promise<AdapterResult> {
  const result: AdapterResult = { routes: [], notes: [] };
  const app = folders[0] ?? join(root, 'app');

  const visit = async (nodes: RouteNode[], prefix: string): Promise<void> => {
    for (const node of nodes) {
      const path = `${prefix}/${node.path ?? ''}`.replace(/\/{2,}/g, '/');
      await visit(node.children ?? [], path);
      const file = join(app, node.file);
      if (!existsSync(file)) {
        result.notes.push(`${node.file} was not found. Set routesDir if your app folder has another name`);
        continue;
      }
      const { exports, methods, star } = await readRouteFile(file);
      // A route with a component is a page. Without one it is a resource route, which is an API.
      if (exports.has('default')) continue;
      if (star) result.notes.push(`${node.file} uses "export * from", handlers exported that way were not found`);
      const paths = toOpenApiPaths(path, 'pattern');
      if (!paths) {
        result.notes.push(`route ${path} uses a pattern that cannot be shown in Postman and was left out`);
        continue;
      }
      const writes = methods.filter((m) => m !== 'GET');
      if (exports.has('action') && !writes.length) {
        result.notes.push(`the action of ${node.file} names no method and was added as POST`);
        writes.push('POST');
      }
      for (const one of paths) {
        if (exports.has('loader')) result.routes.push({ method: 'GET', path: one });
        if (exports.has('action')) for (const method of writes) result.routes.push({ method, path: one });
      }
    }
  };
  await visit(await loadRouteTree(root), '');
  return result;
}

export const reactRouter: FileFramework = {
  id: 'react-router',
  label: 'React Router',
  packages: ['@react-router/dev'],
  defaultBaseUrl: 'http://localhost:5173',
  folders: ['app'],
  read,
};

export const remix: FileFramework = { ...reactRouter, id: 'remix', label: 'Remix', packages: ['@remix-run/dev'] };
