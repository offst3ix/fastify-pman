import type { Adapter, AdapterResult } from './adapter.js';
import { toJsonSchema } from './json-schema.js';
import { jsonBody, parametersFrom } from './operation-schemas.js';
import type { PmanOptions } from './options.js';
import { toOpenApiPaths } from './path-syntax.js';
import { syncApp } from './run.js';

type Json = Record<string, unknown>;
type ElysiaApp = {
  routes: Array<{ method: string; path: string; hooks?: Json }>;
  definitions?: { type?: Record<string, unknown> };
};

const CONTENT_TYPES: Record<string, string> = {
  formdata: 'multipart/form-data',
  urlencoded: 'application/x-www-form-urlencoded',
  text: 'text/plain',
};

export function readElysia(app: unknown): AdapterResult {
  const elysia = app as ElysiaApp;
  const result: AdapterResult = { routes: [], notes: [], schemas: {} };
  if (!Array.isArray(elysia?.routes)) {
    result.notes.push('the first argument has to be the Elysia app');
    return result;
  }
  const models = elysia.definitions?.type ?? {};

  for (const route of elysia.routes) {
    if (route.method === 'WS') {
      result.notes.push(`WebSocket ${route.path} was left out`);
      continue;
    }
    const paths = toOpenApiPaths(route.path, 'pattern');
    if (!paths) {
      result.notes.push(`route ${route.path} uses a pattern that cannot be shown in Postman and was left out`);
      continue;
    }
    const hooks = route.hooks ?? {};
    const read = (part: string): Json | undefined => {
      const value = hooks[part];
      if (!value) return undefined;
      // A string names a schema registered with .model()
      const schema = toJsonSchema(typeof value === 'string' ? models[value] : value);
      if (!schema) result.notes.push(`${part} schema of ${route.method} ${route.path} could not be read`);
      return schema;
    };
    const detail = (hooks.detail && typeof hooks.detail === 'object' ? hooks.detail : {}) as Json;
    const contentType = CONTENT_TYPES[String(hooks.type ?? hooks.parse)] ?? undefined;
    const operation: Json = {
      ...jsonBody(read('body'), contentType),
      parameters: [
        ...parametersFrom(read('params'), 'path'),
        ...parametersFrom(read('query'), 'query'),
        ...parametersFrom(read('headers'), 'header'),
      ],
      ...detail,
    };
    if (!operation.summary && typeof operation.description === 'string') operation.summary = operation.description;
    for (const path of paths) {
      const inPath = (p: Json): boolean => p.in !== 'path' || path.includes(`{${String(p.name)}}`);
      result.routes.push({
        method: route.method === 'ALL' ? 'ANY' : route.method,
        path,
        operation: { ...operation, parameters: (operation.parameters as Json[]).filter(inPath) },
      });
    }
  }
  return result;
}

const adapter = (app: unknown): Adapter => ({
  label: 'Elysia',
  defaultBaseUrl: 'http://localhost:3000',
  read: () => readElysia(app),
});

/** Call it after your routes. Never throws, so awaiting it is optional. */
export function pman(app: unknown, options?: PmanOptions): Promise<void> {
  return syncApp(adapter(app), options);
}

export default pman;
export type { PmanOptions, RouteDocs, RoutesOption } from './options.js';
