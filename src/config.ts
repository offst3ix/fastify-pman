import type { PmanOptions } from './options.js';

/** Options for `pman sync`, in a file called `pman.config`. */
export type PmanConfig = PmanOptions & {
  /** Only needed when the project contains more than one framework. */
  framework?: 'next' | 'nuxt' | 'nitro' | 'sveltekit' | 'react-router' | 'remix' | 'astro';
  /** Folder with the routes, if it is not where the framework puts it. */
  routesDir?: string;
};

/** Returns the config unchanged. It exists for the types. */
export function defineConfig(config: PmanConfig): PmanConfig {
  return config;
}

export type { PmanOptions, RouteDocs, RoutesOption } from './options.js';
