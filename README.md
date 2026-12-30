# @st3ix/pman

Keeps a Postman collection in step with the routes in your code. For JavaScript and TypeScript servers.

pman reads the routes of your app, turns them into a Postman collection and updates it in your workspace. Your test scripts, saved examples, tokens and own requests stay.

**Documentation:** [docs.st3ix.net/docs/plugins/fastify-pman](https://docs.st3ix.net/docs/plugins/fastify-pman)

## Frameworks

| Framework | How to use it | What it reads |
|-----------|---------------|---------------|
| Next.js | `npx pman sync` | App Router and Pages Router |
| Nuxt, Nitro | `npx pman sync` | `server/api` and `server/routes` |
| SvelteKit | `npx pman sync` | `+server` files |
| React Router, Remix | `npx pman sync` | Resource routes |
| Astro | `npx pman sync` | Endpoints in `src/pages` |
| Express 4 and 5 | `@st3ix/pman/express` | Routes, also in nested routers |
| Hono | `@st3ix/pman/hono` | Routes, schemas from `@hono/zod-openapi` |
| NestJS | `@st3ix/pman/nestjs` | Controllers and DTOs through `@nestjs/swagger` |
| Fastify 5 | `@st3ix/pman` | Routes and schemas through `@fastify/swagger` |
| Koa | `@st3ix/pman/koa` | Routes of `@koa/router` |
| Elysia | `@st3ix/pman/elysia` | Routes and schemas |
| hapi | `@st3ix/pman/hapi` | Routes and Joi schemas |
| AdonisJS | `@st3ix/pman/adonis` | Routes |

The frameworks are optional peer dependencies. You only need the one you use.

## Install

```bash
npm install @st3ix/pman
```

Node.js 20 or newer. CommonJS projects need 20.19, 22.12 or newer.

Put your Postman key and the id of your workspace in `.env`, and keep that file out of Git:

```bash
POSTMAN_API_KEY=PMAK-your-key
POSTMAN_WORKSPACE_ID=00000000-0000-4000-8000-000000000000
```

## Apps that register routes in code

Call `pman` after your routes. It looks the same for Express, Hono, NestJS, Koa, Elysia and hapi:

```js
import express from 'express';
import pman from '@st3ix/pman/express';

const app = express();
app.get('/users', (req, res) => res.json([]));

pman(app, { collectionName: 'My API' });

app.listen(3000);
```

`pman` never throws. If a sync fails, your app keeps running and the error is in the log. These apps do not read `.env` on their own: start them with `node --env-file=.env app.js`.

In AdonisJS, call `pman(router)` at the end of `start/routes.ts`.

### Fastify

```js
import swagger from '@fastify/swagger';
import pman from '@st3ix/pman';

await app.register(swagger, { openapi: { openapi: '3.0.0', info: { title: 'My API', version: '1.0.0' } } });
// your routes
await app.register(pman, { collectionName: 'My API' });
```

`@st3ix/pman/fastify` is the same plugin. Set `x-pman-name` (or `x-name`) in a route schema for a short request title. `summary` becomes the description.

## Apps with routes as files

```bash
npx pman sync            # once
npx pman sync --watch    # again after each change
npx pman sync --dry-run  # only list the routes
```

The command finds the framework on its own and reads `.env.local` and `.env`. Options go in `pman.config.mjs`:

```js
import { defineConfig } from '@st3ix/pman/config';

export default defineConfig({
  collectionName: 'My API',
});
```

`pman.config.ts` works too, from Node.js 22.18 on.

## Names, bodies and parameters

pman does not guess schemas. What your framework does not know, you can add with `routes`, in every framework:

```js
pman(app, {
  routes: {
    'POST /users': {
      name: 'Create user',
      description: 'Needs the admin role.',
      tags: ['Users'],
      body: { name: 'Ada' },
    },
    'GET /users/:id': { params: { id: '42' }, query: { full: true } },
    'GET /internal': false, // leave it out
  },
});
```

The values are examples and end up in the request. `bodySchema` takes a JSON Schema, or a Zod schema from Zod 4.2 on.

If you already have an OpenAPI 3 document, pass it as `openapi`: the object, a function that returns it, a URL or a path to a JSON file.

## Options

| Option | Default | Purpose |
|--------|---------|---------|
| `postmanApiKey` | `POSTMAN_API_KEY` | Your Postman API key |
| `workspaceId`, `workspaceLink` | `POSTMAN_WORKSPACE_ID` | The workspace, as id or link |
| `collectionName` | `<Framework> (pman)` | Title of the collection |
| `postmanBaseUrl` | `POSTMAN_BASE_URL`, the first OpenAPI server, or localhost | Value of `{{baseUrl}}` |
| `routes` | | Details for single routes |
| `openapi` | | Your own OpenAPI 3 document |
| `auth`, `autoAuth` | from the OpenAPI security schemes | Auth header with a Postman variable |
| `folderStrategy`, `pathFolderNesting`, `folderPathStripPrefix` | `path`, `nested` | Folder layout |
| `statePath` | `.postman-sync.json` | Where the state file is stored |
| `reuseExistingCollectionByName` | `true` | Without a state file, continue with a collection of the same name |
| `dryRun` | `false` | Change nothing in Postman |
| `updateCheck` | `true` | Log a hint when a newer version is on npm |
| `logger` | console | Any logger with `info`, `warn` and `error` |
| `framework`, `routesDir` | found automatically | Only in `pman.config` |

### Folder layout in Postman

| `folderStrategy` | Behaviour |
|------------------|------------|
| `path` (default) | Folders follow the route URL (after optional `folderPathStripPrefix`). |
| `tags` | One folder per first OpenAPI tag (or `Untagged`). |
| `hybrid` | Tag when present; otherwise same as `path` for that operation. Use it with `pathFolderNesting: 'flat'`: with `nested`, the path wins over the tag for routes with more than one segment. |

**Path nesting** applies when `folderStrategy` is `path` or `hybrid` and **`pathFolderNesting`** is set:

| `pathFolderNesting` | Behaviour |
|---------------------|------------|
| `nested` (default) | Each path **prefix** segment (except the last) becomes a folder, title-cased. Example: `POST /auth/user/admin/create` → folders **Auth → User → Admin**, request under **Admin**. |
| `flat` | Only the first segment (or the tag/hybrid resolution) is used as a **single** folder name—closer to older single-folder behaviour. |

Use `folderPathStripPrefix` to ignore a common API base (e.g. `/v1`) before computing segments.

## What a sync keeps

- Test and pre-request scripts, descriptions and saved examples of a request.
- **Your own requests and folders** are kept, also inside generated folders. So are copies of a generated request, as long as they have a different title and the route exists. The state file stores **`managedRoutes`** to tell requests of deleted routes apart from yours.
- The **auth header** is added to generated requests at every folder depth, never to requests you made. The auth variable (e.g. `token`) is created empty once and keeps the value you enter.
- If no route is found at all, the collection is not touched.

The state file `.postman-sync.json` remembers the collection and the managed routes. It never contains your API key. Add it to `.gitignore`.

## Commands

```bash
pman sync [--watch] [--dry-run]
pman clear [--state <path>]
pman support
pman help
```

## Development

See [`CONTRIBUTING.md`](CONTRIBUTING.md). To try it against a real workspace, copy [`.env.example`](.env.example) to `.env`, fill it in and run `npm run dev:example`.

## License

MIT
