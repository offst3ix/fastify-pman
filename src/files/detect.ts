import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import type { Adapter } from '../adapter.js';
import type { PmanConfig } from '../config.js';
import { astro } from './astro.js';
import { next } from './next.js';
import { nitro, nuxt } from './nitro.js';
import type { FileFramework } from './project.js';
import { reactRouter, remix } from './react-router.js';
import { sveltekit } from './sveltekit.js';

// Nuxt comes before Nitro because it contains it.
const FRAMEWORKS: FileFramework[] = [next, nuxt, nitro, sveltekit, reactRouter, remix, astro];

/** Frameworks that register routes while the app runs, and their import path. */
const IN_APP: Record<string, string> = {
  '@nestjs/core': 'nestjs',
  '@adonisjs/core': 'adonis',
  fastify: 'fastify',
  express: 'express',
  hono: 'hono',
  koa: 'koa',
  elysia: 'elysia',
  '@hapi/hapi': 'hapi',
};

export type DetectedProject = { adapter: Adapter; watch: string[] };

async function installedPackages(root: string): Promise<Set<string>> {
  try {
    const pkg = JSON.parse(await readFile(join(root, 'package.json'), 'utf8')) as Record<string, Record<string, string>>;
    return new Set([...Object.keys(pkg.dependencies ?? {}), ...Object.keys(pkg.devDependencies ?? {})]);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
      throw new Error('no package.json here. Run pman sync in the folder of your app');
    }
    throw err;
  }
}

/** Finds out which framework the project in `root` uses. */
export async function detectProject(root: string, config: PmanConfig): Promise<DetectedProject> {
  const packages = await installedPackages(root);
  let framework: FileFramework | undefined;
  if (config.framework) {
    framework = FRAMEWORKS.find((f) => f.id === config.framework);
    if (!framework) {
      throw new Error(`unknown framework "${config.framework}". Use one of: ${FRAMEWORKS.map((f) => f.id).join(', ')}`);
    }
  } else {
    framework = FRAMEWORKS.find((f) => f.packages.some((p) => packages.has(p)));
  }

  if (!framework) {
    if (config.openapi) {
      return {
        watch: [],
        adapter: { label: 'API', defaultBaseUrl: 'http://localhost:3000', read: () => ({ routes: [], notes: [] }) },
      };
    }
    const inApp = Object.keys(IN_APP).find((p) => packages.has(p));
    if (inApp) {
      throw new Error(
        `this app registers its routes while it runs. Call pman in your code instead: import pman from '@st3ix/pman/${IN_APP[inApp]}'`,
      );
    }
    throw new Error('no supported framework found in package.json. Set "framework" in pman.config if it is there');
  }

  const candidates = config.routesDir ? [config.routesDir] : framework.folders;
  const folders = candidates.map((f) => resolve(root, f)).filter((f) => existsSync(f));
  if (!folders.length) {
    throw new Error(`no route folder found, looked for ${candidates.join(', ')}. Set routesDir in pman.config`);
  }
  const { label, defaultBaseUrl, read } = framework;
  return {
    watch: folders.filter((f) => f !== root || framework.id !== 'nitro').concat(
      framework.id === 'nitro' ? ['api', 'routes'].map((f) => join(root, f)).filter((f) => existsSync(f)) : [],
    ),
    adapter: { label, defaultBaseUrl, read: () => read({ root, folders }) },
  };
}
