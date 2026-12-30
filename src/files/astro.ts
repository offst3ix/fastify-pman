import type { AdapterResult } from '../adapter.js';
import { addExportedMethods, listFiles } from './project.js';
import type { FileFramework } from './project.js';
import { bracketPaths } from './segments.js';

export const astro: FileFramework = {
  id: 'astro',
  label: 'Astro',
  packages: ['astro'],
  defaultBaseUrl: 'http://localhost:4321',
  folders: ['src/pages'],
  async read({ root, folders }) {
    const result: AdapterResult = { routes: [], notes: [] };
    for (const folder of folders) {
      for (const file of await listFiles(folder)) {
        if (!/\.(?:js|ts)$/.test(file) || file.endsWith('.d.ts')) continue;
        const names = file.replace(/\.(?:js|ts)$/, '').split('/');
        if (names.some((s) => s.startsWith('_') || (s.startsWith('.') && s !== '.well-known'))) continue;
        // index.json.ts keeps its name in the URL, only a plain index.ts is dropped.
        if (names.at(-1) === 'index') names.pop();
        await addExportedMethods(result, { folder, file, root, paths: bracketPaths(names), any: 'ALL' });
      }
    }
    return result;
  },
};
