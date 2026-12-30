import { basename, dirname } from 'node:path';
import type { AdapterResult } from '../adapter.js';
import { addExportedMethods, listFiles } from './project.js';
import type { FileFramework } from './project.js';
import { bracketPaths } from './segments.js';

const EXTENSION = /\.(?:ts|tsx|js|jsx)$/;

export const next: FileFramework = {
  id: 'next',
  label: 'Next.js',
  packages: ['next'],
  defaultBaseUrl: 'http://localhost:3000',
  folders: ['app', 'src/app', 'pages', 'src/pages'],
  async read({ root, folders }) {
    const result: AdapterResult = { routes: [], notes: [] };
    // Next.js ignores src/app when app exists, and the same for pages.
    const pick = (name: string): string | undefined =>
      folders.find((f) => basename(f) === name && dirname(f) === root) ?? folders.find((f) => basename(f) === name);

    const app = pick('app');
    for (const file of app ? await listFiles(app) : []) {
      if (!/(?:^|\/)route\.(?:ts|tsx|js|jsx)$/.test(file)) continue;
      const names = file.split('/').slice(0, -1);
      // _private folders and intercepted routes such as (.)photo have no address of their own
      if (names.some((s) => s.startsWith('_') || /^\(\.+\)/.test(s))) continue;
      const segments = names
        .filter((s) => !/^\([^)]*\)$/.test(s) && !s.startsWith('@'))
        .map((s) => s.replace(/^%5F/i, '_'));
      await addExportedMethods(result, { folder: app!, file, root, paths: bracketPaths(segments) });
    }

    const pages = pick('pages');
    for (const file of pages ? await listFiles(pages) : []) {
      if (!/^api[/.]/.test(file) || !EXTENSION.test(file) || file.endsWith('.d.ts')) continue;
      const segments = file.replace(EXTENSION, '').split('/');
      if (segments.at(-1) === 'index') segments.pop();
      await addExportedMethods(result, { folder: pages!, file, root, paths: bracketPaths(segments), any: 'default' });
    }
    return result;
  },
};
