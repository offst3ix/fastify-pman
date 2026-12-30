/**
 * One small app per framework. `routes` is what pman has to find. Every one of them is then
 * requested from the running framework, so a wrong path shows up as a 404.
 */
const handlers = `export const GET = () => Response.json([]);
export async function POST() { return Response.json({ ok: true }); }
`;
const both = (path) => [`GET ${path}`, `POST ${path}`];
const options = `{ collectionName: 'E2E', postmanApiBase: process.env.FAKE_POSTMAN, updateCheck: false }`;
const config = `export default ${options};\n`;

const express = {
  code: (load) => `${load}
const app = express();
const users = express.Router();
const posts = express.Router({ mergeParams: true });
posts.get('/:postId', (req, res) => res.json(req.params));
users.route('/').get((req, res) => res.json([])).post((req, res) => res.json({}));
users.use('/:id/posts', posts);
app.use('/api/users', users);
app.get('/health', (req, res) => res.json({}));
pman(app, ${options});
app.listen(process.env.PORT);
`,
  routes: ['GET /api/users/{id}/posts/{postId}', ...both('/api/users'), 'GET /health'],
};
const hono = {
  install: ['@hono/node-server'],
  files: {
    'app.mjs': `import { Hono } from 'hono';
import { serve } from '@hono/node-server';
import pman from '@st3ix/pman/hono';
const app = new Hono();
app.use('*', async (c, next) => next());
const users = new Hono();
users.get('/:id{[0-9]+}', (c) => c.json({}));
users.post('/', (c) => c.json({}));
app.route('/api/users', users);
app.get('/maybe/:id?', (c) => c.json({}));
pman(app, ${options});
serve({ fetch: app.fetch, port: Number(process.env.PORT) });
`,
  },
  routes: ['GET /api/users/{id}', 'POST /api/users', 'GET /maybe', 'GET /maybe/{id}'],
};
const nest = {
  files: {
    'tsconfig.json': JSON.stringify({
      compilerOptions: {
        module: 'nodenext', target: 'es2022', experimentalDecorators: true, emitDecoratorMetadata: true,
        outDir: 'out', rootDir: '.', strict: false, types: ['node'],
      },
      files: ['main.ts'],
    }),
    'main.ts': `import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { Body, Controller, Get, Module, Param, Post } from '@nestjs/common';
import { ApiProperty } from '@nestjs/swagger';
import pman from '@st3ix/pman/nestjs';
class CreateUser { @ApiProperty() name: string; }
@Controller('users')
class UsersController {
  @Get() list() { return []; }
  @Get(':id') one(@Param('id') id: string) { return { id }; }
  @Post() create(@Body() body: CreateUser) { return body; }
}
@Module({ controllers: [UsersController] })
class AppModule {}
async function bootstrap() {
  const app = await NestFactory.create(AppModule, { logger: false });
  app.setGlobalPrefix('api');
  pman(app, ${options});
  await app.listen(process.env.PORT);
}
bootstrap();
`,
  },
  compile: true,
  main: 'out/main.js',
  routes: [...both('/api/users'), 'GET /api/users/{id}'],
  body: { 'POST /api/users': 'name' },
};
const nestPackages = (v) => ['@nestjs/core', '@nestjs/common', '@nestjs/platform-express'].map((p) => p + v);
const next = {
  install: ['react', 'react-dom'],
  files: {
    'pman.config.mjs': config,
    'app/layout.js': `export default function Layout({ children }) { return <html><body>{children}</body></html>; }`,
    'app/page.js': `export default function Page() { return 'hi'; }`,
    'app/api/users/route.js': handlers,
    'app/api/users/[id]/route.js': `const read = () => Response.json({});\nexport { read as GET, read as DELETE };\n`,
    'app/(shop)/api/cart/route.js': `const h = { get: () => Response.json({}) };\nexport const { get: GET } = h;\n`,
    'app/api/docs/[[...slug]]/route.js': handlers,
    'app/api/files/[...path]/route.js': handlers,
    'app/api/%5Fopen/route.js': handlers,
    'app/api/_private/route.js': handlers,
    'pages/api/old/[id].js': `export default function handler(req, res) {
  if (req.method === 'POST') return res.json({});
  res.status(405).end();
}`,
  },
  routes: [
    ...both('/api/users'), 'GET /api/users/{id}', 'DELETE /api/users/{id}', 'GET /api/cart',
    ...both('/api/docs'), ...both('/api/docs/{slug}'), ...both('/api/files/{path}'), ...both('/api/_open'),
    'POST /api/old/{id}',
  ],
  missing: ['/api/_private'],
  start: ['next', 'dev', '-p'],
};
const nitroFiles = (imports) => {
  const file = `${imports}export default defineEventHandler(() => ({ ok: true }));\n`;
  return {
    'pman.config.mjs': config,
    'server/api/users/index.get.ts': file,
    'server/api/users/index.post.ts': file,
    'server/api/users/[id].get.ts': file,
    'server/api/(group)/grouped.get.ts': file,
    'server/api/files/[...path].ts': file,
    'server/routes/health.ts': file,
  };
};
const nitroRoutes = [
  ...both('/api/users'), 'GET /api/users/{id}', 'GET /api/grouped', 'GET /api/files/{path}', 'GET /health',
];
const sveltekit = {
  files: {
    'pman.config.mjs': config,
    'vite.config.js': `import { sveltekit } from '@sveltejs/kit/vite';\nexport default { plugins: [sveltekit()] };\n`,
    'src/app.html': '<html><head>%sveltekit.head%</head><body>%sveltekit.body%</body></html>',
    'src/routes/api/users/+server.js': handlers,
    'src/routes/(app)/api/users/[id]/+server.js': handlers,
    'src/routes/api/[[lang]]/hello/+server.js': handlers,
    'src/routes/api/files/[...path]/+server.js': handlers,
    'src/routes/api/x[x+2e]y/+server.js': handlers,
    'src/routes/api/range/[from]-[to]/+server.js': handlers,
    'src/routes/api/any/+server.js': `export const fallback = () => new Response('ok');\n`,
  },
  routes: [
    ...both('/api/users'), ...both('/api/users/{id}'), ...both('/api/hello'), ...both('/api/{lang}/hello'),
    ...both('/api/files/{path}'), ...both('/api/x.y'), ...both('/api/range/{from}-{to}'), 'GET /api/any',
  ],
  start: ['vite', 'dev', '--port'],
};
const astro = {
  files: {
    'pman.config.mjs': config,
    'astro.config.mjs': `export default { output: 'server' };\n`,
    'src/pages/api/users.ts': handlers,
    'src/pages/api/users/[id].ts': handlers,
    'src/pages/api/data.json.ts': handlers,
    'src/pages/api/list/index.json.ts': handlers,
    'src/pages/api/files/[...path].ts': handlers,
    'src/pages/api/all.ts': `export const ALL = () => new Response('ok');\n`,
    'src/pages/api/_private.ts': handlers,
  },
  routes: [
    ...both('/api/users'), ...both('/api/users/{id}'), ...both('/api/data.json'), ...both('/api/list/index.json'),
    ...both('/api/files/{path}'), 'GET /api/all',
  ],
  missing: ['/api/_private'],
  start: ['astro', 'dev', '--port'],
};
const resourceRoute = `export const loader = () => Response.json([]);
export async function action({ request }) {
  switch (request.method) {
    case 'PUT': return Response.json({ put: true });
    case 'DELETE': return Response.json({ deleted: true });
  }
  return new Response(null, { status: 405 });
}
`;
const root = (from) => `import { Outlet } from '${from}';
export default function Root() { return <html><body><Outlet /></body></html>; }
`;
const reactRouter = {
  install: ['@react-router/node', 'react', 'react-dom', 'isbot'],
  files: {
    'pman.config.mjs': config,
    'vite.config.js': `import { reactRouter } from '@react-router/dev/vite';\nexport default { plugins: [reactRouter()] };\n`,
    'app/root.jsx': root('react-router'),
    'app/routes.js': `import { index, layout, prefix, route } from '@react-router/dev/routes';
export default [
  index('home.jsx'),
  ...prefix('api', [route('users/:id?', 'users.js'), route('files/*', 'files.js')]),
  layout('layout.jsx', [route('about', 'about.jsx')]),
];
`,
    'app/home.jsx': `export default function Home() { return 'hi'; }`,
    'app/about.jsx': `export const loader = () => null;\nexport default function About() { return 'hi'; }`,
    'app/layout.jsx': root('react-router').replace('<html><body><Outlet /></body></html>', '<Outlet />'),
    'app/users.js': resourceRoute,
    'app/files.js': `export const loader = () => new Response('ok');\n`,
  },
  routes: [
    'GET /api/users', 'PUT /api/users', 'DELETE /api/users',
    'GET /api/users/{id}', 'PUT /api/users/{id}', 'DELETE /api/users/{id}', 'GET /api/files/{wildcard}',
  ],
  start: ['react-router', 'dev', '--port'],
};

const adonis = {
  files: {
    'app.mjs': `import 'reflect-metadata';
import { IgnitorFactory } from '@adonisjs/core/factories';
import { defineConfig } from '@adonisjs/core/http';
import pman from '@st3ix/pman/adonis';
process.env.HOST = 'localhost';
const ignitor = new IgnitorFactory()
  .withCoreConfig()
  .withCoreProviders()
  .merge({ config: { http: defineConfig({ cookie: {} }), logger: { default: 'app', loggers: { app: { enabled: false } } } } })
  .preload(async (app) => {
    const router = await app.container.make('router');
    router.group(() => {
      router.get('users', () => []);
      router.post('users', () => ({}));
      router.get('users/:id?', () => ({}));
      router.any('any', () => ({}));
    }).prefix('/api');
    pman(router, ${options});
  })
  .create(new URL('./', import.meta.url));
await ignitor.httpServer().start();
`,
  },
  routes: [...both('/api/users'), 'GET /api/users/{id}', 'GET /api/any'],
};

export const apps = {
  fastify: {
    install: ['fastify', '@fastify/swagger'],
    files: {
      'app.mjs': `import Fastify from 'fastify';
import swagger from '@fastify/swagger';
import pman from '@st3ix/pman';
import same from '@st3ix/pman/fastify';
if (pman !== same) throw new Error('two different plugins');
const app = Fastify();
await app.register(swagger, { openapi: { openapi: '3.0.0', info: { title: 'E2E', version: '1.0.0' } } });
app.get('/users', async () => []);
app.post('/users', { schema: { body: { type: 'object', properties: { name: { type: 'string' } } } } }, async () => ({}));
await app.register(pman, ${options});
await app.listen({ port: Number(process.env.PORT) });
`,
    },
    routes: both('/users'),
    body: { 'POST /users': 'name' },
  },
  express: {
    install: ['express@5'],
    files: { 'app.mjs': express.code(`import express from 'express';\nimport pman from '@st3ix/pman/express';`) },
    routes: express.routes,
  },
  express4: {
    install: ['express@4'],
    files: { 'app.mjs': express.code(`import express from 'express';\nimport { pman } from '@st3ix/pman/express';`) },
    routes: express.routes,
  },
  'express-commonjs': {
    install: ['express@5'],
    main: 'app.cjs',
    files: { 'app.cjs': express.code(`const express = require('express');\nconst { pman } = require('@st3ix/pman/express');`) },
    routes: express.routes,
  },
  hono: { ...hono, install: ['hono', ...hono.install] },
  hono4: { ...hono, install: ['hono@4', '@hono/node-server@1'] },
  nestjs: { ...nest, install: [...nestPackages(''), '@nestjs/swagger', 'reflect-metadata', 'rxjs', 'typescript@5', '@types/node'] },
  // A project without "type": "module" is what the Nest command line creates.
  nestjs11: {
    ...nest, commonjs: true,
    install: [...nestPackages('@11'), '@nestjs/swagger@11', 'reflect-metadata', 'rxjs', 'typescript@5', '@types/node'],
  },
  koa: {
    install: ['koa', '@koa/router'],
    files: {
      'app.mjs': `import Koa from 'koa';
import Router from '@koa/router';
import pman from '@st3ix/pman/koa';
const app = new Koa();
const users = new Router();
users.get('/', (ctx) => { ctx.body = []; }).post('/', (ctx) => { ctx.body = {}; });
users.get('/:id', (ctx) => { ctx.body = {}; });
const api = new Router({ prefix: '/api' });
api.use('/users', users.routes());
app.use(api.routes()).use(api.allowedMethods());
pman(app, ${options});
app.listen(process.env.PORT);
`,
    },
    routes: [...both('/api/users'), 'GET /api/users/{id}'],
  },
  elysia: {
    install: ['elysia', '@elysiajs/node'],
    files: {
      'app.mjs': `import { Elysia, t } from 'elysia';
import { node } from '@elysiajs/node';
import pman from '@st3ix/pman/elysia';
const app = new Elysia({ adapter: node(), prefix: '/api' })
  .get('/users/:id', () => ({}))
  .post('/users', () => ({}), { body: t.Object({ name: t.Optional(t.String()) }) });
pman(app, ${options});
app.listen(Number(process.env.PORT));
`,
    },
    routes: ['GET /api/users/{id}', 'POST /api/users'],
    body: { 'POST /api/users': 'name' },
  },
  hapi: {
    install: ['@hapi/hapi', 'joi'],
    files: {
      'app.mjs': `import Hapi from '@hapi/hapi';
import Joi from 'joi';
import pman from '@st3ix/pman/hapi';
const server = Hapi.server({ port: process.env.PORT });
server.route([
  { method: 'GET', path: '/users/{id?}', handler: () => [] },
  { method: 'POST', path: '/users', options: { validate: { payload: Joi.object({ name: Joi.string() }) } }, handler: () => ({}) },
  { method: 'GET', path: '/files/{path*}', handler: () => 'ok' },
]);
pman(server, ${options});
await server.start();
`,
    },
    routes: ['GET /users', 'GET /users/{id}', 'POST /users', 'GET /files', 'GET /files/{path}'],
    body: { 'POST /users': 'name' },
  },
  adonis: { ...adonis, install: ['@adonisjs/core', 'reflect-metadata'] },
  adonis6: { ...adonis, install: ['@adonisjs/core@6', 'reflect-metadata'] },
  next: { ...next, install: ['next', ...next.install] },
  next15: { ...next, install: ['next@15', ...next.install] },
  nuxt: {
    install: ['nuxt'],
    files: { ...nitroFiles(''), 'nuxt.config.ts': `export default { compatibilityDate: '2026-01-01', telemetry: false };\n`, 'app.vue': '<template>hi</template>' },
    routes: nitroRoutes,
    start: ['nuxt', 'dev', '--port'],
  },
  nitro: {
    install: ['nitropack'],
    files: { ...nitroFiles(''), 'nitro.config.ts': `export default { srcDir: 'server', compatibilityDate: '2026-01-01' };\n` },
    routes: nitroRoutes,
    start: ['nitro', 'dev', '--port'],
  },
  sveltekit: { ...sveltekit, install: ['@sveltejs/kit', 'svelte', 'vite', '@sveltejs/vite-plugin-svelte'] },
  sveltekit2: { ...sveltekit, install: ['@sveltejs/kit@2', 'svelte@5', 'vite@7', '@sveltejs/vite-plugin-svelte@6'] },
  'react-router': { ...reactRouter, install: ['react-router', '@react-router/dev', 'vite', ...reactRouter.install] },
  'react-router7': {
    ...reactRouter,
    install: ['react-router@7', '@react-router/dev@7', '@react-router/node@7', 'vite@7', 'react@19', 'react-dom@19', 'isbot'],
  },
  remix: {
    ...reactRouter,
    install: ['@remix-run/dev@2', '@remix-run/node@2', '@remix-run/react@2', 'react@18', 'react-dom@18', 'isbot@5', 'vite@6'],
    files: {
      'pman.config.mjs': config,
      'vite.config.js': `import { vitePlugin as remix } from '@remix-run/dev';\nexport default { plugins: [remix()] };\n`,
      'app/root.jsx': root('@remix-run/react'),
      'app/routes/_index.jsx': `export default function Home() { return 'hi'; }`,
      'app/routes/api.users.($id).js': resourceRoute,
      'app/routes/api.files.$.js': `export const loader = () => new Response('ok');\n`,
    },
    start: ['remix', 'vite:dev', '--port'],
  },
  astro: { ...astro, install: ['astro'] },
  astro5: { ...astro, install: ['astro@5'] },
};
