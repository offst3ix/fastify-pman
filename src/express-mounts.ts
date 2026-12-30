import { toOpenApiPaths } from './path-syntax.js';

/** One entry of a router's stack, with the fields that differ between Express versions. */
export type ExpressLayer = {
  name?: string;
  handle?: unknown;
  slash?: boolean;
  route?: { path?: unknown; methods?: Record<string, boolean> };
  /** Express 4 */
  regexp?: RegExp & { fast_slash?: boolean };
  keys?: Array<{ name: string | number }>;
  /** Express 5, from version 2.3 of the `router` package */
  rawPath?: unknown;
  /** Express 5 */
  matchers?: Array<(path: string) => unknown>;
};

/** Index of the bracket that closes the one at `start`. */
function closingBracket(source: string, start: number): number {
  let depth = 0;
  let inClass = false;
  for (let i = start; i < source.length; i += 1) {
    const ch = source[i];
    if (ch === '\\') i += 1;
    else if (inClass) inClass = ch !== ']';
    else if (ch === '[') inClass = true;
    else if (ch === '(') depth += 1;
    else if (ch === ')' && (depth -= 1) === 0) return i;
  }
  return -1;
}

function splitAlternatives(source: string): string[] {
  const out: string[] = [];
  let from = 0;
  for (let i = 0; i < source.length; i += 1) {
    if (source[i] === '\\') i += 1;
    else if (source[i] === '(') {
      const end = closingBracket(source, i);
      if (end < 0) return [];
      i = end;
    } else if (source[i] === '|') {
      out.push(source.slice(from, i));
      from = i + 1;
    }
  }
  return [...out, source.slice(from)];
}

/** Literal text and groups only. Anything else in the expression gives null. */
function readSource(source: string, names: () => string | undefined): string | null {
  let out = '';
  for (let i = 0; i < source.length; i += 1) {
    const ch = source[i];
    if (ch === '\\') {
      i += 1;
      out += source[i];
    } else if (ch === '(') {
      const end = closingBracket(source, i);
      if (end < 0 || '?*+{'.includes(source[end + 1] ?? ' ')) return null;
      if (source.startsWith('(?:', i)) {
        const inner = readSource(source.slice(i + 3, end), names);
        if (inner === null) return null;
        out += inner;
      } else if (source[i + 1] === '?') {
        return null;
      } else {
        const name = names();
        if (name === undefined) return null;
        out += `{${name}}`;
      }
      i = end;
    } else if ('.*+?[]{}|$^)'.includes(ch)) {
      return null;
    } else {
      out += ch;
    }
  }
  return out;
}

/** Reads the mount path back out of the expression Express made from it. */
export function pathsFromRegExp(regexp: RegExp, keys: Array<string | number>): string[] | null {
  let next = 0;
  const names = (): string | undefined => {
    const key = keys[next];
    next += 1;
    if (key === undefined) return undefined;
    return typeof key === 'number' ? `wildcard${key || ''}` : key;
  };
  const strip = (s: string): string =>
    s.replace(/^\^/, '').replace(/(?:\\\/\?|\(\?:\\\/\$\)\?)?\(\?=\\\/\|\$\)$/, '');

  const paths: string[] = [];
  for (const part of splitAlternatives(regexp.source)) {
    let body = strip(part);
    // Express 5 wraps the whole path in one group.
    if (body.startsWith('(?:') && closingBracket(body, 0) === body.length - 1) body = body.slice(3, -1);
    for (const alternative of splitAlternatives(body)) {
      const path = readSource(alternative, names);
      if (path === null) return null;
      paths.push(path);
    }
  }
  const matches = paths.every((p) => regexp.test((p || '/').replace(/\{[^}]+\}/g, '1')));
  return paths.length && matches ? paths : null;
}

/**
 * Express 5 with an older `router` package keeps the mount path only inside a closure. Matching
 * once while watching `RegExp.prototype.exec` shows the expression and its parameter names.
 */
function probeMatcher(matcher: (path: string) => unknown): string[] | null {
  const original = RegExp.prototype.exec;
  const seen: RegExp[] = [];
  let result: unknown;
  try {
    RegExp.prototype.exec = function exec(this: RegExp): RegExpExecArray {
      seen.push(this);
      const groups = (original.call(new RegExp(`${this.source}|`), '')?.length ?? 1) - 1;
      return ['/', ...Array.from({ length: groups }, (_, i) => String(i))] as unknown as RegExpExecArray;
    };
    result = matcher('/');
  } catch {
    return null;
  } finally {
    RegExp.prototype.exec = original;
  }
  if (seen.length !== 1) return null;
  const params = (result as { params?: Record<string, unknown> } | undefined)?.params ?? {};
  const names = Object.entries(params)
    .sort(([, x], [, y]) => Number(x) - Number(y))
    .map(([name]) => name);
  return pathsFromRegExp(seen[0], names);
}

/** Every path a nested router is mounted at, or null when it cannot be read. */
export function mountPaths(layer: ExpressLayer, optionalBraces: boolean): string[] | null {
  if (layer.rawPath !== undefined) {
    const raw = Array.isArray(layer.rawPath) ? layer.rawPath : [layer.rawPath];
    const paths = raw.map((p) => (typeof p === 'string' ? toOpenApiPaths(p, optionalBraces ? 'optional' : 'pattern') : null));
    return paths.includes(null) ? null : (paths as string[][]).flat();
  }
  if (layer.slash || layer.regexp?.fast_slash) return [''];
  if (layer.regexp) return pathsFromRegExp(layer.regexp, (layer.keys ?? []).map((k) => k.name));
  const probed = (layer.matchers ?? []).map(probeMatcher);
  return !probed.length || probed.includes(null) ? null : (probed as string[][]).flat();
}
