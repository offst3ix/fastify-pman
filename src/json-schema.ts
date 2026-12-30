type Json = Record<string, unknown>;

function isRecord(x: unknown): x is Json {
  return !!x && typeof x === 'object' && !Array.isArray(x);
}

/**
 * Returns a plain JSON Schema. Accepts JSON Schema (also TypeBox) and libraries that implement
 * Standard JSON Schema, such as Zod 4.2 and newer. Anything else returns undefined.
 */
export function toJsonSchema(schema: unknown): Json | undefined {
  if (!schema || (typeof schema !== 'object' && typeof schema !== 'function')) return undefined;
  const standard = (schema as Record<string, unknown>)['~standard'];
  if (isRecord(standard)) {
    const converter = standard.jsonSchema;
    if (!isRecord(converter) || typeof converter.input !== 'function') return undefined;
    try {
      const out = { ...(converter.input({ target: 'draft-07' }) as Json) };
      delete out.$schema;
      return out;
    } catch {
      return undefined;
    }
  }
  if (!isRecord(schema)) return undefined;
  try {
    // Drops functions and symbols that schema builders attach.
    const plain = JSON.parse(JSON.stringify(schema)) as Json;
    const keywords = ['type', '$ref', 'anyOf', 'oneOf', 'allOf', 'enum', 'const', 'properties', 'not'];
    return keywords.some((k) => k in plain) || Object.keys(plain).length === 0 ? plain : undefined;
  } catch {
    return undefined;
  }
}
