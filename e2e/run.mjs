/**
 * Installs the packed package into an empty project per framework, lets pman read the routes and
 * then requests every route from the running framework. Needs network access to npm.
 *
 *   npm run test:e2e                    all frameworks
 *   npm run test:e2e -- next express    only these
 */
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { apps } from './apps.mjs';

const repo = join(dirname(fileURLToPath(import.meta.url)), '..');
const PARALLEL = Number(process.env.E2E_PARALLEL) || 3;
const KEY = 'PMAK-e2e-secret';
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function npm(args, cwd) {
  // npm is a script on Windows, which only a shell can start.
  return execFileSync(`npm ${args.map((a) => `"${a}"`).join(' ')}`, { cwd, shell: true, encoding: 'utf8', stdio: 'pipe' });
}

async function run(command, args, options, onLine = () => {}) {
  // Its own process group, so that stop() also reaches the processes a dev server starts.
  const child = spawn(command, args, { ...options, stdio: ['ignore', 'pipe', 'pipe'], detached: process.platform !== 'win32' });
  let output = '';
  for (const stream of [child.stdout, child.stderr]) {
    stream.on('data', (chunk) => {
      output += chunk;
      onLine();
    });
  }
  return { child, output: () => output, done: new Promise((resolve) => child.once('exit', resolve)) };
}

function stop(child) {
  try {
    if (process.platform === 'win32') execFileSync('taskkill', ['/pid', String(child.pid), '/t', '/f'], { stdio: 'ignore' });
    else process.kill(-child.pid, 'SIGKILL');
  } catch {
    // already gone
  }
}

async function listen(handler) {
  const server = createServer(handler);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { port: server.address().port, close: () => server.close() };
}

async function fakePostman() {
  const store = { collection: null };
  const { port, close } = await listen(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    assert.equal(req.headers['x-api-key'], KEY);
    if (body) store.collection = JSON.parse(body).collection;
    res.setHeader('Content-Type', 'application/json');
    const one = req.url.startsWith('/collections/');
    res.end(JSON.stringify(req.method === 'GET' ? (one ? { collection: store.collection } : { collections: [] }) : { collection: { uid: 'uid' } }));
  });
  return { store, url: `http://127.0.0.1:${port}`, close };
}

function requests(items) {
  return items.flatMap((x) => (x.item ? requests(x.item) : [x]));
}
const keyOf = (item) => /- Key: `([^`]+)`/.exec(item.request.description)[1];

async function binOf(cwd, name) {
  const { readdirSync } = await import('node:fs');
  const modules = join(cwd, 'node_modules');
  const names = readdirSync(modules).flatMap((d) => (d.startsWith('@') ? readdirSync(join(modules, d)).map((s) => `${d}/${s}`) : [d]));
  for (const dir of names) {
    const file = join(modules, dir, 'package.json');
    if (!existsSync(file)) continue;
    const { bin, name: pkg } = JSON.parse(await readFile(file, 'utf8'));
    const script = typeof bin === 'string' ? (pkg === name ? bin : undefined) : bin?.[name];
    if (script) return join(modules, dir, script);
  }
  throw new Error(`no command ${name}`);
}

async function check(name, tarball, port) {
  const app = apps[name];
  const cwd = await mkdtemp(join(tmpdir(), `pman-e2e-${name}-`));
  const postman = await fakePostman();
  const env = {
    ...process.env, PORT: String(port), POSTMAN_API_KEY: KEY, POSTMAN_WORKSPACE_ID: 'ws', FAKE_POSTMAN: postman.url,
    CI: '1', NODE_ENV: 'development', NEXT_TELEMETRY_DISABLED: '1', ASTRO_TELEMETRY_DISABLED: '1', NUXT_TELEMETRY_DISABLED: '1',
  };
  let server;
  let log = '';
  try {
    await writeFile(join(cwd, 'package.json'), JSON.stringify({ name: 'e2e', private: true, ...(app.commonjs ? {} : { type: 'module' }) }));
    for (const [file, content] of Object.entries(app.files)) {
      await mkdir(dirname(join(cwd, file)), { recursive: true });
      await writeFile(join(cwd, file), content);
    }
    const installed = await run(`npm install --no-audit --no-fund ${[...app.install, tarball].map((p) => `"${p}"`).join(' ')}`, [], { cwd, shell: true });
    if ((await installed.done) !== 0) throw new Error(`npm install failed\n${installed.output()}`);
    if (!app.install.some((p) => /^fastify/.test(p))) assert.ok(!existsSync(join(cwd, 'node_modules/fastify')), 'Fastify was installed');
    if (app.compile) {
      const tsc = await run(process.execPath, [await binOf(cwd, 'tsc')], { cwd });
      if ((await tsc.done) !== 0) throw new Error(`tsc failed\n${tsc.output()}`);
    }

    if (app.start) {
      const sync = await run(process.execPath, [await binOf(cwd, 'pman'), 'sync'], { cwd, env });
      const code = await sync.done;
      log += sync.output();
      assert.equal(code, 0);
      const [bin, ...args] = app.start;
      server = await run(process.execPath, [await binOf(cwd, bin), ...args, String(port)], { cwd, env });
    } else {
      server = await run(process.execPath, [app.main ?? 'app.mjs'], { cwd, env });
    }

    const origin = `http://localhost:${port}`;
    const end = Date.now() + 90_000;
    for (;;) {
      try {
        const { status } = await fetch(origin, { signal: AbortSignal.timeout(30_000) });
        // Nuxt answers 503 until it has finished loading.
        if (status !== 503 && postman.store.collection) break;
      } catch {
        // not listening yet
      }
      if (Date.now() > end || server.child.exitCode !== null) throw new Error('the app did not start or did not sync');
      await wait(250);
    }

    const items = requests(postman.store.collection.item);
    assert.deepEqual(items.map(keyOf).sort(), [...app.routes].sort());
    for (const [key, text] of Object.entries(app.body ?? {})) {
      assert.match(items.find((i) => keyOf(i) === key).request.body.raw, new RegExp(text));
    }
    for (const key of app.routes) {
      const [method, path] = key.split(' ');
      const res = await fetch(origin + path.replace(/\{[^}]+\}/g, '1'), {
        method,
        headers: { 'Content-Type': 'application/json', Origin: origin },
        body: method === 'GET' ? undefined : '{}',
        signal: AbortSignal.timeout(60_000),
      });
      assert.ok(res.status < 400, `${key} answered ${res.status}`);
    }
    for (const path of app.missing ?? []) assert.equal((await fetch(origin + path)).status, 404);
    log += server.output();
    const state = await readFile(join(cwd, '.postman-sync.json'), 'utf8');
    assert.ok(!log.includes(KEY) && !state.includes(KEY), 'the API key was written somewhere');
    return { name, ok: true, routes: app.routes.length };
  } catch (err) {
    return { name, ok: false, error: `${err.message}\n${log}${server?.output() ?? ''}`.slice(0, 4000) };
  } finally {
    if (server) stop(server.child);
    postman.close();
    await wait(500);
    await rm(cwd, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 }).catch(() => {});
  }
}

const asked = process.argv.slice(2);
const names = asked.length ? asked : Object.keys(apps);
const unknown = names.filter((n) => !apps[n]);
if (unknown.length) throw new Error(`unknown: ${unknown.join(', ')}`);

const packed = await mkdtemp(join(tmpdir(), 'pman-pack-'));
const tarball = join(packed, JSON.parse(npm(['pack', '--json', '--ignore-scripts', '--pack-destination', packed], repo))[0].filename);
const queue = names.map((name, i) => ({ name, port: 41_000 + (process.pid % 500) * 40 + i }));
let failed = 0;
await Promise.all(
  Array.from({ length: PARALLEL }, async () => {
    for (let job = queue.shift(); job; job = queue.shift()) {
      const result = await check(job.name, tarball, job.port);
      if (!result.ok) failed += 1;
      console.log(result.ok ? `ok    ${result.name} (${result.routes} routes)` : `FAIL  ${result.name}\n${result.error}`);
      if (!result.ok && process.env.GITHUB_ACTIONS) {
        // Shown on the run page, also to people who cannot read the log.
        console.log(`::error title=${result.name}::${result.error.replace(/%/g, '%25').replace(/\r?\n/g, '%0A')}`);
      }
    }
  }),
);
await rm(packed, { recursive: true, force: true });
process.exitCode = failed ? 1 : 0;
