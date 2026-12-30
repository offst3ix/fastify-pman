import { joinPaths } from '../path-syntax.js';

/**
 * Turns folder and file names with `[param]`, `[...rest]` and `[[optional]]` into OpenAPI paths.
 * An optional parameter gives two paths, one without it.
 */
export function bracketPaths(segments: string[]): string[] {
  let paths = [''];
  for (const segment of segments) {
    if (!segment) continue;
    const optional = /^\[\[(?:\.\.\.)?([^\]]+)\]\]$/.exec(segment);
    if (optional) {
      paths = paths.flatMap((p) => [p, `${p}/{${paramName(optional[1])}}`]);
      continue;
    }
    const text = segment
      .replace(/\[\[([^\]]+)\]\]/g, '[$1]')
      .replace(/\[(?:\.\.\.)?([^\]]*)\]/g, (_, name: string) => `{${paramName(name)}}`);
    paths = paths.map((p) => `${p}/${text}`);
  }
  return [...new Set(paths.map((p) => joinPaths('', p)))];
}

/** SvelteKit adds a matcher: `[id=integer]`. Nitro allows `[...]` without a name. */
function paramName(raw: string): string {
  return raw.split('=')[0] || 'wildcard';
}
