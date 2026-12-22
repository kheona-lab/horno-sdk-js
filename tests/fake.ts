// A stand-in for Horno's API and for a browser page: no network, no clock, no DOM (kheona K4.6).
export interface Sent {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: unknown;
  keepalive: boolean;
}
type Answer = { status: number; body?: unknown } | 'down' | 'not json';

/** Records every request; answers from `answers` in turn, then 200 `{accepted: n}` or `{recordId}`. */
export function fakeHorno(answers: Answer[] = []) {
  const sent: Sent[] = [];
  const fetch = async (url: string | URL | Request, init: RequestInit = {}): Promise<Response> => {
    const body: unknown = typeof init.body === 'string' ? JSON.parse(init.body) : undefined;
    const address = url instanceof Request ? url.url : url.toString();
    sent.push({ url: address, method: init.method ?? 'GET', headers: init.headers as Record<string, string>, body, keepalive: init.keepalive === true });
    const a = answers.shift();
    if (a === 'down') throw new TypeError('fetch failed');
    if (a === 'not json') return new Response('<html>Bad gateway</html>', { status: 502 });
    if (a) return Response.json(a.body ?? {}, { status: a.status });
    const path = new URL(address).pathname;
    if (path === '/api/v1/identify') return Response.json({ recordId: 'row-1', merged: 0, conflict: false });
    const events = (body as { events?: unknown[] } | undefined)?.events;
    return Response.json({ accepted: events?.length ?? 0, duplicates: 0 });
  };
  return { fetch: fetch as typeof globalThis.fetch, sent, events: () => sent.flatMap((s) => ((s.body as { events?: { name: string }[] } | undefined)?.events ?? []).map((e) => e)) };
}

export function clock(start = Date.parse('2026-12-18T09:00:00Z')) {
  let t = start;
  return { now: () => t, tick: (ms: number) => void (t += ms) };
}

type Listener = () => void;
/** Makes this process look like a browser page until `leave()`. */
export function page(o: { path?: string; title?: string; referrer?: string } = {}) {
  const listeners = new Set<Listener>();
  const document = {
    visibilityState: 'visible' as 'visible' | 'hidden',
    title: o.title ?? 'Pricing',
    referrer: o.referrer ?? '',
    addEventListener: (_: string, f: Listener) => void listeners.add(f),
    removeEventListener: (_: string, f: Listener) => void listeners.delete(f),
  };
  const g = globalThis as Record<string, unknown>;
  const before = { window: g.window, document: g.document, location: g.location };
  Object.assign(g, { window: globalThis, document, location: { pathname: o.path ?? '/pricing' } });
  return {
    document,
    listeners,
    hide: () => {
      document.visibilityState = 'hidden';
      for (const f of listeners) f();
    },
    leave: () => {
      for (const [k, v] of Object.entries(before))
        if (v === undefined) Reflect.deleteProperty(g, k);
        else g[k] = v;
    },
  };
}

export const settle = () => new Promise((r) => setImmediate(r));
