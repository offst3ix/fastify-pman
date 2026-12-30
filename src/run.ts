import type { Adapter } from './adapter.js';
import { buildOpenApi, loadOpenApi, routesWithoutBody } from './build-openapi.js';
import type { BuiltOpenApi } from './build-openapi.js';
import { pickOpenApiServerUrl } from './collection-variables.js';
import { resolvePmanOptions } from './options.js';
import type { PmanOptions } from './options.js';
import { createConsoleLogger, redactError } from './pman-logger.js';
import type { PmanLogger } from './pman-logger.js';
import { runPostmanSync } from './sync.js';
import { scheduleUpdateCheck } from './update-check.js';

/** `openapi` replaces the document the framework would build itself. */
export async function readRoutes(adapter: Adapter, options: PmanOptions, log: PmanLogger): Promise<BuiltOpenApi> {
  const result = await adapter.read(options, log);
  if (options.openapi) result.openApi = await loadOpenApi(options.openapi, options.fetchImpl ?? globalThis.fetch);
  return buildOpenApi(result, options.routes, options.collectionName ?? adapter.label);
}

function logFindings(built: BuiltOpenApi, log: PmanLogger): void {
  for (const note of built.notes) log.warn(`pman: ${note}`);
  const noBody = routesWithoutBody(built.openApi);
  if (noBody.length) {
    log.info(`pman: no body known for ${noBody.join(', ')}. Add one with the routes option if it needs one`);
  }
}

function baseUrlFor(built: BuiltOpenApi, adapter: Adapter): string {
  const server = pickOpenApiServerUrl(built.openApi);
  const port = process.env.PORT?.trim();
  const local = port && /^\d+$/.test(port) ? `http://localhost:${port}` : adapter.defaultBaseUrl;
  if (!server || server === '/') return local;
  return server.startsWith('/') ? `${local}${server}` : server;
}

/** Sends routes that were already read to Postman. Throws when that fails. */
export async function syncBuilt(built: BuiltOpenApi, adapter: Adapter, options: PmanOptions, log: PmanLogger): Promise<void> {
  const resolved = resolvePmanOptions(options, adapter.label);
  resolved.postmanBaseUrl ??= baseUrlFor(built, adapter);
  scheduleUpdateCheck({ log, fetchImpl: resolved.fetchImpl, enabled: resolved.updateCheck });
  logFindings(built, log);
  await runPostmanSync(built, { resolved, log });
}

export function logFailure(err: unknown, apiKey: string | undefined, log: PmanLogger, hint: string): void {
  const clean = redactError(err, apiKey?.trim() || process.env.POSTMAN_API_KEY?.trim());
  log.error({ err: clean, message: clean.message }, `pman: sync failed (non-fatal). ${hint}`);
}

/**
 * Syncs an app that is running. Never throws and never rejects, so a problem with Postman cannot
 * stop the app. Awaiting the result is optional.
 */
export async function syncApp(adapter: Adapter, options: PmanOptions = {}): Promise<void> {
  let log: PmanLogger = createConsoleLogger();
  try {
    if (options.logger) log = options.logger;
    // Lets the current file finish, so routes added right after the call are included.
    await new Promise((resolve) => setImmediate(resolve));
    await syncBuilt(await readRoutes(adapter, options, log), adapter, options, log);
  } catch (err) {
    try {
      logFailure(err, options?.postmanApiKey, log, 'Fix configuration and retry on next start.');
    } catch {
      // A broken logger is no reason to stop the app either.
    }
  }
}
