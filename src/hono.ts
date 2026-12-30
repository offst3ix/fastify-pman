import type { Adapter, AdapterResult } from './adapter.js';
import type { PmanOptions } from './options.js';
import { toOpenApiPaths } from './path-syntax.js';
import { syncApp } from './run.js';

type Handler = ((...args: unknown[]) => unknown) & { __COMPOSED_HANDLER?: Handler };
type HonoApp = {
  routes: Array<{ method: string; path: string; handler: Handler }>;
  getOpenAPIDocument?: (config: Record<string, unknown>) => unknown;
  getOpenAPI31Document?: (config: Record<string, unknown>) => unknown;
};

/** `app.use` and `app.all` both register the method ALL. Middleware takes `next` as well. */
function isMiddleware(handler: Handler): boolean {
  let inner = handler;
  while (typeof inner.__COMPOSED_HANDLER === 'function') inner = inner.__COMPOSED_HANDLER;
  return inner.length > 1;
}

export function readHono(app: unknown, options: PmanOptions = {}): AdapterResult {
  const hono = app as HonoApp;
  const result: AdapterResult = { routes: [], notes: [] };
  if (!Array.isArray(hono?.routes)) {
    result.notes.push('the first argument has to be the Hono app');
    return result;
  }
  for (const route of hono.routes) {
    if (route.method === 'ALL' && isMiddleware(route.handler)) continue;
    const paths = toOpenApiPaths(route.path, 'pattern');
    if (!paths) {
      result.notes.push(`route ${route.path} uses a pattern that cannot be shown in Postman and was left out`);
      continue;
    }
    for (const path of paths) result.routes.push({ method: route.method === 'ALL' ? 'ANY' : route.method, path });
  }
  // @hono/zod-openapi
  if (!options.openapi && typeof hono.getOpenAPIDocument === 'function') {
    result.openApi = hono.getOpenAPIDocument({
      openapi: '3.0.0',
      info: { title: options.collectionName ?? 'Hono', version: '1.0.0' },
    }) as Record<string, unknown>;
  }
  return result;
}

const adapter = (app: unknown): Adapter => ({
  label: 'Hono',
  defaultBaseUrl: 'http://localhost:3000',
  read: (options) => readHono(app, options),
});

/** Call it after your routes. Never throws, so awaiting it is optional. */
export function pman(app: unknown, options?: PmanOptions): Promise<void> {
  return syncApp(adapter(app), options);
}

export default pman;
export type { PmanOptions, RouteDocs, RoutesOption } from './options.js';
