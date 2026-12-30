import { existsSync } from 'node:fs';
import { join } from 'node:path';
import type { AdapterResult } from '../adapter.js';
import { listFiles, readRouteFile } from './project.js';
import type { FileFramework, Project } from './project.js';
import { bracketPaths } from './segments.js';

const SUFFIX = /(?:\.(connect|delete|get|head|options|patch|post|put|trace))?(?:\.(?:dev|prod|prerender))?$/;

async function read({ folders }: Project): Promise<AdapterResult> {
  const result: AdapterResult = { routes: [], notes: [] };
  for (const folder of folders) {
    for (const [name, prefix] of [['api', 'api'], ['routes', '']]) {
      const base = join(folder, name);
      if (!existsSync(base)) continue;
      for (const file of await listFiles(base)) {
        if (!/\.(?:[cm]?[jt]s|[jt]sx)$/.test(file) || file.endsWith('.d.ts')) continue;
        let route = file.replace(/\.[a-z]+$/i, '').replace(/\([^(/]+\)\//g, '');
        const suffix = SUFFIX.exec(route);
        if (suffix) route = route.slice(0, suffix.index);
        const segments = [prefix, ...route.split('/')];
        if (segments.at(-1) === 'index') segments.pop();
        const method = suffix?.[1]?.toUpperCase();
        const methods = method ? undefined : (await readRouteFile(join(base, file))).methods;
        for (const path of bracketPaths(segments)) result.routes.push({ method: method ?? 'ANY', path, methods });
      }
    }
  }
  return result;
}

export const nuxt: FileFramework = {
  id: 'nuxt',
  label: 'Nuxt',
  packages: ['nuxt'],
  defaultBaseUrl: 'http://localhost:3000',
  folders: ['server'],
  read,
};

export const nitro: FileFramework = {
  id: 'nitro',
  label: 'Nitro',
  packages: ['nitropack', 'nitro'],
  defaultBaseUrl: 'http://localhost:3000',
  folders: ['server', '.'],
  read: ({ root, folders }) => {
    // `server` is the usual source folder, small projects keep api/ and routes/ in the root.
    const inServer = folders.filter((f) => f !== root && (existsSync(join(f, 'api')) || existsSync(join(f, 'routes'))));
    return read({ root, folders: inServer.length ? inServer : [root] });
  },
};
