import { strict as assert } from 'node:assert';
import { describe, it, mock } from 'node:test';
import { Horno, HornoError, memoryStore, VERSION } from '../dist/index.js';
import { clock, fakeHorno, settle } from './fake.ts';

const make = (o: Partial<ConstructorParameters<typeof Horno>[0]> = {}, h = fakeHorno()) => {
  const errors: string[] = [];
  const horno = new Horno({ key: 'hrn_test', url: 'https://horno.example/', fetch: h.fetch, flushInterval: 0, flushAt: 1000, onError: (e) => errors.push(e.message), ...o });
  return { horno, h, errors };
};

describe('setting up', () => {
  it('refuses a missing key, a missing address, a runtime without fetch', () => {
    assert.throws(() => new Horno({ key: ' ', url: 'https://h.example' }), /key/);
    assert.throws(() => new Horno({ key: 'k', url: 'h.example' }), /where Horno is/);
    assert.throws(() => new Horno({ key: 'k', url: 'https://h.example', fetch: 1 as unknown as typeof fetch }), HornoError);
  });
});

describe('events from a server', () => {
  it('sends an event about a named customer, with its time, id and the client named', async () => {
    const c = clock();
    const { horno, h } = make({ now: c.now });
    horno.track('Paid', { amount: 49 }, { userId: ' u-1 ' });
    assert.equal(horno.queued, 1);
    assert.deepEqual(await horno.flush(), { sent: 1, failed: 0 });
    const [s] = h.sent;
    assert.ok(s);
    assert.equal(s.url, 'https://horno.example/api/v1/events');
    assert.equal(s.headers.authorization, 'Bearer hrn_test');
    assert.equal(s.headers['user-agent'], `horno-sdk-js/${VERSION} (node ${process.version})`);
    assert.equal(s.headers['x-client'], undefined);
    const [e] = (s.body as { events: Record<string, unknown>[] }).events;
    assert.deepEqual({ ...e, id: typeof e?.id }, { id: 'string', name: 'Paid', properties: { amount: 49 }, occurredAt: '2026-12-18T09:00:00.000Z', userId: 'u-1' });
    assert.equal(horno.queued, 0);
  });

  it('refuses an event about nobody, a bad name, a bad date, without sending', async () => {
    const { horno, h, errors } = make();
    horno.track('Paid');
    horno.track('', {}, { userId: 'u' });
    horno.track('x'.repeat(201), {}, { userId: 'u' });
    horno.track('Paid', {}, { userId: 'u', at: 'yesterday' });
    horno.identify({});
    assert.equal(horno.queued, 0);
    assert.equal(errors.length, 5);
    assert.match(errors[0] ?? '', /name the customer/);
    await horno.flush();
    assert.equal(h.sent.length, 0);
  });

  it('keeps a given id and date, so that sending twice keeps one', async () => {
    const { horno, h } = make();
    horno.track('Signed up', {}, { email: 'a@example.com', id: 'mine-1', at: new Date('2026-01-02T03:04:05Z') });
    await horno.flush();
    assert.deepEqual(h.events()[0], { id: 'mine-1', name: 'Signed up', properties: {}, occurredAt: '2026-01-02T03:04:05.000Z', email: 'a@example.com' });
  });

  it('sends in batches of 100, and identifications in their place', async () => {
    const { horno, h } = make();
    for (let i = 0; i < 150; i++) horno.track(`E${i}`, {}, { userId: 'u' });
    horno.identify({ userId: 'u', email: 'u@example.com', name: 'Ana' });
    horno.track('After', {}, { userId: 'u' });
    assert.deepEqual(await horno.flush(), { sent: 152, failed: 0 });
    assert.deepEqual(
      h.sent.map((s) => [new URL(s.url).pathname, (s.body as { events?: unknown[] }).events?.length ?? 'id']),
      [
        ['/api/v1/events', 100],
        ['/api/v1/events', 50],
        ['/api/v1/identify', 'id'],
        ['/api/v1/events', 1],
      ],
    );
    assert.deepEqual(h.sent[2]?.body, { userId: 'u', email: 'u@example.com', name: 'Ana' });
  });

  it('sends by itself once enough events wait', async () => {
    const { horno, h } = make({ flushAt: 2 });
    horno.track('A', {}, { userId: 'u' });
    assert.equal(h.sent.length, 0);
    horno.track('B', {}, { userId: 'u' });
    await settle();
    assert.equal(h.events().length, 2);
  });

  it('never sends the same events twice when flushes overlap', async () => {
    const { horno, h } = make();
    for (let i = 0; i < 5; i++) horno.track(`E${i}`, {}, { userId: 'u' });
    await Promise.all([horno.flush(), horno.flush(), horno.flush()]);
    assert.equal(h.events().length, 5);
    assert.equal(h.sent.length, 1);
  });
});

describe('when Horno cannot take them', () => {
  it('keeps events while Horno is unreachable or busy, waiting longer each time, then sends them', async () => {
    const c = clock();
    const { horno, h } = make({ now: c.now }, fakeHorno(['down', { status: 503 }, { status: 429 }]));
    horno.track('A', {}, { userId: 'u' });
    assert.deepEqual(await horno.flush(), { sent: 0, failed: 0 });
    assert.equal(horno.queued, 1);
    await horno.flush();
    assert.equal(h.sent.length, 1, 'waits a second before trying again');
    c.tick(1000);
    await horno.flush(); // 503
    c.tick(1999);
    await horno.flush();
    assert.equal(h.sent.length, 2, 'then two seconds');
    c.tick(1);
    await horno.flush(); // 429
    c.tick(4000);
    assert.deepEqual(await horno.flush(), { sent: 1, failed: 0 });
    assert.equal(h.sent.length, 4);
    assert.equal(horno.queued, 0);
  });

  it('drops what Horno refuses, and says why', async () => {
    const { horno, errors } = make(
      {},
      fakeHorno([
        { status: 400, body: { error: 'Each event needs an id and a name' } },
        { status: 401, body: { error: 'This key is missing or unknown' } },
      ]),
    );
    horno.track('A', {}, { userId: 'u' });
    horno.identify({ userId: 'u' });
    assert.deepEqual(await horno.flush(), { sent: 0, failed: 2 });
    assert.deepEqual(errors, ['1 item was refused and dropped: Each event needs an id and a name', '1 item was refused and dropped: This key is missing or unknown']);
    assert.equal(horno.queued, 0);
  });

  it('drops the oldest past the limit, and says so', () => {
    const { horno, errors } = make({ maxQueue: 3 });
    for (let i = 0; i < 5; i++) horno.track(`E${i}`, {}, { userId: 'u' });
    assert.equal(horno.queued, 3);
    assert.match(errors.at(-1) ?? '', /the 1 oldest item was dropped/);
  });

  it('reads an answer it does not know as an error, not as success', async () => {
    const { horno, errors } = make({}, fakeHorno([{ status: 200, body: { nothing: true } }]));
    horno.track('A', {}, { userId: 'u' });
    assert.deepEqual(await horno.flush(), { sent: 0, failed: 1 });
    assert.match(errors[0] ?? '', /form this version of horno-sdk-js does not know/);
  });

  it('names the status when Horno answers without JSON', async () => {
    const { horno } = make({}, fakeHorno(['not json']));
    await assert.rejects(horno.lists.all(), (e: HornoError) => e.status === 502 && e.retryable && e.message === 'Horno answered 502');
  });
});

describe('consent', () => {
  it('pending: keeps events in memory only and sends nothing; granted: keeps and sends them', async () => {
    const writes: string[] = [];
    const { horno, h } = make({ consent: 'pending', storage: { get: () => null, set: (k) => void writes.push(k), remove: () => undefined } });
    horno.track('A', {}, { userId: 'u' });
    await horno.flush();
    assert.equal(h.sent.length, 0);
    assert.deepEqual(writes, [], 'nothing written before consent');
    assert.equal(horno.queued, 1);
    horno.consent('granted');
    await settle();
    assert.equal(h.events().length, 1);
    assert.ok(writes.length > 0);
  });

  it('denied: drops what waits, sends and keeps nothing more', async () => {
    const store = memoryStore();
    const { horno, h } = make({ storage: store });
    horno.track('A', {}, { userId: 'u' });
    horno.consent('denied');
    horno.track('B', {}, { userId: 'u' });
    horno.identify({ userId: 'u' });
    await horno.flush();
    assert.equal(h.sent.length, 0);
    assert.equal(horno.queued, 0);
  });
});

describe('calls that answer at once', () => {
  it('lists: subscribe, unsubscribe, of, all', async () => {
    const h = fakeHorno([
      { status: 200, body: { recordId: 'r1', lists: ['Newsletter'], joined: ['Newsletter'] } },
      { status: 200, body: { recordId: null, lists: [], left: [] } },
      { status: 200, body: { recordId: 'r1', lists: ['Newsletter'] } },
      { status: 200, body: { lists: [{ name: 'Newsletter', customers: 3 }] } },
    ]);
    const { horno } = make({}, h);
    assert.deepEqual(await horno.lists.subscribe({ email: ' a@example.com ', lists: 'Newsletter', name: 'Ana' }), { recordId: 'r1', lists: ['Newsletter'], joined: ['Newsletter'] });
    assert.deepEqual((await horno.lists.unsubscribe({ userId: 'u-1', lists: ['Beta'] })).left, []);
    assert.deepEqual((await horno.lists.of({ phone: '+33 6 00' })).lists, ['Newsletter']);
    assert.deepEqual(await horno.lists.all(), [{ name: 'Newsletter', customers: 3 }]);
    assert.deepEqual(
      h.sent.map((s) => [s.method, new URL(s.url).pathname, s.body]),
      [
        ['POST', '/api/v1/lists/subscribe', { email: 'a@example.com', lists: 'Newsletter', name: 'Ana' }],
        ['POST', '/api/v1/lists/unsubscribe', { userId: 'u-1', lists: ['Beta'] }],
        ['POST', '/api/v1/lists/of', { phone: '+33 6 00' }],
        ['GET', '/api/v1/lists', undefined],
      ],
    );
  });

  it("passes on Horno's refusal, with its words", async () => {
    const { horno } = make({}, fakeHorno([{ status: 401, body: { error: 'This key is missing, unknown or not allowed to do this' } }]));
    await assert.rejects(
      horno.lists.subscribe({ email: 'a@example.com', lists: ['News'] }),
      (e: HornoError) => e instanceof HornoError && e.status === 401 && !e.retryable && /not allowed/.test(e.message),
    );
  });

  it('records a message, and links a form to a customer', async () => {
    const h = fakeHorno([
      { status: 200, body: { id: 'm1' } },
      { status: 200, body: { id: 'm2' } },
      { status: 200, body: { url: 'https://horno.example/p/feedback?as=x' } },
    ]);
    const { horno } = make({}, h);
    assert.deepEqual(
      await horno.messages.record({ id: 'welcome-1', email: 'a@example.com', direction: 'out', channel: 'email', subject: 'Welcome', body: 'Hello', occurredAt: '2026-12-01T10:00:00Z' }),
      { id: 'm1' },
    );
    await horno.messages.record({ userId: 'u', direction: 'in', channel: 'chat', body: 'Help' });
    assert.equal((await horno.forms.link({ userId: 'u', form: 'feedback' })).url, 'https://horno.example/p/feedback?as=x');
    assert.deepEqual(h.sent[0]?.body, { id: 'welcome-1', email: 'a@example.com', direction: 'out', channel: 'email', subject: 'Welcome', body: 'Hello', occurredAt: '2026-12-01T10:00:00.000Z' });
    assert.equal(typeof (h.sent[1]?.body as { id: unknown } | undefined)?.id, 'string');
    assert.deepEqual(h.sent[2]?.body, { userId: 'u', form: 'feedback' });
  });
});

describe('the timer and the end', () => {
  it('sends what waits on its own schedule, and once more at shutdown', async () => {
    mock.timers.enable({ apis: ['setInterval'] });
    try {
      const h = fakeHorno();
      const horno = new Horno({ key: 'k', url: 'https://h.example', fetch: h.fetch, flushInterval: 1000 });
      horno.track('A', {}, { userId: 'u' });
      mock.timers.tick(1000);
      await settle();
      assert.equal(h.events().length, 1);
      horno.track('B', {}, { userId: 'u' });
      assert.deepEqual(await horno.shutdown(), { sent: 1, failed: 0 });
      mock.timers.tick(5000);
      await settle();
      assert.equal(h.sent.length, 2, 'no timer after shutdown');
    } finally {
      mock.timers.reset();
    }
  });

  it('warns on the console by default, with no customer data', () => {
    const warn = mock.method(console, 'warn', () => undefined);
    try {
      new Horno({ key: 'k', url: 'https://h.example', fetch: fakeHorno().fetch, flushInterval: 0 }).track('Paid', { email: 'secret@example.com' });
      assert.equal(warn.mock.callCount(), 1);
      assert.doesNotMatch(String(warn.mock.calls[0]?.arguments[0]), /secret/);
    } finally {
      warn.mock.restore();
    }
  });
});
