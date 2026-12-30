import type { AdapterResult } from '../adapter.js';
import { addExportedMethods, listFiles } from './project.js';
import type { FileFramework } from './project.js';
import { bracketPaths } from './segments.js';

/** `[x+3a]` and `[u+d83e-dd2a]` stand for characters a file name cannot contain. */
function decodeEscapes(segment: string): string {
  return segment.replace(/\[[xu]\+([0-9a-f-]+)\]/gi, (_, codes: string) =>
    String.fromCodePoint(...codes.split('-').map((c) => parseInt(c, 16))),
  );
}

export const sveltekit: FileFramework = {
  id: 'sveltekit',
  label: 'SvelteKit',
  packages: ['@sveltejs/kit'],
  defaultBaseUrl: 'http://localhost:5173',
  folders: ['src/routes'],
  async read({ root, folders }) {
    const result: AdapterResult = { routes: [], notes: [] };
    for (const folder of folders) {
      for (const file of await listFiles(folder)) {
        if (!/(?:^|\/)\+server\.(?:js|ts)$/.test(file)) continue;
        const segments = file.split('/').slice(0, -1).filter((s) => !/^\([^)]*\)$/.test(s));
        const paths = bracketPaths(segments.map(decodeEscapes));
        await addExportedMethods(result, { folder, file, root, paths, any: 'fallback' });
      }
    }
    return result;
  },
};
