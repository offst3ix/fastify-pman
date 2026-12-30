import { createRequire } from 'node:module';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { Adapter, AdapterResult } from './adapter.js';
import type { PmanOptions } from './options.js';
import { syncApp } from './run.js';

type NestSwagger = {
  DocumentBuilder: new () => { setTitle: (title: string) => { build: () => unknown } };
  SwaggerModule: { createDocument: (app: unknown, config: unknown) => unknown };
};

/** Prefers the project's own copy, which is the one its decorators wrote to. */
async function loadNestSwagger(): Promise<NestSwagger> {
  const name = '@nestjs/swagger';
  try {
    const fromProject = createRequire(join(process.cwd(), 'package.json')).resolve(name);
    return (await import(pathToFileURL(fromProject).href)) as NestSwagger;
  } catch {
    try {
      return (await import(name)) as NestSwagger;
    } catch {
      throw new Error('NestJS needs @nestjs/swagger. Install it with: npm install @nestjs/swagger');
    }
  }
}

export async function readNest(app: unknown, options: PmanOptions = {}): Promise<AdapterResult> {
  if (options.openapi) return { routes: [], notes: [] };
  const { DocumentBuilder, SwaggerModule } = await loadNestSwagger();
  const config = new DocumentBuilder().setTitle(options.collectionName ?? 'NestJS').build();
  return { openApi: SwaggerModule.createDocument(app, config) as Record<string, unknown>, routes: [], notes: [] };
}

const adapter = (app: unknown): Adapter => ({
  label: 'NestJS',
  defaultBaseUrl: 'http://localhost:3000',
  read: (options) => readNest(app, options),
});

/** Call it after `NestFactory.create`. Never throws, so awaiting it is optional. */
export function pman(app: unknown, options?: PmanOptions): Promise<void> {
  return syncApp(adapter(app), options);
}

export default pman;
export type { PmanOptions, RouteDocs, RoutesOption } from './options.js';
