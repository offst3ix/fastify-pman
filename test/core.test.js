import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import express from 'express';
import Fastify from 'fastify';
import swagger from '@fastify/swagger';
import { z } from 'zod';
import pman from '../dist/express.js';
import fastifyPman from '../dist/index.js';
import { toOpenApiPaths } from '../dist/path-syntax.js';
import { requestOf, requests, routesOf, withPostman } from './helpers/postman.js';

const ok = () => {};
function app() {
  const a = express();
  a.get('/users', ok);
  a.get('/users/:id', ok);
  a.post('/users', ok);
  a.post('/auth/user/admin/create', ok);
  return a;
}

test('routes option adds name, description, parameters and body', async () => {
  await withPostman(async ({ store, options, lines }) => {
    await pman(app(), {
      ...options,
      routes: {
        'GET /users': { name: 'List users', tags: ['People'], query: { page: 2 }, headers: { 'X-Team': 'red' } },
        'GET /users/{userId}': { params: { id: '42' } },
        'POST /users': { name: 'Create user', description: 'Needs the admin role.', body: { name: 'Ada', tags: [1] } },
        'POST /auth/user/admin/create': false,
        'GET /missing': { name: 'x' },
        nonsense: { name: 'x' },
      },
    });
    assert.deepEqual(routesOf(store), ['GET /users', 'GET /users/{id}', 'POST /users']);
    assert.deepEqual(requests(store.collection.item).map((r) => r.path).sort(), ['Users/Create user', 'Users/GET {id}', 'Users/List users']);
    const list = requestOf(store, 'GET /users');
    assert.deepEqual(list.url.query.map((q) => [q.key, q.value]), [['page', '2']]);
    assert.ok(list.header.some((h) => h.key === 'X-Team' && h.value === 'red'));
    assert.equal(requestOf(store, 'GET /users/{id}').url.variable[0].value, '42');
    const create = requestOf(store, 'POST /users');
    assert.deepEqual(JSON.parse(create.body.raw), { name: 'Ada', tags: [1] });
    assert.ok(create.header.some((h) => h.key === 'Content-Type' && h.value === 'application/json'));
    assert.match(create.description, /^Needs the admin role\./);
    assert.ok(lines.some((l) => l.includes('no route matches "GET /missing"')));
    assert.ok(lines.some((l) => l.includes('"nonsense" should look like')));
  });
});

test('bodySchema takes JSON Schema and Zod', async () => {
  await withPostman(async ({ store, options }) => {
    const properties = { nickname: { type: 'string' } };
    await pman(app(), {
      ...options,
      routes: {
        'POST /users': { bodySchema: { type: 'object', properties } },
        'POST /auth/user/admin/create': { bodySchema: z.object({ email: z.string() }) },
      },
    });
    assert.match(requestOf(store, 'POST /users').body.raw, /nickname/);
    assert.match(requestOf(store, 'POST /auth/user/admin/create').body.raw, /email/);
  });
});

test('openapi option: object, function and file; the server path is not doubled', async () => {
  const doc = {
    openapi: '3.0.0',
    info: { title: 'x', version: '1' },
    servers: [{ url: 'https://example.com/v1' }],
    components: { securitySchemes: { bearer: { type: 'http', scheme: 'bearer' } } },
    paths: { '/users/{userId}': { get: { summary: 'One user', responses: { 200: { description: '' } } } } },
  };
  await withPostman(async ({ store, options, dir }) => {
    const file = join(dir, 'openapi.json');
    await writeFile(file, JSON.stringify(doc));
    const a = express();
    a.get('/v1/users/:id', ok);
    a.get('/v1/other', ok);
    for (const openapi of [doc, async () => doc, file]) {
      await pman(a, { ...options, openapi });
      assert.deepEqual(routesOf(store), ['GET /other', 'GET /users/{userId}']);
      const request = requestOf(store, 'GET /users/{userId}');
      assert.ok(request.header.some((h) => h.value === 'Bearer {{token}}'));
      assert.equal(store.collection.variable.find((v) => v.key === 'baseUrl').value, 'https://example.com/v1');
    }
  });
});

test('what the user added survives a sync with every adapter, here Express', async () => {
  await withPostman(async ({ store, options }) => {
    const auth = { ...options, auth: { type: 'bearer' } };
    await pman(app(), auth);
    store.collection.variable.find((v) => v.key === 'token').value = 'secret';
    store.collection.item.find((x) => x.name === 'Users').item.push({ name: 'Mine', request: { method: 'GET', url: { path: ['mine'] } } });
    await pman(app(), auth);
    assert.equal(store.collection.variable.find((v) => v.key === 'token').value, 'secret');
    const all = requests(store.collection.item);
    const mine = all.find((r) => r.path === 'Users/Mine');
    assert.equal(mine.item.request.header, undefined);
    const deep = all.find((r) => r.path === 'Auth/User/Admin/POST create');
    assert.ok(deep.item.request.header.some((h) => h.key === 'Authorization'));
  });
});

test('errors never reach the app and never show the API key', async () => {
  await withPostman(async ({ options, lines, readState }) => {
    const key = options.postmanApiKey;
    const cases = [
      { fetchImpl: async () => { throw new Error(`invalid header value "${key}"`); } },
      { fetchImpl: async () => new Response(`{"error":{"message":"bad ${key}"}}`, { status: 500 }) },
      { openapi: () => { throw new Error('broken'); } },
      { openapi: { swagger: '2.0', paths: {} } },
      { collectionName: 42 },
      { logger: { info: () => { throw new Error('log'); }, warn: null, error: null } },
    ];
    for (const extra of cases) await pman(app(), { ...options, ...extra });
    await pman(undefined, options);
    await pman({}, options);
    assert.ok(lines.filter((l) => l.includes('sync failed')).length >= 5);
    assert.ok(lines.every((l) => !l.includes(key)));
    await pman(app(), options);
    assert.ok(!(await readState()).includes(key));
  });
});

test('without any route the collection is left alone', async () => {
  await withPostman(async ({ store, options, lines }) => {
    await pman(app(), options);
    const { writes } = store;
    await pman(express(), options);
    assert.equal(store.writes, writes);
    assert.ok(lines.some((l) => l.includes('no routes found')));
  });
});

test('Fastify starts even when Postman does not answer', async () => {
  await withPostman(async ({ options, lines }) => {
    const server = Fastify({ pluginTimeout: 500 });
    await server.register(swagger, { openapi: { openapi: '3.0.0', info: { title: 'x', version: '1' } } });
    server.get('/x', async () => ({}));
    let release;
    const stuck = new Promise((resolve) => { release = resolve; });
    await server.register(fastifyPman, { ...options, fetchImpl: () => stuck });
    await server.ready();
    release(new Response('{}', { status: 500 }));
    await server.close();
    assert.ok(lines.some((l) => l.includes('continues in the background')));
  });
});

test('Fastify takes the routes option too', async () => {
  await withPostman(async ({ store, options }) => {
    const server = Fastify();
    await server.register(swagger, { openapi: { openapi: '3.0.0', info: { title: 'x', version: '1' } } });
    server.post('/x', async () => ({}));
    await server.register(fastifyPman, { ...options, routes: { 'POST /x': { name: 'Do x', body: { a: 1 } } } });
    await server.ready();
    await server.close();
    assert.equal(requests(store.collection.item)[0].item.name, 'Do x');
    assert.deepEqual(JSON.parse(requestOf(store, 'POST /x').body.raw), { a: 1 });
  });
});

test('toOpenApiPaths', () => {
  const cases = [
    ['/a/:id', 'optional', ['/a/{id}']],
    ['a//b/', 'optional', ['/a/b']],
    ['/a{/:b{/:c}}', 'optional', ['/a', '/a/{b}', '/a/{b}/{c}']],
    ['/a/:id{[0-9]{2}}', 'pattern', ['/a/{id}']],
    ['/:lang?/a', 'pattern', ['/a', '/{lang}/a']],
    ['/a/*/b/*', 'pattern', ['/a/{wildcard}/b/{wildcard2}']],
    ['/a/:rest+', 'pattern', ['/a/{rest}']],
    ['/ab?cd', 'pattern', null],
    ['/(a|b)', 'pattern', null],
    ['/a\\:b', 'optional', ['/a:b']],
  ];
  for (const [path, braces, expected] of cases) assert.deepEqual(toOpenApiPaths(path, braces), expected, path);
});
