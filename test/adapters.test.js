import 'reflect-metadata';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import express5 from 'express';
import express4 from 'express4';
import OldRouter from 'router-2.2';
import Koa from 'koa';
import Hapi from '@hapi/hapi';
import Joi from 'joi';
import expressPman from '../dist/express.js';
import koaPman from '../dist/koa.js';
import hapiPman from '../dist/hapi.js';
import { needsNode, requestOf, routesOf, withPostman } from './helpers/postman.js';

const ok = () => {};

function fillExpress(app, Router) {
  const users = Router();
  const posts = Router({ mergeParams: true });
  posts.get('/:postId', ok);
  posts.route('/').get(ok).post(ok);
  users.use('/:id/posts', posts);
  const shared = Router();
  shared.get('/shared', ok);
  app.use(ok);
  app.use('/api/v1.0/users', users);
  app.use(['/a', '/b'], shared);
  app.use(shared);
  app.get(/regex/, ok);
  app.get('/range/:from-:to', ok);
}
const EXPRESS_ROUTES = [
  'GET /a/shared',
  'GET /api/v1.0/users/{id}/posts',
  'GET /api/v1.0/users/{id}/posts/{postId}',
  'GET /b/shared',
  'GET /range/{from}-{to}',
  'GET /shared',
  'POST /api/v1.0/users/{id}/posts',
];

for (const [name, create] of [
  ['Express 5', () => ({ app: express5(), Router: express5.Router })],
  ['Express 4', () => ({ app: express4(), Router: express4.Router })],
  ['Express 5 with router 2.2, which hides mount paths', () => ({ app: OldRouter(), Router: OldRouter })],
]) {
  test(`${name}: nested routers, arrays and patterns`, async () => {
    await withPostman(async ({ store, options, lines }) => {
      const { app, Router } = create();
      fillExpress(app, Router);
      const exec = RegExp.prototype.exec;
      await expressPman(app, options);
      assert.equal(RegExp.prototype.exec, exec);
      assert.deepEqual(routesOf(store), EXPRESS_ROUTES);
      assert.ok(lines.some((l) => l.includes('/regex/') && l.includes('left out')));
      // Parameters inside a segment are collection variables in Postman.
      const names = store.collection.variable.map((v) => v.key);
      assert.ok(names.includes('from') && names.includes('to'));
    });
  });
}

test('Express: optional parts, wildcards and app.all', async () => {
  await withPostman(async ({ store, options, lines }) => {
    const five = express5();
    five.get('/users{/:id}', ok);
    five.get('/files/*path', ok);
    five.all('/any', ok);
    five.all('/known', ok);
    await expressPman(five, { ...options, routes: { 'PUT /known': { name: 'Known' } } });
    assert.deepEqual(routesOf(store), ['GET /any', 'GET /files/{path}', 'GET /users', 'GET /users/{id}', 'PUT /known']);
    assert.ok(lines.some((l) => l.includes('added as GET') && l.includes('/any') && !l.includes('/known')));
  });
  await withPostman(async ({ store, options }) => {
    const four = express4();
    four.get('/users/:id?', ok);
    four.get('/numbers/:n(\\d+)', ok);
    four.get('/files/*', ok);
    await expressPman(four, options);
    assert.deepEqual(routesOf(store), ['GET /files/{wildcard}', 'GET /numbers/{n}', 'GET /users', 'GET /users/{id}']);
  });
});

test('Express: a mounted app is reported, routes added after the call are found', async () => {
  await withPostman(async ({ store, options, lines }) => {
    const app = express5();
    app.use('/admin', express5());
    const done = expressPman(app, options);
    app.get('/late', ok);
    await done;
    assert.deepEqual(routesOf(store), ['GET /late']);
    assert.ok(lines.some((l) => l.includes('mounted at /admin')));
  });
});

test('Koa: nested routers with prefix', needsNode(22), async () => {
  const { default: Router } = await import('@koa/router');
  await withPostman(async ({ store, options }) => {
    const app = new Koa();
    const users = new Router();
    users.get('/', ok).post('/', ok).get('/:id', ok).all('/any', ok);
    const api = new Router({ prefix: '/api' });
    api.use(ok);
    api.use('/users', users.routes());
    api.get('/pages{/:page}', ok);
    app.use(ok);
    app.use(api.routes()).use(api.allowedMethods());
    await koaPman(app, options);
    assert.deepEqual(routesOf(store), [
      'GET /api/pages', 'GET /api/pages/{page}', 'GET /api/users', 'GET /api/users/any', 'GET /api/users/{id}', 'POST /api/users',
    ]);
  });
});

test('Hono: sub apps, middleware, patterns and composed handlers', needsNode(22), async () => {
  const { Hono } = await import('hono');
  const { default: pman } = await import('../dist/hono.js');
  await withPostman(async ({ store, options }) => {
    const app = new Hono();
    app.use('*', async (c, next) => next());
    const users = new Hono();
    users.onError((e, c) => c.text('error'));
    users.use('/secret/*', async (c, next) => next());
    users.get('/:id{[0-9]+}', async (c, next) => next(), (c) => c.text(''));
    users.all('/any', (c) => c.text(''));
    app.route('/users', users);
    app.get('/maybe/:id?', (c) => c.text(''));
    app.get('/files/*', (c) => c.text(''));
    await pman(app, options);
    assert.deepEqual(routesOf(store), ['GET /files/{wildcard}', 'GET /maybe', 'GET /maybe/{id}', 'GET /users/any', 'GET /users/{id}']);
  });
});

test('Hono: @hono/zod-openapi brings schemas, plain routes are added', needsNode(22), async () => {
  const { OpenAPIHono, createRoute, z } = await import('@hono/zod-openapi');
  const { default: pman } = await import('../dist/hono.js');
  await withPostman(async ({ store, options }) => {
    const app = new OpenAPIHono();
    const route = createRoute({
      method: 'post',
      path: '/users/{id}',
      summary: 'Change a user',
      request: {
        params: z.object({ id: z.string() }),
        body: { content: { 'application/json': { schema: z.object({ nickname: z.string() }) } } },
      },
      responses: { 200: { description: 'ok' } },
    });
    app.openapi(route, (c) => c.json({}));
    app.get('/plain', (c) => c.text(''));
    await pman(app, options);
    assert.deepEqual(routesOf(store), ['GET /plain', 'POST /users/{id}']);
    const request = requestOf(store, 'POST /users/{id}');
    assert.match(request.body.raw, /nickname/);
    assert.match(request.description, /^Change a user/);
  });
});

test('Elysia: schemas, models and details', async () => {
  const { Elysia, t } = await import('elysia');
  const { default: pman } = await import('../dist/elysia.js');
  await withPostman(async ({ store, options }) => {
    const app = new Elysia({ prefix: '/api' })
      .model('user', t.Object({ nickname: t.String() }))
      .post('/users', () => '', { body: 'user', detail: { summary: 'Create a user', tags: ['People'] } })
      .get('/users/:id?', () => '', { params: t.Object({ id: t.Optional(t.String()) }), query: t.Object({ page: t.Number() }) })
      .get('/hidden', () => '', { detail: { hide: true } })
      .group('/admin', (g) => g.get('/files/*', () => ''));
    await pman(app, options);
    assert.deepEqual(routesOf(store), ['GET /api/admin/files/{wildcard}', 'GET /api/users', 'GET /api/users/{id}', 'POST /api/users']);
    assert.match(requestOf(store, 'POST /api/users').body.raw, /nickname/);
    assert.match(requestOf(store, 'POST /api/users').description, /^Create a user/);
    assert.deepEqual(requestOf(store, 'GET /api/users/{id}').url.query.map((q) => q.key), ['page']);
    assert.equal(requestOf(store, 'GET /api/users').url.variable.length, 0);
  });
});

test('hapi: Joi schemas, notes and optional parameters', async () => {
  await withPostman(async ({ store, options }) => {
    const server = Hapi.server();
    server.route([
      { method: 'GET', path: '/users/{id?}', options: { validate: { query: Joi.object({ page: Joi.number().integer() }) } }, handler: ok },
      {
        method: 'POST',
        path: '/users',
        options: {
          description: 'Create a user',
          tags: ['api'],
          validate: { payload: Joi.object({ nickname: Joi.string().required(), roles: Joi.array().items(Joi.string().valid('admin')) }) },
        },
        handler: ok,
      },
      { method: 'GET', path: '/files/{path*2}', handler: ok },
      { method: '*', path: '/any', handler: ok },
    ]);
    await hapiPman(server, options);
    assert.deepEqual(routesOf(store), ['GET /any', 'GET /files/{path}', 'GET /users', 'GET /users/{id}', 'POST /users']);
    const request = requestOf(store, 'POST /users');
    assert.deepEqual(Object.keys(JSON.parse(request.body.raw)), ['nickname', 'roles']);
    assert.match(request.description, /^Create a user/);
    assert.deepEqual(requestOf(store, 'GET /users').url.query.map((q) => q.key), ['page']);
  });
});

test('NestJS: controllers, DTOs and the global prefix', async () => {
  const { NestFactory } = await import('@nestjs/core');
  const { Body, Controller, Get, Module, Param, Post } = await import('@nestjs/common');
  const { ApiOperation, ApiProperty } = await import('@nestjs/swagger');
  const { default: pman } = await import('../dist/nestjs.js');

  // What the TypeScript compiler generates for decorators.
  class CreateUser {}
  ApiProperty({ type: String })(CreateUser.prototype, 'nickname');
  class Users {
    list() {}
    one() {}
    create() {}
  }
  const decorate = (name, types, params, decorators) => {
    Reflect.defineMetadata('design:paramtypes', types, Users.prototype, name);
    params.forEach((p, i) => p(Users.prototype, name, i));
    for (const d of decorators) d(Users.prototype, name, Object.getOwnPropertyDescriptor(Users.prototype, name));
  };
  decorate('list', [], [], [Get()]);
  decorate('one', [String], [Param('id')], [Get(':id')]);
  decorate('create', [CreateUser], [Body()], [Post(), ApiOperation({ description: 'Create a user' })]);
  Controller('users')(Users);
  class AppModule {}
  Module({ controllers: [Users] })(AppModule);

  await withPostman(async ({ store, options }) => {
    const app = await NestFactory.create(AppModule, { logger: false });
    app.setGlobalPrefix('api');
    await pman(app, options);
    await app.close();
    assert.deepEqual(routesOf(store), ['GET /api/users', 'GET /api/users/{id}', 'POST /api/users']);
    assert.match(requestOf(store, 'POST /api/users').body.raw, /nickname/);
    assert.match(requestOf(store, 'POST /api/users').description, /^Create a user/);
  });
});

test('AdonisJS: waits until the routes are committed', needsNode(24), async () => {
  const { IgnitorFactory } = await import('@adonisjs/core/factories');
  const { default: pman } = await import('../dist/adonis.js');
  await withPostman(async ({ store, options, dir }) => {
    let synced;
    const ignitor = new IgnitorFactory()
      .withCoreConfig()
      .withCoreProviders()
      .merge({ config: { logger: { default: 'app', loggers: { app: { enabled: false } } } } })
      .preload(async (app) => {
        const router = await app.container.make('router');
        router.group(() => {
          router.get('users/:id?', ok);
          router.post('users', ok);
          router.any('any', ok);
        }).prefix('/api');
        synced = pman(router, options);
      })
      .create(new URL(`file:///${dir.replaceAll('\\', '/')}/`));
    const app = ignitor.createApp('web');
    await app.init();
    await app.boot();
    await app.start(async () => {
      const server = await app.container.make('server');
      await server.boot();
    });
    await synced;
    await app.terminate();
    assert.deepEqual(routesOf(store), ['GET /api/any', 'GET /api/users', 'GET /api/users/{id}', 'POST /api/users']);
  });
});
