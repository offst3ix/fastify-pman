/**
 * Turns the path syntax of a router into OpenAPI paths.
 *
 * `braces` says what `{...}` means: an optional group (path-to-regexp 8, used by Express 5 and
 * Koa) or the pattern of the parameter in front of it (Hono).
 *
 * Returns one path per combination of optional parts, or null when the path contains a pattern
 * that has no OpenAPI counterpart.
 */
export function toOpenApiPaths(path: string, braces: 'optional' | 'pattern'): string[] | null {
  let wildcards = 0;
  let pos = 0;

  const closing = (open: string, close: string): number => {
    let depth = 0;
    for (let i = pos; i < path.length; i += 1) {
      if (path[i] === '\\') i += 1;
      else if (path[i] === open) depth += 1;
      else if (path[i] === close && (depth -= 1) === 0) return i;
    }
    return -1;
  };

  const readName = (): string => {
    const m = /^(?:"([^"]+)"|([\p{ID_Start}$_][\p{ID_Continue}$]*|\d+))/u.exec(path.slice(pos));
    if (!m) return '';
    pos += m[0].length;
    return m[1] ?? m[2] ?? '';
  };

  const parse = (insideGroup: boolean): string[] | null => {
    let out = [''];
    const append = (text: string): void => {
      out = out.map((p) => p + text);
    };
    while (pos < path.length) {
      const ch = path[pos];
      if (ch === '\\') {
        append(path[pos + 1] ?? '');
        pos += 2;
      } else if (ch === ':') {
        pos += 1;
        const name = readName();
        if (!name) return null;
        const open = path[pos];
        if (open === '(' || (open === '{' && braces === 'pattern')) {
          const end = closing(open, open === '(' ? ')' : '}');
          if (end < 0) return null;
          pos = end + 1;
        }
        const modifier = path[pos];
        const without = out;
        append(`{${name}}`);
        if (modifier === '?' || modifier === '*') {
          pos += 1;
          out = [...without.map((p) => p.replace(/\/$/, '')), ...out];
        } else if (modifier === '+') {
          pos += 1;
        }
      } else if (ch === '*') {
        pos += 1;
        wildcards += 1;
        append(`{${readName() || (wildcards === 1 ? 'wildcard' : `wildcard${wildcards}`)}}`);
      } else if (ch === '{' && braces === 'optional') {
        pos += 1;
        const without = out;
        const group = parse(true);
        if (!group) return null;
        out = [...without, ...without.flatMap((p) => group.map((g) => p + g))];
      } else if (ch === '}' && insideGroup) {
        pos += 1;
        return out;
      } else if ('?+(){}[]'.includes(ch)) {
        return null;
      } else {
        append(ch);
        pos += 1;
      }
    }
    return insideGroup ? null : out;
  };

  const paths = parse(false);
  return paths && [...new Set(paths.map((p) => joinPaths('', p)))];
}

/** Joins a mount path and a route path the way routers do: one slash between, none at the end. */
export function joinPaths(prefix: string, path: string): string {
  const joined = `/${prefix}/${path}`.replace(/\/{2,}/g, '/');
  return joined.length > 1 ? joined.replace(/\/$/, '') : joined;
}
