type Json = Record<string, unknown>;

function isRecord(x: unknown): x is Json {
  return !!x && typeof x === 'object' && !Array.isArray(x);
}

/** One OpenAPI parameter per property of an object schema. */
export function parametersFrom(schema: Json | undefined, where: 'query' | 'path' | 'header'): Json[] {
  if (!schema || !isRecord(schema.properties)) return [];
  const required = Array.isArray(schema.required) ? schema.required : [];
  return Object.entries(schema.properties).map(([name, value]) => ({
    name,
    in: where,
    required: where === 'path' || required.includes(name),
    schema: isRecord(value) ? value : {},
    ...(isRecord(value) && typeof value.description === 'string' ? { description: value.description } : {}),
  }));
}

export function jsonBody(schema: Json | undefined, contentType = 'application/json'): Json {
  return schema ? { requestBody: { content: { [contentType]: { schema } } } } : {};
}
