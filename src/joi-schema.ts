type Json = Record<string, unknown>;

type JoiDescription = {
  type?: string;
  flags?: { presence?: string; only?: boolean; default?: unknown; description?: string };
  keys?: Record<string, JoiDescription>;
  items?: JoiDescription[];
  allow?: unknown[];
  examples?: unknown[];
  rules?: Array<{ name: string; args?: { limit?: unknown } }>;
  matches?: Array<{ schema?: JoiDescription }>;
};

const FORMATS: Record<string, string> = { email: 'email', guid: 'uuid', uri: 'uri', isoDate: 'date-time' };

function convert(d: JoiDescription): Json {
  const out: Json = {};
  const rules = d.rules ?? [];
  const limit = (name: string): unknown => rules.find((r) => r.name === name)?.args?.limit;
  switch (d.type) {
    case 'object': {
      out.type = 'object';
      const keys = Object.entries(d.keys ?? {}).filter(([, v]) => v.flags?.presence !== 'forbidden');
      if (keys.length) out.properties = Object.fromEntries(keys.map(([k, v]) => [k, convert(v)]));
      const required = keys.filter(([, v]) => v.flags?.presence === 'required').map(([k]) => k);
      if (required.length) out.required = required;
      break;
    }
    case 'array':
      out.type = 'array';
      out.items = d.items?.length === 1 ? convert(d.items[0]) : d.items?.length ? { anyOf: d.items.map(convert) } : {};
      break;
    case 'number':
      out.type = rules.some((r) => r.name === 'integer') ? 'integer' : 'number';
      if (typeof limit('min') === 'number') out.minimum = limit('min');
      if (typeof limit('max') === 'number') out.maximum = limit('max');
      break;
    case 'string': {
      out.type = 'string';
      const format = rules.map((r) => FORMATS[r.name]).find(Boolean);
      if (format) out.format = format;
      break;
    }
    case 'boolean':
      out.type = 'boolean';
      break;
    case 'date':
      out.type = 'string';
      out.format = 'date-time';
      break;
    case 'alternatives': {
      const options = (d.matches ?? []).map((m) => m.schema).filter((s) => s !== undefined);
      if (options.length) out.anyOf = options.map(convert);
      break;
    }
  }
  if (d.flags?.only && d.allow?.length) out.enum = d.allow;
  if (d.flags?.default !== undefined && typeof d.flags.default !== 'object') out.default = d.flags.default;
  if (d.flags?.description) out.description = d.flags.description;
  if (d.examples?.length) out.example = d.examples[0];
  return out;
}

/** Joi describes its schemas with `describe()`. Rules without a JSON Schema counterpart are dropped. */
export function joiToJsonSchema(schema: unknown): Json | undefined {
  const joi = schema as { describe?: () => JoiDescription } | undefined;
  if (typeof joi?.describe !== 'function') return undefined;
  try {
    return convert(joi.describe());
  } catch {
    return undefined;
  }
}
