import { strict as assert } from 'node:assert';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { Horno, memoryStore, VERSION, type Store } from '../dist/index.js';
import { browserStore } from '../dist/store.js';
import { fakeHorno, page, settle } from './fake.ts';

let p: ReturnType<typeof page>;
beforeEach(() => {
  p = page({ path: '/pricing', title: 'Pricing', referrer: 'https://search.example/' });
});
afterEach(() => p.leave());

const make = (store: Store = memoryStore(), h = fakeHorno(), o: Partial<ConstructorParameters<typeof Horno>[0]> = {}) => ({
  horno: new Horno({ key: 'hrn_public', url: 'https://horno.example', fetch: h.fetch, flushInterval: 0, flushAt: 1000, storage: store, ...o }),
  h,
  store,
});

describe('in a browser', () => {
  it('gives the device an anonymous id, names itself in X-Client, never sets User-Agent', async () => {
    const { horno, h } = make();
    assert.match(horno.deviceId ?? '', /^[0-9a-f-]{36}$/);
    horno.track('Opened pricing');
    await horno.flush();
    const s = h.sent[0];
    assert.equal(s?.headers['x-client'], `horno-sdk-js/${VERSION} (browser)`);
    assert.equal(s.headers['user-agent'], undefined);
    assert.equal(h.events()[0] && (h.events()[0] as unknown as { deviceId: string }).deviceId, horno.deviceId);
  });

  it('remembers who signed in, so that later events are theirs and the device joins them', async () => {
    const { horno, h } = make();
    horno.track('Before');
    horno.identify({ userId: 'u-7', email: 'ana@example.com', name: 'Ana' });
    horno.track('After');
    await horno.flush();
    const [before, , after] = h.sent;
    assert.deepEqual(h.sent[1]?.body, { userId: 'u-7', email: 'ana@example.com', name: 'Ana', deviceId: horno.deviceId });
    const one = (s: typeof before) => (s?.body as { events: Record<string, unknown>[] } | undefined)?.events[0];
    assert.equal(one(before)?.userId, undefined);
    assert.equal(one(after)?.userId, 'u-7');
    assert.equal(one(after)?.email, 'ana@example.com');
  });

  it('keeps waiting events and the device across pages, and while offline', async () => {
    const store = memoryStore();
    const first = make(store, fakeHorno(['down']));
    first.horno.identify({ userId: 'u-7' });
    first.horno.track('Added to cart');
    await first.horno.flush();
    assert.equal(first.horno.queued, 2);
    const next = make(store);
    assert.equal(next.horno.deviceId, first.horno.deviceId);
    assert.equal(next.horno.queued, 2);
    next.horno.track('Checked out');
    await next.horno.flush();
    assert.deepEqual(
      next.h.sent.map((s) => new URL(s.url).pathname),
      ['/api/v1/identify', '/api/v1/events'],
    );
    assert.equal((next.h.events()[1] as unknown as { userId: string }).userId, 'u-7');
  });

  it('ignores what is unreadable on the device', () => {
    const kept = (k: string) =>
      k.endsWith('queue') ? JSON.stringify([{ kind: 'event', body: { id: 1 } }, 'x', null, { kind: 'identify', body: { userId: 'u' } }]) : k.endsWith('who') ? '{not json' : null;
    const { horno } = make({ get: kept, set: () => undefined, remove: () => undefined });
    assert.equal(horno.queued, 1, 'only the item that reads as one');
    assert.ok(horno.deviceId, 'a new device id when none was kept');
  });

  it('records a page view with its path, title and where the visitor came from', async () => {
    const { horno, h } = make();
    horno.page({ section: 'plans' });
    await horno.flush();
    assert.deepEqual((h.events()[0] as unknown as { properties: unknown }).properties, { path: '/pricing', title: 'Pricing', referrer: 'https://search.example/', section: 'plans' });
  });

  it('sends what waits when the page is hidden, in a request that outlives the page', async () => {
    const { horno, h } = make();
    horno.track('Read the article');
    p.hide();
    await settle();
    assert.equal(h.sent.length, 1);
    assert.equal(h.sent[0]?.keepalive, true);
    await horno.shutdown();
    assert.equal(p.listeners.size, 0, 'stops listening at shutdown');
  });

  it('forgets the person and changes the device id at sign-out', async () => {
    const { horno, h } = make();
    const before = horno.deviceId;
    horno.identify({ userId: 'u-7' });
    horno.reset();
    horno.track('Viewed home');
    await horno.flush();
    const e = h.events()[0] as unknown as Record<string, unknown>;
    assert.notEqual(horno.deviceId, before);
    assert.equal(e.userId, undefined);
    assert.equal(e.deviceId, horno.deviceId);
  });

  it('consent refused: forgets the device too, and gives a new one that is never written down', () => {
    const writes: string[] = [];
    const removed: string[] = [];
    const store: Store = { get: () => null, set: (k) => void writes.push(k), remove: (k) => void removed.push(k) };
    const { horno } = make(store);
    const before = horno.deviceId;
    writes.length = 0;
    horno.consent('denied');
    assert.notEqual(horno.deviceId, before);
    assert.deepEqual(
      removed.map((k) => k.split(':').at(-1)),
      ['queue', 'who', 'device'],
    );
    horno.track('Seen');
    assert.deepEqual(writes, []);
  });
});

describe("the browser's storage", () => {
  const g = globalThis as Record<string, unknown>;
  const had = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  afterEach(() => {
    if (had) Object.defineProperty(globalThis, 'localStorage', had);
    else delete g.localStorage;
  });
  const install = (s: unknown) => Object.defineProperty(globalThis, 'localStorage', { value: s, configurable: true, writable: true });
  const local = () => {
    const m = new Map<string, string>();
    return { m, getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
  };

  it('is localStorage when it works', () => {
    const l = local();
    install(l);
    const s = browserStore();
    s.set('a', '1');
    assert.equal(l.m.get('a'), '1');
    assert.equal(s.get('a'), '1');
    s.remove('a');
    assert.equal(l.m.has('a'), false);
  });

  it('is memory when localStorage is refused (a private window, a full disk)', () => {
    install({
      getItem: () => {
        throw new Error('denied');
      },
      setItem: () => {
        throw new Error('denied');
      },
      removeItem: () => undefined,
    });
    const s = browserStore();
    s.set('a', '1');
    assert.equal(s.get('a'), '1');
  });

  it('falls back to memory when one write fails later', () => {
    const l = local();
    install(l);
    const s = browserStore();
    l.setItem = () => {
      throw new Error('quota');
    };
    l.getItem = () => {
      throw new Error('gone');
    };
    l.removeItem = () => {
      throw new Error('gone');
    };
    s.set('b', '2');
    assert.equal(s.get('b'), '2');
    s.remove('b');
    assert.equal(s.get('b'), null);
  });

  it('is the default in a browser', async () => {
    const l = local();
    install(l);
    const horno = new Horno({ key: 'k', url: 'https://horno.example', fetch: fakeHorno().fetch, flushInterval: 0 });
    horno.track('A');
    await settle();
    assert.ok([...l.m.keys()].some((k) => k.endsWith(':device')));
  });
});
