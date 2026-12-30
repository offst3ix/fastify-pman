import type { PmanOptions } from './options.js';
import type { PmanLogger } from './pman-logger.js';

type Json = Record<string, unknown>;

export type DetectedRoute = {
  /** Upper-case HTTP method. `ANY` when one handler answers every method. */
  method: string;
  /** OpenAPI style, e.g. `/users/{id}` */
  path: string;
  /** What the framework knows about the route, as an OpenAPI operation. */
  operation?: Json;
  /** Methods named in the source of an `ANY` handler. */
  methods?: string[];
};

/** What every framework adapter returns. The core turns it into the Postman collection. */
export type AdapterResult = {
  /** A complete OpenAPI document, if the framework has one. */
  openApi?: Json;
  routes: DetectedRoute[];
  /** Shared schemas the operations refer to with `#/components/schemas/<name>`. */
  schemas?: Json;
  /** Anything that could not be read. Each line is logged. */
  notes: string[];
};

export type Adapter = {
  /** Shown in the default collection name, e.g. `Express (pman)` */
  label: string;
  /** Address of the framework's dev server, used when no base URL is set. */
  defaultBaseUrl: string;
  read: (options: PmanOptions, log: PmanLogger) => Promise<AdapterResult> | AdapterResult;
};
