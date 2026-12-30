import type { Adapter, AdapterResult } from './adapter.js';
import { joiToJsonSchema } from './joi-schema.js';
import { toJsonSchema } from './json-schema.js';
import { jsonBody, parametersFrom } from './operation-schemas.js';
import type { PmanOptions } from './options.js';
import { joinPaths } from './path-syntax.js';
import { syncApp } from './run.js';

type Json = Record<string, unknown>;
type HapiServer = {
  table: () => Array<{
    method: string;
    path: string;
    settings: { description?: string; notes?: string | string[]; tags?: string[]; validate?: Json };
  }>;
};

/** `{name?}` is optional, `{name*}` and `{name*2}` take several segments. */
function hapiPaths(path: string): string[] {
  const full = path.replace(/\{([^}*?]+)[^}]*\}/g, '{$1}');
  const optional = /\{[^}]*(?:\?|\*)\}$/.test(path);
  return optional ? [joinPaths('', full.replace(/\{[^}]*\}$/, '')), full] : [full];
}

export function readHapi(server: unknown): AdapterResult {
  const result: AdapterResult = { routes: [], notes: [] };
  if (typeof (server as HapiServer)?.table !== 'function') {
    result.notes.push('the first argument has to be the hapi server');
    return result;
  }
  for (const route of (server as HapiServer).table()) {
    const { description, notes, tags, validate } = route.settings;
    const read = (part: string): Json | undefined => {
      const value = validate?.[part];
      if (!value || typeof value !== 'object') return undefined;
      const schema = joiToJsonSchema(value) ?? toJsonSchema(value);
      if (!schema) result.notes.push(`${part} schema of ${route.method.toUpperCase()} ${route.path} could not be read`);
      return schema;
    };
    const summary = [description, ...(Array.isArray(notes) ? notes : [notes])].filter(Boolean).join('\n\n');
    const method = route.method === '*' ? 'ANY' : route.method.toUpperCase();
    const body = method === 'GET' ? undefined : read('payload');
    const parameters = [
      ...parametersFrom(read('params'), 'path'),
      ...parametersFrom(read('query'), 'query'),
      ...parametersFrom(read('headers'), 'header'),
    ];
    for (const path of hapiPaths(route.path)) {
      result.routes.push({
        method,
        path,
        operation: {
          ...(summary ? { summary } : {}),
          ...(tags?.length ? { tags } : {}),
          ...jsonBody(body),
          parameters: parameters.filter((p) => p.in !== 'path' || path.includes(`{${String(p.name)}}`)),
        },
      });
    }
  }
  return result;
}

const adapter = (server: unknown): Adapter => ({
  label: 'hapi',
  defaultBaseUrl: 'http://localhost:3000',
  read: () => readHapi(server),
});

/** Call it after your routes. Never throws, so awaiting it is optional. */
export function pman(server: unknown, options?: PmanOptions): Promise<void> {
  return syncApp(adapter(server), options);
}

export default pman;
export type { PmanOptions, RouteDocs, RoutesOption } from './options.js';
