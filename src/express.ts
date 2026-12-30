import type { Adapter, AdapterResult } from './adapter.js';
import { mountPaths } from './express-mounts.js';
import type { ExpressLayer } from './express-mounts.js';
import type { PmanOptions } from './options.js';
import { joinPaths, toOpenApiPaths } from './path-syntax.js';
import { syncApp } from './run.js';

type Router = { stack: ExpressLayer[] };

function isRouter(x: unknown): x is Router {
  return !!x && (typeof x === 'function' || typeof x === 'object') && Array.isArray((x as Router).stack);
}

function findRouter(app: unknown): { router?: Router; version5: boolean } {
  const holder = app as { _router?: unknown; router?: unknown };
  if (isRouter(app)) return { router: app, version5: !app.stack.some((l) => l.regexp) };
  if (isRouter(holder?._router)) return { router: holder._router, version5: false };
  try {
    // Express 4 throws here, Express 5 returns its router.
    if (isRouter(holder?.router)) return { router: holder.router, version5: true };
  } catch {
    // Express 4 without a single route
  }
  return { version5: false };
}

export function readExpress(app: unknown): AdapterResult {
  const result: AdapterResult = { routes: [], notes: [] };
  const { router, version5 } = findRouter(app);
  if (!router) {
    if (typeof app !== 'function') result.notes.push('the first argument has to be the Express app or a router');
    return result;
  }
  const seen = new Set<Router>();

  const visit = (current: Router, prefixes: string[]): void => {
    if (seen.has(current)) return; // a router that contains itself
    seen.add(current);
    for (const layer of current.stack) {
      if (layer.route) {
        const raw = Array.isArray(layer.route.path) ? layer.route.path.flat(Infinity) : [layer.route.path];
        for (const one of raw) {
          const paths = typeof one === 'string' ? toOpenApiPaths(one, version5 ? 'optional' : 'pattern') : null;
          if (!paths) {
            result.notes.push(`route ${String(one)} uses a pattern that cannot be shown in Postman and was left out`);
            continue;
          }
          const listed = Object.keys(layer.route.methods ?? {}).filter((m) => layer.route?.methods?.[m]);
          // router.all() is stored as _all, app.all() as every method Node.js knows.
          const methods = listed.includes('_all') || listed.length > 8 ? ['ANY'] : listed;
          for (const prefix of prefixes) {
            for (const path of paths) {
              for (const method of methods) {
                result.routes.push({
                  method: method.toUpperCase(),
                  path: joinPaths(prefix, path),
                });
              }
            }
          }
        }
        continue;
      }
      const nested = isRouter(layer.handle) ? layer.handle : undefined;
      if (!nested && layer.name !== 'mounted_app') continue;
      const mounts = mountPaths(layer, version5);
      if (!nested) {
        const at = mounts?.map((m) => m || '/').join(', ') ?? 'an unknown path';
        result.notes.push(`the Express app mounted at ${at} cannot be read. Use express.Router() for it, or call pman with that app`);
      } else if (!mounts) {
        result.notes.push('a nested router has a mount path that cannot be read. Its routes were left out');
      } else {
        visit(nested, prefixes.flatMap((p) => mounts.map((m) => joinPaths(p, m))));
      }
    }
    seen.delete(current);
  };
  visit(router, ['']);
  return result;
}

const adapter = (app: unknown): Adapter => ({
  label: 'Express',
  defaultBaseUrl: 'http://localhost:3000',
  read: () => readExpress(app),
});

/** Call it after your routes. Never throws, so awaiting it is optional. */
export function pman(app: unknown, options?: PmanOptions): Promise<void> {
  return syncApp(adapter(app), options);
}

export default pman;
export type { PmanOptions, RouteDocs, RoutesOption } from './options.js';
