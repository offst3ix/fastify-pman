/** The part of a pino logger that pman uses. `fastify.log` and `console`-backed loggers both fit. */
export type PmanLogger = {
  info: (details: Record<string, unknown> | string, message?: string) => void;
  warn: (details: Record<string, unknown> | string, message?: string) => void;
  error: (details: Record<string, unknown> | string, message?: string) => void;
};

function format(details: Record<string, unknown> | string, message?: string): string {
  if (typeof details === 'string') return details;
  const pairs = Object.entries(details)
    .filter(([key, value]) => key !== 'err' && value !== null && value !== undefined)
    .map(([key, value]) => `${key}: ${typeof value === 'string' ? value : JSON.stringify(value)}`);
  return pairs.length ? `${message ?? ''} (${pairs.join(', ')})` : (message ?? '');
}

/** Used by frameworks that have no logger of their own. */
export function createConsoleLogger(): PmanLogger {
  return {
    info: (details, message) => console.log(format(details, message)),
    warn: (details, message) => console.warn(format(details, message)),
    error: (details, message) => console.error(format(details, message)),
  };
}

/** A copy of the error without the API key, which some fetch errors repeat in their message. */
export function redactError(err: unknown, secret: string | undefined): Error {
  const source = err instanceof Error ? err : new Error(String(err));
  const clean = (text: string): string => (secret ? text.split(secret).join('[hidden]') : text);
  const out = new Error(clean(source.message));
  out.name = source.name;
  if (source.stack) out.stack = clean(source.stack);
  return out;
}
