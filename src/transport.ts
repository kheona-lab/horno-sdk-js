import { VERSION } from './version.js';

/**
 * A failure talking to Horno. `status` is Horno's HTTP status, or null when it could not be reached or answered something
 * this library does not know. `retryable`: trying again later may work (Horno unreachable, busy, or failing).
 */
export class HornoError extends Error {
  readonly status: number | null;
  readonly retryable: boolean;
  constructor(message: string, status: number | null, retryable: boolean) {
    super(message);
    this.name = 'HornoError';
    this.status = status;
    this.retryable = retryable;
  }
}

export interface Line {
  url: string;
  key: string;
  fetch: typeof fetch;
  /** In a browser: the page cannot set `User-Agent`, so the library names itself in `X-Client`. */
  browser: boolean;
}

interface NodeProcess {
  version?: string;
}

/** How this library names itself (kheona K5.7): never a user id, an email or a key. */
export function client(browser: boolean): string {
  if (browser) return `horno-sdk-js/${VERSION} (browser)`;
  const p = (globalThis as { process?: NodeProcess }).process;
  return `horno-sdk-js/${VERSION} (${p?.version ? `node ${p.version}` : 'server'})`;
}

/** One request to Horno's API. Resolves with its JSON answer; rejects with a HornoError. */
export async function call(line: Line, path: string, body?: unknown, o: { keepalive?: boolean } = {}): Promise<unknown> {
  const headers: Record<string, string> = { authorization: `Bearer ${line.key}`, [line.browser ? 'x-client' : 'user-agent']: client(line.browser) };
  if (body !== undefined) headers['content-type'] = 'application/json';
  let res: Response;
  try {
    res = await line.fetch(`${line.url}${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers,
      ...(body !== undefined && { body: JSON.stringify(body) }),
      ...(o.keepalive === true && { keepalive: true }),
    });
  } catch {
    throw new HornoError('Horno could not be reached', null, true);
  }
  const data: unknown = await res.json().catch(() => null);
  if (!res.ok) {
    const said = typeof data === 'object' && data !== null && 'error' in data && typeof data.error === 'string' ? data.error : `Horno answered ${res.status}`;
    throw new HornoError(said, res.status, res.status === 429 || res.status >= 500);
  }
  return data;
}
