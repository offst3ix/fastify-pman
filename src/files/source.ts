const KEEP_NEWLINES = /[^\n]/g;

type Blanked = {
  /** Without comments. */
  code: string;
  /** Without comments and without the contents of strings. */
  bare: string;
};

/** Blanks out comments and strings, so that text inside them is never taken for code. */
export function blankSource(source: string): Blanked {
  let code = '';
  let bare = '';
  let pos = 0;
  let previous = '';
  /** Depth of braces inside each open `${`. */
  const templates: number[] = [];

  const emit = (text: string, kind: 'code' | 'string' | 'comment'): void => {
    const blank = text.replace(KEEP_NEWLINES, ' ');
    code += kind === 'comment' ? blank : text;
    bare += kind === 'code' ? text : blank;
    pos += text.length;
  };

  const templateChunk = (from: number): number => {
    for (let i = from; i < source.length; i += 1) {
      if (source[i] === '\\') i += 1;
      else if (source[i] === '`') return i + 1;
      else if (source[i] === '$' && source[i + 1] === '{') {
        templates.push(0);
        return i + 2;
      }
    }
    return source.length;
  };

  while (pos < source.length) {
    const rest = source.slice(pos, pos + 2);
    const ch = source[pos];
    if (rest === '//') {
      const end = source.indexOf('\n', pos);
      emit(source.slice(pos, end < 0 ? undefined : end), 'comment');
    } else if (rest === '/*') {
      const end = source.indexOf('*/', pos + 2);
      emit(source.slice(pos, end < 0 ? undefined : end + 2), 'comment');
    } else if (ch === "'" || ch === '"') {
      const m = /^(['"])(?:\\[^]|(?!\1)[^\\\n])*\1?/.exec(source.slice(pos));
      emit(m ? m[0] : ch, 'string');
      previous = ch;
    } else if (ch === '`') {
      emit(source.slice(pos, templateChunk(pos + 1)), 'string');
      previous = ch;
    } else if (ch === '}' && templates.at(-1) === 0) {
      templates.pop();
      emit(source.slice(pos, templateChunk(pos + 1)), 'string');
      previous = '`';
    } else if (ch === '/' && (previous === '' || '(,=:[!&|?;{'.includes(previous) || /\breturn\s*$/.test(bare.slice(-12)))) {
      const m = /^\/(?:\\.|\[(?:\\.|[^\]\\\n])*\]|[^/\\\n[])+\//.exec(source.slice(pos));
      emit(m ? m[0] : ch, m ? 'string' : 'code');
      previous = '/';
    } else {
      if (templates.length && ch === '{') templates[templates.length - 1] += 1;
      if (templates.length && ch === '}') templates[templates.length - 1] -= 1;
      if (!/\s/.test(ch)) previous = ch;
      emit(ch, 'code');
    }
  }
  return { code, bare };
}

export type Exports = {
  names: Set<string>;
  /** `export * from`: the file may export more than `names`. */
  star: boolean;
};

export function readExports(bare: string): Exports {
  const names = new Set<string>();
  for (const m of bare.matchAll(/\bexport\s+(?:async\s+)?(?:function\s*\*?|class|const|let|var)\s+([\w$]+)/g)) names.add(m[1]);
  // export const { GET, POST: x } = handlers
  for (const m of bare.matchAll(/\bexport\s+(?:const|let|var)\s*\{([^}]*)\}/g)) {
    for (const part of m[1].split(',')) {
      const name = part.split(':').at(-1)?.split('=')[0].trim();
      if (name) names.add(name.replace(/^\.\.\./, ''));
    }
  }
  // export { a, b as GET }
  for (const m of bare.matchAll(/\bexport\s*\{([^}]*)\}/g)) {
    for (const part of m[1].split(',')) {
      const words = part.trim().split(/\s+/);
      if (words[0] === 'type' && words[1] !== 'as') continue;
      const name = words.at(-1);
      if (name) names.add(name);
    }
  }
  if (/\bexport\s+default\b/.test(bare) || /\bmodule\.exports\s*=/.test(bare)) names.add('default');
  return { names, star: /\bexport\s*\*\s*from\b/.test(bare) };
}

const VERBS = 'GET|POST|PUT|PATCH|DELETE';

/** Methods a handler compares the request with, e.g. `req.method === 'POST'` or `case 'PUT':`. */
export function readComparedMethods(code: string): string[] {
  const found = new Set<string>();
  const add = (text: string): void => {
    for (const m of text.matchAll(new RegExp(`['"\`](${VERBS})['"\`]`, 'g'))) found.add(m[1]);
  };
  const quoted = `['"\`](?:${VERBS})['"\`]`;
  for (const m of code.matchAll(new RegExp(`\\bmethod\\b[^\\n;=!]{0,20}[=!]==?\\s*${quoted}`, 'g'))) add(m[0]);
  for (const m of code.matchAll(new RegExp(`${quoted}\\s*[=!]==?\\s*[\\w.$?]*\\bmethod\\b`, 'g'))) add(m[0]);
  for (const m of code.matchAll(/\[[^\]]*\]\s*\.includes\(\s*[\w.$?!]*\bmethod\b/g)) add(m[0]);
  for (const m of code.matchAll(/\b(?:is|assert)Method\([^)]*\)/g)) add(m[0]);
  if (/\bswitch\s*\([^)]*\bmethod\b/.test(code)) {
    for (const m of code.matchAll(new RegExp(`\\bcase\\s+${quoted}`, 'g'))) add(m[0]);
  }
  return [...found];
}
