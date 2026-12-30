import { readFile } from 'node:fs/promises';
import type { AdapterResult, DetectedRoute } from './adapter.js';
import { toJsonSchema } from './json-schema.js';
import type { RouteDocs, RoutesOption } from './options.js';
import { isHttpMethod, normalizeOpenApiPath, routeKey } from './route-id.js';

type Json = Record<string, unknown>;

/** Example values that are written into the finished Postman request, by route key. */
export type RouteExamples = Map<string, RouteDocs>;

export type BuiltOpenApi = { openApi: Json; examples: RouteExamples; notes: string[] };

function isRecord(x: unknown): x is Json {
  return !!x && typeof x === 'object' && !Array.isArray(x);
}

/** Loads the `openapi` option: a document, a function that returns one, a URL or a JSON file. */
export async function loadOpenApi(source: unknown, fetchImpl: typeof fetch): Promise<Json> {
  let doc = typeof source === 'function' ? await (source as () => unknown)() : source;
  if (typeof doc === 'string') {
    let text: string;
    if (/^https?:\/\//i.test(doc)) {
      const res = await fetchImpl(doc, {
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(15_000),
      });
      if (!res.ok) throw new Error(`could not load the OpenAPI document: HTTP ${res.status}`);
      text = await res.text();
    } else {
      text = await readFile(doc, 'utf8');
    }
    try {
      doc = JSON.parse(text);
    } catch {
      throw new Error('the OpenAPI document is not valid JSON');
    }
  }
  if (!isRecord(doc) || !isRecord(doc.paths)) {
    throw new Error('the openapi option did not return an OpenAPI document with paths');
  }
  if (typeof doc.openapi !== 'string') {
    throw new Error('only OpenAPI 3 documents are supported');
  }
  return doc;
}

/** The same for `/users/{id}` and `/users/{userId}`, which are one route. */
function shapeOf(path: string): string {
  const shape = normalizeOpenApiPath(path).replace(/\{[^}]*\}/g, '{}');
  return shape.length > 1 ? shape.replace(/\/$/, '') : shape;
}

/** Path of the first server, e.g. `/api` for `https://example.com/api`. */
function serverPath(openApi: Json): string {
  const first = Array.isArray(openApi.servers) ? openApi.servers[0] : undefined;
  if (!isRecord(first) || typeof first.url !== 'string') return '';
  try {
    return new URL(first.url, 'http://local.invalid').pathname.replace(/\/$/, '');
  } catch {
    return '';
  }
}

function pathParameters(path: string, existing: unknown): unknown[] {
  const declared = Array.isArray(existing) ? existing : [];
  const names = [...path.matchAll(/\{([^}]+)\}/g)].map((m) => m[1]);
  const missing = names.filter((n) => !declared.some((p) => isRecord(p) && p.in === 'path' && p.name === n));
  return [
    ...missing.map((name) => ({ name, in: 'path', required: true, schema: { type: 'string' } })),
    ...declared,
  ];
}

function withDocs(operation: Json, docs: RouteDocs, key: string, notes: string[]): Json {
  const op: Json = { ...operation };
  if (docs.name) op['x-pman-name'] = docs.name;
  if (docs.description) op.summary = docs.description;
  if (docs.tags) op.tags = docs.tags;

  const parameters = Array.isArray(op.parameters) ? [...op.parameters] : [];
  const declare = (where: 'query' | 'header', values: Record<string, unknown> | undefined): void => {
    for (const name of Object.keys(values ?? {})) {
      const known = parameters.some(
        (p) => isRecord(p) && p.in === where && String(p.name).toLowerCase() === name.toLowerCase(),
      );
      if (!known) parameters.push({ name, in: where, schema: { type: 'string' } });
    }
  };
  declare('query', docs.query);
  declare('header', docs.headers);
  op.parameters = parameters;

  if (docs.bodySchema !== undefined) {
    const schema = toJsonSchema(docs.bodySchema);
    if (schema) op.requestBody = { content: { 'application/json': { schema } } };
    else notes.push(`bodySchema of ${key} is not a JSON Schema and was ignored`);
  }
  if (docs.body !== undefined && !op.requestBody) {
    op.requestBody = { content: { 'application/json': { schema: { type: 'object' } } } };
  }
  return op;
}

function parseDocsKey(key: string): { method: string; path: string } | null {
  const m = /^\s*([a-z]+)\s+(\/\S*)\s*$/i.exec(key);
  if (!m || !isHttpMethod(m[1])) return null;
  return { method: m[1].toUpperCase(), path: normalizeOpenApiPath(m[2]) };
}

/**
 * Combines the framework's own OpenAPI document, the routes found in the app and the `routes`
 * option into one document. Nothing is invented: routes without a schema stay without one.
 */
export function buildOpenApi(
  result: AdapterResult,
  routesOption: RoutesOption | undefined,
  title: string,
): BuiltOpenApi {
  const notes = [...result.notes];
  const examples: RouteExamples = new Map();
  const source = result.openApi;
  const prefix = source ? serverPath(source) : '';

  type Entry = { method: string; path: string; operation: Json };
  const entries = new Map<string, Entry>();
  const add = (method: string, path: string, operation: Json): void => {
    const id = `${method} ${shapeOf(path)}`;
    if (!entries.has(id)) entries.set(id, { method, path, operation });
  };

  // Fields next to the methods, such as shared parameters, are kept.
  const pathItems: Record<string, Json> = {};
  for (const [path, item] of Object.entries(isRecord(source?.paths) ? source.paths : {})) {
    if (!isRecord(item)) continue;
    const shared: Json = {};
    for (const [key, value] of Object.entries(item)) {
      if (!isHttpMethod(key)) shared[key] = value;
      else if (isRecord(value)) {
        const summary = typeof value.summary === 'string' && value.summary.trim() ? value.summary : value.description;
        const operation: Json = { ...value };
        if (typeof summary === 'string' && summary.trim()) operation.summary = summary;
        add(key.toUpperCase(), path, operation);
      }
    }
    pathItems[path] = shared;
  }

  const docs = new Map<string, { key: string; docs: RouteDocs | false; path: string; used: boolean }>();
  for (const [key, value] of Object.entries(routesOption ?? {})) {
    const parsed = parseDocsKey(key);
    if (!parsed) {
      notes.push(`routes option: "${key}" should look like "GET /users/:id"`);
      continue;
    }
    docs.set(`${parsed.method} ${shapeOf(parsed.path)}`, { key, docs: value, path: parsed.path, used: false });
  }

  const unknownMethods = new Set<string>();
  const guessed = new Set<string>();
  for (const route of result.routes) {
    const local = prefix && route.path.startsWith(`${prefix}/`) ? route.path.slice(prefix.length) : route.path;
    for (const method of methodsOf(route, local, docs, source ? entries : undefined, guessed)) {
      if (!isHttpMethod(method)) unknownMethods.add(`${method} ${local}`);
      else add(method, local, { ...route.operation });
    }
  }
  if (unknownMethods.size) {
    notes.push(`methods that Postman's OpenAPI import does not know were left out: ${[...unknownMethods].join(', ')}`);
  }

  if (guessed.size) {
    notes.push(`added as GET because the code answers every method: ${[...guessed].join(', ')}. Name the right methods with the routes option`);
  }

  const paths: Record<string, Json> = {};
  const operationIds = new Set<string>();
  for (const [id, entry] of entries) {
    const extra = docs.get(id);
    if (extra) extra.used = true;
    if (extra?.docs === false || entry.operation.hide === true) continue;

    let operation: Json = { ...entry.operation };
    delete operation.hide;
    if (extra?.docs) {
      operation = withDocs(operation, extra.docs, extra.key, notes);
      examples.set(routeKey(entry.method, entry.path), extra.docs);
    }
    const shared = { ...pathItems[entry.path] };
    const inherited = Array.isArray(shared.parameters) ? shared.parameters : [];
    operation.parameters = pathParameters(entry.path, [
      ...(Array.isArray(operation.parameters) ? operation.parameters : []),
      ...inherited,
    ]);
    if (!isRecord(operation.responses) || !Object.keys(operation.responses).length) {
      operation.responses = { default: { description: '' } };
    }
    if (typeof operation.operationId === 'string') {
      // pman recognises a request by this id, so it has to be unique.
      if (operationIds.has(operation.operationId)) delete operation.operationId;
      else operationIds.add(operation.operationId);
    }
    delete shared.parameters;
    paths[entry.path] ??= { ...shared };
    paths[entry.path][entry.method.toLowerCase()] = operation;
  }

  for (const entry of docs.values()) {
    if (!entry.used) notes.push(`routes option: no route matches "${entry.key}"`);
  }

  const openApi: Json = source
    ? { ...source, paths }
    : { openapi: '3.0.3', info: { title, version: '1.0.0' }, paths };
  if (result.schemas && Object.keys(result.schemas).length) {
    const components = isRecord(openApi.components) ? openApi.components : {};
    const schemas = isRecord(components.schemas) ? components.schemas : {};
    openApi.components = { ...components, schemas: { ...result.schemas, ...schemas } };
  }
  return { openApi, examples, notes };
}

function methodsOf(
  route: DetectedRoute,
  path: string,
  docs: Map<string, { path: string }>,
  documented: Map<string, unknown> | undefined,
  guessed: Set<string>,
): string[] {
  if (route.method !== 'ANY') return [route.method];
  const shape = shapeOf(path);
  const at = (keys: Iterable<string>): string[] =>
    [...keys].filter((k) => k.slice(k.indexOf(' ') + 1) === shape).map((k) => k.slice(0, k.indexOf(' ')));

  const known = [...new Set([...(documented ? at(documented.keys()) : []), ...at(docs.keys()), ...(route.methods ?? [])])];
  if (known.length) return known;
  guessed.add(path);
  return ['GET'];
}

/** Routes that usually take a body but have none described. */
export function routesWithoutBody(openApi: Json): string[] {
  const out: string[] = [];
  for (const [path, item] of Object.entries(isRecord(openApi.paths) ? openApi.paths : {})) {
    if (!isRecord(item)) continue;
    for (const method of ['post', 'put', 'patch']) {
      const operation = item[method];
      if (isRecord(operation) && !operation.requestBody) out.push(`${method.toUpperCase()} ${path}`);
    }
  }
  return out;
}
