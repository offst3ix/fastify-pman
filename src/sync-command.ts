import { existsSync, watch } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { PmanConfig } from './config.js';
import { detectProject } from './files/detect.js';
import { listOpenApiOperations } from './openapi-routes.js';
import { createConsoleLogger } from './pman-logger.js';
import { logFailure, readRoutes, syncBuilt } from './run.js';

const CONFIG_FILES = ['ts', 'mts', 'mjs', 'js', 'cjs', 'json'].map((ext) => `pman.config.${ext}`);

/** Lets a burst of file events, such as a branch change, settle into one sync. */
const WATCH_DELAY_MS = 300;

export type SyncCommandOptions = { root: string; watch: boolean; dryRun: boolean };

/** Reads the same files the frameworks read. Variables that are already set win. */
function loadEnv(root: string): void {
  for (const name of ['.env.local', '.env']) {
    const file = join(root, name);
    if (existsSync(file)) process.loadEnvFile(file);
  }
}

let configVersion = 0;

async function loadConfig(root: string): Promise<PmanConfig> {
  const name = CONFIG_FILES.find((f) => existsSync(join(root, f)));
  if (!name) return {};
  const file = join(root, name);
  if (name.endsWith('.json')) return JSON.parse(await readFile(file, 'utf8')) as PmanConfig;
  try {
    // The query makes Node.js read the file again after a change.
    configVersion += 1;
    const module = (await import(`${pathToFileURL(file).href}?v=${configVersion}`)) as { default?: PmanConfig };
    const config = module.default;
    if (!config || typeof config !== 'object') throw new Error(`${name} needs a default export`);
    return config;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ERR_UNKNOWN_FILE_EXTENSION') {
      throw new Error(`${name} needs Node.js 22.18 or newer. Rename it to pman.config.mjs`);
    }
    throw err;
  }
}

/** Everything that decides what ends up in Postman. */
function fingerprint(built: { openApi: unknown; examples: Map<string, unknown> }, config: PmanConfig): string {
  return JSON.stringify([built.openApi, [...built.examples], { ...config, logger: undefined }]);
}

/** Runs `pman sync`. Returns the exit code, or never when watching. */
export async function runSyncCommand({ root, watch: keepWatching, dryRun }: SyncCommandOptions): Promise<number> {
  const log = createConsoleLogger();
  let last = '';
  let folders: string[] = [];

  const syncOnce = async (): Promise<boolean> => {
    let config: PmanConfig = {};
    try {
      loadEnv(root);
      config = await loadConfig(root);
      const options = { ...config, dryRun: dryRun || config.dryRun };
      const { adapter, watch: found } = await detectProject(root, config);
      folders = found;
      const built = await readRoutes(adapter, options, log);
      const current = fingerprint(built, config);
      if (current === last) return true;
      log.info(`pman: ${adapter.label} project`);
      if (options.dryRun) {
        for (const op of listOpenApiOperations(built.openApi)) log.info(`  ${op.method.padEnd(7)} ${op.path}`);
      }
      await syncBuilt(built, adapter, options, log);
      last = current;
      return true;
    } catch (err) {
      const hint = keepWatching ? 'It runs again after the next change.' : 'Fix the problem and run it again.';
      logFailure(err, config.postmanApiKey, log, hint);
      return false;
    }
  };

  const ok = await syncOnce();
  if (!keepWatching) return ok ? 0 : 1;

  let timer: NodeJS.Timeout | undefined;
  let running = false;
  let again = false;
  const trigger = (): void => {
    clearTimeout(timer);
    timer = setTimeout(async () => {
      if (running) {
        again = true;
        return;
      }
      running = true;
      await syncOnce();
      running = false;
      if (again) {
        again = false;
        trigger();
      }
    }, WATCH_DELAY_MS);
  };
  const onError = (): void => log.warn('pman: a watched folder is gone. Start pman sync again');
  for (const folder of folders) watch(folder, { recursive: true }, trigger).on('error', onError);
  watch(root, (_, name) => {
    if (name && CONFIG_FILES.includes(name.toString())) trigger();
  }).on('error', onError);
  log.info('pman: watching for changes, stop with Ctrl+C');
  return new Promise(() => {});
}
