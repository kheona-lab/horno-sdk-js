// A live check against a running Horno, never run by CI (no network in tests, kheona K4.6). Needs, in the environment or
// in a local .env: HORNO_URL, HORNO_COLLECT_KEY (a "Collect only" key) and HORNO_SERVER_KEY (a key that can write), of a
// workspace with a People table. Writes a test customer, smoke-<time>@example.com, with its events and lists.
import { Horno } from '../dist/index.js';

const { HORNO_URL: url, HORNO_COLLECT_KEY: collect, HORNO_SERVER_KEY: server } = process.env;
if (!url || !collect || !server) {
  console.error('Set HORNO_URL, HORNO_COLLECT_KEY and HORNO_SERVER_KEY (see the comment at the top of this file).');
  process.exit(2);
}
const errors = [];
const email = `smoke-${Date.now()}@example.com`;
const ok = (what, cond) => {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${what}`);
  if (!cond) process.exitCode = 1;
};

const site = new Horno({ key: collect, url, flushInterval: 0, onError: (e) => errors.push(e.message) });
site.track('Smoke test started', { step: 1 }, { email });
site.identify({ email, userId: `smoke-${Date.now()}`, name: 'Smoke Test' });
ok('events and identification sent with the collect-only key', (await site.flush()).sent === 2);
await site.lists.subscribe({ email, lists: 'Smoke' }).then(
  () => ok('the collect-only key cannot change lists', false),
  (e) => ok('the collect-only key cannot change lists', e.status === 401),
);

const api = new Horno({ key: server, url, flushInterval: 0, onError: (e) => errors.push(e.message) });
const joined = await api.lists.subscribe({ email, lists: ['Smoke newsletter', 'Smoke beta'] });
ok('joined two lists', joined.joined.length === 2);
ok('the same customer as the site identified', (await api.lists.of({ email })).recordId === joined.recordId);
ok('left one', (await api.lists.unsubscribe({ email, lists: 'Smoke beta' })).left.join() === 'Smoke beta');
ok(
  'counted',
  (await api.lists.all()).some((l) => l.name === 'Smoke newsletter' && l.customers >= 1),
);
ok('message recorded', typeof (await api.messages.record({ email, direction: 'out', channel: 'email', subject: 'Smoke', body: 'Sent by the smoke test' })).id === 'string');
api.track('Smoke test ended', {}, { email });
ok('server event sent', (await api.shutdown()).sent === 1);
await site.shutdown();
ok('no error reported', errors.length === 0);
if (errors.length) console.log(errors);
