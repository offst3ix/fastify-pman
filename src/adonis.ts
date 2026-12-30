import type { Adapter, AdapterResult } from './adapter.js';
import type { PmanOptions } from './options.js';
import { joinPaths, toOpenApiPaths } from './path-syntax.js';
import { syncApp } from './run.js';

type AdonisRouter = {
  commited: boolean;
  toJSON: () => Record<string, Array<{ pattern: string; methods: string[] }>>;
};

const BOOT_TIMEOUT_MS = 30_000;

/** AdonisJS publishes its routes only after every route file has been loaded. */
async function untilCommitted(router: AdonisRouter): Promise<boolean> {
  const end = Date.now() + BOOT_TIMEOUT_MS;
  while (!router.commited && Date.now() < end) {
    // Unreferenced, so an Ace command that never starts the server can still end.
    await new Promise((resolve) => setTimeout(resolve, 50).unref());
  }
  return router.commited;
}

export async function readAdonis(router: unknown): Promise<AdapterResult> {
  const adonis = router as AdonisRouter;
  const result: AdapterResult = { routes: [], notes: [] };
  if (typeof adonis?.toJSON !== 'function' || !('commited' in adonis)) {
    result.notes.push('the first argument has to be the AdonisJS router');
    return result;
  }
  if (!(await untilCommitted(adonis))) {
    result.notes.push('AdonisJS did not finish loading its routes');
    return result;
  }
  for (const route of Object.values(adonis.toJSON()).flat()) {
    const paths = toOpenApiPaths(route.pattern, 'pattern');
    if (!paths) {
      result.notes.push(`route ${route.pattern} uses a pattern that cannot be shown in Postman and was left out`);
      continue;
    }
    // GET always brings HEAD along, and router.any() lists every method.
    const methods =
      route.methods.length >= 7 ? ['ANY'] : route.methods.filter((m) => m !== 'HEAD' || !route.methods.includes('GET'));
    for (const path of paths) {
      for (const method of methods) result.routes.push({ method, path: joinPaths('', path) });
    }
  }
  return result;
}

const adapter = (router: unknown): Adapter => ({
  label: 'AdonisJS',
  defaultBaseUrl: 'http://localhost:3333',
  read: () => readAdonis(router),
});

/** Call it at the end of `start/routes.ts`, without `await`: it waits until the app has booted. */
export function pman(router: unknown, options?: PmanOptions): Promise<void> {
  return syncApp(adapter(router), options);
}

export default pman;
export type { PmanOptions, RouteDocs, RoutesOption } from './options.js';
