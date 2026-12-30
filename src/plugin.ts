import fp from 'fastify-plugin';
import type { FastifyPluginAsync } from 'fastify';
import { buildOpenApi, loadOpenApi } from './build-openapi.js';
import { getOpenApiObject } from './openapi.js';
import type { PmanOptions } from './options.js';
import { resolvePmanOptions } from './options.js';
import { logFailure } from './run.js';
import { runPostmanSync } from './sync.js';
import type { SyncSource } from './sync.js';
import { scheduleUpdateCheck } from './update-check.js';

const pluginImpl: FastifyPluginAsync<PmanOptions> = async (fastify, opts) => {
  const log = opts.logger ?? fastify.log;

  const source = async (): Promise<SyncSource> => {
    const openApi = opts.openapi
      ? await loadOpenApi(opts.openapi, opts.fetchImpl ?? globalThis.fetch)
      : getOpenApiObject(fastify);
    if (!opts.routes) return { openApi };
    const built = buildOpenApi({ openApi, routes: [], notes: [] }, opts.routes, 'API');
    for (const note of built.notes) log.warn(`pman: ${note}`);
    return built;
  };

  const sync = async (): Promise<void> => {
    try {
      const resolved = resolvePmanOptions(opts);
      scheduleUpdateCheck({ log, fetchImpl: resolved.fetchImpl, enabled: resolved.updateCheck });
      await runPostmanSync(await source(), { resolved, log });
    } catch (err) {
      logFailure(err, opts.postmanApiKey, log, 'Fix configuration and retry on next start.');
    }
  };

  fastify.addHook('onReady', async () => {
    // Fastify refuses to start when a hook takes longer than `pluginTimeout`, so stop waiting before that.
    const limit = fastify.initialConfig.pluginTimeout ?? 10_000;
    if (!limit) return sync();
    let timer: NodeJS.Timeout | undefined;
    const slow = new Promise<'slow'>((resolve) => {
      timer = setTimeout(() => resolve('slow'), limit * 0.8);
    });
    const winner = await Promise.race([sync(), slow]);
    clearTimeout(timer);
    if (winner === 'slow') log.warn('pman: Postman is slow, the sync continues in the background');
  });
};

export default fp(pluginImpl, {
  fastify: '5.x',
  name: '@st3ix/pman',
});

export type { FastifyPmanOptions } from './options.js';
