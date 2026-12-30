import type { Adapter, AdapterResult } from './adapter.js';
import type { PmanOptions } from './options.js';
import { joinPaths, toOpenApiPaths } from './path-syntax.js';
import { syncApp } from './run.js';

type KoaRouter = { stack: Array<{ path: unknown; methods: string[]; name?: string | null }> };
type KoaApp = { middleware?: Array<{ router?: unknown }> };

function isRouter(x: unknown): x is KoaRouter {
  return !!x && typeof x === 'object' && Array.isArray((x as KoaRouter).stack);
}

export function readKoa(app: unknown): AdapterResult {
  const result: AdapterResult = { routes: [], notes: [] };
  const routers = isRouter(app)
    ? [app]
    : ((app as KoaApp)?.middleware ?? []).map((m) => m.router).filter(isRouter);
  if (!routers.length) {
    result.notes.push('no @koa/router found. Call pman after app.use(router.routes())');
  }
  for (const layer of routers.flatMap((r) => r.stack)) {
    if (!layer.methods.length) continue; // middleware
    const paths = typeof layer.path === 'string' ? toOpenApiPaths(layer.path, 'optional') : null;
    if (!paths) {
      result.notes.push(`route ${String(layer.path)} uses a pattern that cannot be shown in Postman and was left out`);
      continue;
    }
    // router.all() lists every method Node.js knows, and GET always brings HEAD along.
    const methods =
      layer.methods.length > 8
        ? ['ANY']
        : layer.methods.filter((m) => m !== 'HEAD' || !layer.methods.includes('GET'));
    for (const path of paths) {
      for (const method of methods) result.routes.push({ method, path: joinPaths('', path) });
    }
  }
  return result;
}

const adapter = (app: unknown): Adapter => ({
  label: 'Koa',
  defaultBaseUrl: 'http://localhost:3000',
  read: () => readKoa(app),
});

/** Call it after `app.use(router.routes())`. Never throws, so awaiting it is optional. */
export function pman(app: unknown, options?: PmanOptions): Promise<void> {
  return syncApp(adapter(app), options);
}

export default pman;
export type { PmanOptions, RouteDocs, RoutesOption } from './options.js';
