import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import Fastify from 'fastify';
import swagger from '@fastify/swagger';
import pman from '../dist/index.js';

/** An in-memory Postman. `strip` drops `_pman`, as an API that ignores unknown fields would. */
async function withPostman({ strip }, run) {
  const dir = await mkdtemp(join(tmpdir(), 'pman-user-'));
  const statePath = join(dir, 'sync.json');
  const store = { collection: null };
  const fetchImpl = async (url, init) => {
    if (init.method === 'GET') {
      return String(url).includes('/collections/')
        ? Response.json({ collection: store.collection })
        : Response.json({ collections: [] });
    }
    const drop = (key, value) => (strip && key === '_pman' ? undefined : value);
    store.collection = JSON.parse(init.body, drop).collection;
    return Response.json({ collection: { uid: 'uid-1' } });
  };
  const sync = async (routes, options = {}) => {
    const app = Fastify({ logger: false });
    await app.register(swagger, {
      openapi: {
        openapi: '3.0.0',
        info: { title: 'API', version: '1.0.0' },
        components: { securitySchemes: { bearer: { type: 'http', scheme: 'bearer' } } },
      },
    });
    for (const [method, url, schema = {}] of routes) {
      app.route({ method, url, schema, handler: async () => ({}) });
    }
    await app.register(pman, {
      workspaceId: 'ws',
      postmanApiKey: 'k',
      statePath,
      updateCheck: false,
      fetchImpl,
      ...options,
    });
    await app.ready();
    await app.close();
  };
  try {
    await run({ store, sync });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

function requests(items, path = []) {
  return items.flatMap((x) =>
    Array.isArray(x.item) ? requests(x.item, [...path, x.name]) : [{ path: [...path, x.name].join('/'), item: x }],
  );
}
const paths = (store) => requests(store.collection.item).map((r) => r.path).sort();
const at = (store, path) => requests(store.collection.item).find((r) => r.path === path)?.item;
const folder = (store, name) => store.collection.item.find((x) => x.name === name);
const own = (name, path) => ({ name, request: { method: 'GET', url: { path } } });
const authOf = (item) => (item.request.header ?? []).filter((h) => h.key === 'Authorization').map((h) => h.value);

const USERS = ['GET', '/users', { 'x-pman-name': 'List users' }];
const ADMIN = ['POST', '/auth/user/admin/create'];

for (const strip of [false, true]) {
  const label = strip ? ' (Postman drops _pman)' : '';

  test(`auth header reaches every folder depth, but not the user's requests${label}`, async () => {
    await withPostman({ strip }, async ({ store, sync }) => {
      await sync([USERS, ADMIN]);
      store.collection.item.push({ name: 'Mine', item: [own('Other API', ['other'])] });
      await sync([USERS, ADMIN]);
      assert.deepEqual(authOf(at(store, 'Users/List users')), ['Bearer {{token}}']);
      assert.deepEqual(authOf(at(store, 'Auth/User/Admin/POST create')), ['Bearer {{token}}']);
      assert.deepEqual(authOf(at(store, 'Mine/Other API')), []);
    });
  });

  test(`token entered in the collection survives a sync${label}`, async () => {
    await withPostman({ strip }, async ({ store, sync }) => {
      await sync([USERS]);
      const token = () => store.collection.variable.filter((v) => v.key === 'token');
      assert.deepEqual(token().map((v) => v.value), ['']);
      token()[0].value = 'secret';
      await sync([USERS]);
      assert.deepEqual(token().map((v) => v.value), ['secret']);
    });
  });

  test(`own requests, copies and folders inside a generated folder survive${label}`, async () => {
    await withPostman({ strip }, async ({ store, sync }) => {
      await sync([USERS, ADMIN]);
      const users = folder(store, 'Users');
      const script = (text) => [{ listen: 'test', script: { exec: [text] } }];
      const copy = { ...structuredClone(users.item[0]), name: 'List users Copy', event: script('copy') };
      const edited = structuredClone(users.item[0]);
      edited.name = 'One user';
      edited.request.url = { path: ['users', '42'] };
      delete edited._pman;
      users.item[0].event = script('original');
      users.item.unshift(copy);
      users.item.push(edited, own('By hand', ['by-hand']), { name: 'Drafts', item: [own('Draft', ['draft'])] });

      const expected = [
        'Auth/User/Admin/POST create',
        'Users/By hand',
        'Users/Drafts/Draft',
        'Users/List users',
        'Users/List users Copy',
        'Users/One user',
      ];
      for (let i = 0; i < 3; i += 1) {
        await sync([USERS, ADMIN]);
        assert.deepEqual(paths(store), expected);
        assert.equal(store.collection.item.filter((x) => x.name === 'Users').length, 1);
      }
      assert.deepEqual(at(store, 'Users/List users').event, script('original'));
      assert.deepEqual(at(store, 'Users/List users Copy').event, script('copy'));
    });
  });

  test(`requests of deleted routes are removed, own ones stay${label}`, async () => {
    await withPostman({ strip }, async ({ store, sync }) => {
      await sync([USERS, ['GET', '/users/old'], ADMIN]);
      folder(store, 'Users').item.push(own('By hand', ['by-hand']));
      // Without the generated description only the state file knows this request.
      at(store, 'Users/GET old').request.description = 'my notes';
      at(store, 'Users/GET old').description = 'my notes';
      await sync([USERS]);
      assert.deepEqual(paths(store), ['Users/By hand', 'Users/List users']);
    });
  });

  test(`changing the folder layout moves generated requests once${label}`, async () => {
    await withPostman({ strip }, async ({ store, sync }) => {
      const tagged = ['POST', '/auth/user/admin/create', { tags: ['Accounts'] }];
      await sync([tagged]);
      await sync([tagged], { folderStrategy: 'tags' });
      assert.deepEqual(paths(store), ['Accounts/POST create']);
      await sync([tagged], { pathFolderNesting: 'flat' });
      assert.deepEqual(paths(store), ['Auth/POST create']);
      await sync([tagged]);
      assert.deepEqual(paths(store), ['Auth/User/Admin/POST create']);
    });
  });
}
