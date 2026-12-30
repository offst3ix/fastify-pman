import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { apps } from '../e2e/apps.mjs';
import { blankSource, readComparedMethods, readExports } from '../dist/files/source.js';
import { routesOf } from './helpers/postman.js';

const bin = join(dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'pman.js');
const KEY = 'PMAK-command-secret';

async function withProject(files, run) {
  const dir = await mkdtemp(join(tmpdir(), 'pman-sync-'));
  const store = { collection: null, writes: 0, fail: false };
  const server = createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    if (store.fail) {
      res.statusCode = 500;
      return res.end(`no ${req.headers['x-api-key']}`);
    }
    if (body) {
      store.collection = JSON.parse(body).collection;
      store.writes += 1;
    }
    const list = req.method === 'GET' && !req.url.startsWith('/collections/');
    res.end(JSON.stringify(list ? { collections: [] } : { collection: req.method === 'GET' ? store.collection : { uid: 'u' } }));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const write = async (file, content) => {
    await mkdir(dirname(join(dir, file)), { recursive: true });
    await writeFile(join(dir, file), content);
  };
  const start = (args, key = KEY) => {
    const env = { ...process.env, FAKE_POSTMAN: `http://127.0.0.1:${server.address().port}`, POSTMAN_WORKSPACE_ID: 'ws', POSTMAN_API_KEY: key };
    if (!key) delete env.POSTMAN_API_KEY;
    const child = spawn(process.execPath, [bin, 'sync', ...args], { cwd: dir, env });
    let out = '';
    for (const s of [child.stdout, child.stderr]) s.on('data', (c) => { out += c; });
    return { child, out: () => out, done: once(child, 'close').then(([code]) => code) };
  };
  try {
    for (const [file, content] of Object.entries(files)) await write(file, content);
    await run({ dir, store, write, start });
  } finally {
    server.close();
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
}

const pkg = (name) => JSON.stringify({ dependencies: { [name]: '*' } });
// React Router needs its own command line for the route tree, so it is only covered by test:e2e.
for (const [name, dependency] of [
  ['next', 'next'], ['nuxt', 'nuxt'], ['nitro', 'nitropack'], ['sveltekit', '@sveltejs/kit'], ['astro', 'astro'],
]) {
  test(`pman sync reads a ${name} project`, async () => {
    await withProject({ ...apps[name].files, 'package.json': pkg(dependency) }, async ({ store, start, dir }) => {
      const run = start([]);
      assert.equal(await run.done, 0, run.out());
      assert.deepEqual(routesOf(store), [...apps[name].routes].sort());
      assert.ok(!run.out().includes(KEY));
      assert.ok(!(await readFile(join(dir, '.postman-sync.json'), 'utf8')).includes(KEY));
    });
  });
}

const CONFIG = `export default { postmanApiBase: process.env.FAKE_POSTMAN, updateCheck: false, routes: { 'POST /api/users': { name: 'Create user' } } };`;
const ROUTE = 'export async function POST() {}';

test('src folder, .env and dry run', async () => {
  await withProject({ 'package.json': pkg('next'), 'pman.config.mjs': CONFIG, 'src/app/api/users/route.ts': ROUTE }, async ({ store, start, write }) => {
    const dry = start(['--dry-run'], '');
    assert.equal(await dry.done, 0);
    assert.match(dry.out(), /POST +\/api\/users/);
    const noKey = start([], '');
    assert.equal(await noKey.done, 0);
    assert.match(noKey.out(), /skipped \(set postmanApiKey/);
    assert.equal(store.writes, 0);
    await write('.env.local', `POSTMAN_API_KEY=${KEY}`);
    const run = start([], '');
    assert.equal(await run.done, 0);
    assert.match(run.out(), /created Postman collection/);
    assert.equal(store.collection.item[0].item[0].name, 'Create user');
    const dryWithKey = start(['--dry-run']);
    assert.equal(await dryWithKey.done, 0);
    assert.equal(store.writes, 1);
  });
});

test('failures give exit code 1 and a clear line without the key', async () => {
  await withProject({ 'package.json': pkg('express') }, async ({ start, write, store }) => {
    const wrong = start([]);
    assert.equal(await wrong.done, 1);
    assert.match(wrong.out(), /@st3ix\/pman\/express/);
    await write('package.json', pkg('next'));
    const empty = start([]);
    assert.equal(await empty.done, 1);
    assert.match(empty.out(), /no route folder found/);
    await write('app/api/users/route.ts', ROUTE);
    await write('pman.config.mjs', CONFIG);
    store.fail = true;
    const broken = start([]);
    assert.equal(await broken.done, 1);
    assert.match(broken.out(), /Postman API 500/);
    assert.ok(!broken.out().includes(KEY));
    const flag = start(['--nope']);
    assert.equal(await flag.done, 1);
  });
});

test('--watch syncs after a route or the config changes, and only then', async () => {
  await withProject({ 'package.json': pkg('next'), 'pman.config.mjs': CONFIG, 'app/api/users/route.ts': ROUTE }, async ({ store, start, write }) => {
    const run = start(['--watch']);
    const until = async (check, what) => {
      const end = Date.now() + 15_000;
      while (!check()) {
        assert.ok(Date.now() < end, `${what}\n${run.out()}`);
        await new Promise((r) => setTimeout(r, 50));
      }
    };
    try {
      await until(() => run.out().includes('watching'), 'did not start');
      assert.equal(store.writes, 1);
      await write('app/api/users/route.ts', `${ROUTE}\n// only a comment`);
      await new Promise((r) => setTimeout(r, 1200));
      assert.equal(store.writes, 1);
      await write('app/api/new/route.ts', 'export const GET = () => {}');
      await until(() => store.writes === 2, 'new route');
      assert.deepEqual(routesOf(store), ['GET /api/new', 'POST /api/users']);
      await write('pman.config.mjs', CONFIG.replace('Create user', 'Add user'));
      await until(() => JSON.stringify(store.collection).includes('Add user'), 'config');
      await write('pman.config.mjs', 'syntax error');
      await until(() => run.out().includes('sync failed'), 'broken config');
      assert.equal(run.child.exitCode, null);
    } finally {
      run.child.kill();
      await run.done;
    }
  });
});

test('exports and methods are read from code, not from comments or strings', () => {
  const { code, bare } = blankSource(`
    // export const PUT = 1
    /* export function DELETE() {} */
    const text = "export const PATCH = 1"; const t = \`\${ { a: '}' }.a } export const HEAD = 1\`;
    const re = /['"\`]/; const half = 4 / 2;
    export type GETTER = string;
    export { read as GET, type Foo };
    export const { a: POST, OPTIONS } = handlers;
    // if (req.method === 'PATCH')
    if (req.method !== "POST") {}
    if (['PUT', 'GET'].includes(event.method)) {}
    switch (request.method) { case 'DELETE': }
  `);
  assert.deepEqual([...readExports(bare).names].sort(), ['GET', 'OPTIONS', 'POST']);
  assert.deepEqual(readComparedMethods(code).sort(), ['DELETE', 'GET', 'POST', 'PUT']);
  assert.equal(readExports('export * from "./x"').star, true);
});
