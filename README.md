# horno-sdk-js

Send a product's activity to [Horno](https://github.com/kheona-lab/horno): who the customers are, what they do, which lists they are on. One library for a website, a React app and a Node.js server. No dependencies.

In Horno, each customer becomes a row of the People table. Their events, messages and list changes show on their page, and the lists are a column you can filter, count and watch like any other.

## Keys

Make keys in Horno, workspace settings, Connections.

| Where the code runs | Key | What it can do |
|---|---|---|
| A website, an app | **Collect only** | Send events and say who someone is. Reads nothing, so anyone may see it. |
| Your server | **Read and write** | All of the above, plus lists, messages and form links. Keep it secret. |

Never put a key that can read or write in a page: anyone could read it.

## In a website

```js
import { Horno } from 'horno-sdk';

export const horno = new Horno({ key: 'hrn_…', url: 'https://horno.example.com' });

horno.page(); // a page view: path, title, where the visitor came from
horno.track('Opened pricing', { plan: 'team' });

// When someone signs in or signs up: their earlier activity on this device becomes theirs.
horno.identify({ userId: 'u-42', email: 'ana@example.com', name: 'Ana Lima' });

// When they sign out: forget them, and give the device a new anonymous id.
horno.reset();
```

- Every device gets an anonymous id, kept in `localStorage`.
- Events wait on the device and are sent in batches: every 5 seconds, when 20 are waiting, and when the page is hidden.
- While Horno cannot be reached they stay on the device, up to 1,000. The library tries again after 1, 2, 4… seconds, up to a minute.

### Consent

```js
const horno = new Horno({ key, url, consent: 'pending' });
// later, from your consent banner:
horno.consent('granted'); // or 'denied'
```

| State | What happens |
|---|---|
| `pending` | Events wait in memory only. Nothing is written to the device, nothing is sent. |
| `granted` | Events are kept and sent. This is the default. |
| `denied` | What waited is dropped, the device id is forgotten, and nothing more is kept or sent. |

## In React

Create the client once, outside components, then:

```jsx
import { HornoProvider, useHorno, usePageView } from 'horno-sdk/react';

<HornoProvider client={horno}><App /></HornoProvider>;

function Pricing() {
  const horno = useHorno();
  usePageView(useLocation().pathname); // one page view per path, in the browser only
  return <button onClick={() => horno.track('Chose a plan', { plan: 'team' })}>Choose</button>;
}
```

## On a server (Node.js 20 or later)

```js
import { Horno } from 'horno-sdk';

const horno = new Horno({ key: process.env.HORNO_KEY, url: process.env.HORNO_URL });

// Name the customer in each call: a server has no device.
horno.track('Paid an invoice', { amount: 49, currency: 'EUR' }, { userId: 'u-42' });
horno.identify({ userId: 'u-42', email: 'ana@example.com' });

// Lists: answered at once.
await horno.lists.subscribe({ email: 'ana@example.com', lists: ['Newsletter', 'Product updates'] });
await horno.lists.unsubscribe({ email: 'ana@example.com', lists: 'Product updates' });
await horno.lists.of({ email: 'ana@example.com' }); // { recordId, lists: ['Newsletter'] }
await horno.lists.all(); // [{ name: 'Newsletter', customers: 1204 }, …]

// What you sent them, or what they wrote: Horno records it, it sends nothing.
await horno.messages.record({ email: 'ana@example.com', direction: 'out', channel: 'email', subject: 'Welcome', body: '…' });

// A link to a Horno form that answers as this customer.
const { url } = await horno.forms.link({ userId: 'u-42', form: 'feedback' });

// Before the process ends: send what waits.
await horno.shutdown();
```

- `track` and `identify` never throw. They queue, and failures go to `onError` (by default, a console warning without customer data).
- `lists`, `messages` and `forms` answer at once. When Horno refuses, they reject with a `HornoError`: its `status`, its message, and whether trying again may work (`retryable`).
- Sending an event twice keeps one, because each event carries an id. Give your own with `track(name, props, { id })`.
- An event dated in the past: `track(name, props, { at: new Date('2026-12-01') })`.

## Options

| Option | Default | |
|---|---|---|
| `key`, `url` | — | Required |
| `consent` | `granted` | See Consent |
| `flushAt` | 20 | Send as soon as this many wait |
| `flushInterval` | 5000 | Milliseconds; 0 turns the timer off |
| `maxQueue` | 1000 | Most kept while Horno cannot be reached; the oldest go first |
| `storage` | `localStorage` in a browser, none on a server | Any `{ get, set, remove }`; `false` for memory only |
| `fetch` | the global one | |
| `onError` | a console warning | Told of each failure the library handles itself |

## What is sent

- **Every request:** the key, and `horno-sdk-js/<version> (browser)` in `X-Client`, or `(node <version>)` in `User-Agent`. Never a user id, an email or a key.
- **Each event:** its id, name, properties, time; the identifiers given or remembered (`userId`, `email`, `phone`) and, in a browser, the device id.
- **Endpoints:**
  - `/api/v1/events` and `/api/v1/identify`: the only two browsers may call.
  - `/api/v1/lists…`, `/api/v1/messages`, `/api/v1/form-links`: for servers.

## Developing

```bash
nvm use                 # Node 26.14.0, from .nvmrc
npm ci
npm test                # builds, then the tests under coverage
npm run lint && npm run typecheck && npm run format:check && npm run knip && npm run depcruise
```

Against a running Horno, never in CI:

```bash
HORNO_URL=http://127.0.0.1:4310 HORNO_COLLECT_KEY=… HORNO_SERVER_KEY=… npm run smoke
```

## Licence

MIT.
