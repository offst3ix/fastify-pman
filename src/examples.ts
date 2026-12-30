import type { RouteExamples } from './build-openapi.js';
import { ensureCollectionVariable } from './auth.js';
import type { FolderedRoute } from './folders.js';
import { postmanRequestToRouteKey } from './route-id.js';

type Json = Record<string, unknown>;

function isRecord(x: unknown): x is Json {
  return !!x && typeof x === 'object' && !Array.isArray(x);
}

function setValues(entries: unknown, values: Record<string, unknown> | undefined): void {
  if (!Array.isArray(entries) || !values) return;
  for (const entry of entries) {
    if (!isRecord(entry)) continue;
    const name = Object.keys(values).find((k) => k.toLowerCase() === String(entry.key).toLowerCase());
    if (name !== undefined) entry.value = String(values[name]);
  }
}

/** Writes the example values from the `routes` option into freshly generated requests. */
export function applyExamples(collection: Json, examples: RouteExamples): void {
  const visit = (items: unknown): void => {
    if (!Array.isArray(items)) return;
    for (const item of items) {
      if (!isRecord(item)) continue;
      visit(item.item);
      const request = item.request;
      if (!isRecord(request) || !isRecord(request.url)) continue;
      const key = postmanRequestToRouteKey(String(request.method ?? ''), request.url);
      const docs = key ? examples.get(key) : undefined;
      if (!docs) continue;
      setValues(request.url.query, docs.query);
      setValues(request.url.variable, docs.params);
      setValues(request.header, docs.headers);
      if (docs.body !== undefined) {
        const body = isRecord(request.body) ? request.body : {};
        request.body = {
          ...body,
          mode: 'raw',
          raw: typeof docs.body === 'string' ? docs.body : JSON.stringify(docs.body, null, 2),
          options: { raw: { language: 'json', headerFamily: 'json' } },
        };
      }
    }
  };
  visit(collection.item);
}

/**
 * Postman only knows parameters that fill a whole segment. In `/{from}-{to}` they become
 * collection variables, which have to exist.
 */
export function ensureSegmentVariables(collection: Json, routes: FolderedRoute[]): void {
  for (const route of routes) {
    for (const segment of route.path.split('/')) {
      if (/^\{[^{}]+\}$/.test(segment)) continue;
      for (const [, name] of segment.matchAll(/\{([^{}]+)\}/g)) ensureCollectionVariable(collection, name);
    }
  }
}
