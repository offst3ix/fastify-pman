import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/** Skips tests of frameworks that do not run on this Node.js version. */
export const needsNode = (major) => ({ skip: Number(process.versions.node.split('.')[0]) < major && `needs Node.js ${major}` });

/** An in-memory Postman, a state file in a temporary folder and a logger that remembers its lines. */
export async function withPostman(run) {
  const dir = await mkdtemp(join(tmpdir(), 'pman-test-'));
  const statePath = join(dir, 'sync.json');
  const store = { collection: null, writes: 0 };
  const lines = [];
  const line = (details, message) => {
    const text = typeof details === 'string' ? details : `${message} ${JSON.stringify(details)} ${details.err?.stack ?? ''}`;
    lines.push(text);
  };
  const fetchImpl = async (url, init) => {
    if (init.method === 'GET') {
      return String(url).includes('/collections/')
        ? Response.json({ collection: store.collection })
        : Response.json({ collections: [] });
    }
    store.collection = JSON.parse(init.body).collection;
    store.writes += 1;
    return Response.json({ collection: { uid: 'uid-1' } });
  };
  const options = {
    workspaceId: 'ws',
    postmanApiKey: 'PMAK-test-secret',
    statePath,
    updateCheck: false,
    logger: { info: line, warn: line, error: line },
    fetchImpl,
  };
  try {
    await run({ store, options, lines, dir, readState: () => readFile(statePath, 'utf8') });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

export function requests(items, path = []) {
  return items.flatMap((x) =>
    Array.isArray(x.item) ? requests(x.item, [...path, x.name]) : [{ path: [...path, x.name].join('/'), item: x }],
  );
}

/** `GET /users/{id}` for every generated request, sorted. */
export function routesOf(store) {
  return requests(store.collection.item)
    .map(({ item }) => /- Key: `([^`]+)`/.exec(item.request.description)[1])
    .sort();
}

export function requestOf(store, key) {
  return requests(store.collection.item).find(({ item }) => item.request.description.includes(`- Key: \`${key}\``))?.item.request;
}
