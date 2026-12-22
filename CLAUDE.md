# horno-sdk-js

npm package `horno-sdk`. The Flutter and Dart one is [kheona-lab/horno-sdk-flutter](https://github.com/kheona-lab/horno-sdk-flutter).

Client library that sends a product's activity to Horno ([kheona-lab/horno](https://github.com/kheona-lab/horno)): events, identities, lists, messages. One class for browsers and Node.js, plus a React entry. Usage: [README.md](README.md).

**Status (2026-12-18): first release 0.1.0; before 1.0, a feature moves the minor number (`bump-minor-pre-major`). Not published.** `package.json` has `"private": true`. The repository is public since 2026-12-19 (free CI minutes); publishing to npm is to decide with Horno's open-source launch.

## Decisions

- **No runtime dependency.** React is an optional peer, imported only by `src/react.ts` (enforced by `.dependency-cruiser.cjs`).
- **MIT** (proposed). A library placed in customers' products cannot carry Horno's proposed AGPL.
- **ESM only**, Node 20 or later for users. Development and CI run Node 26.15.1 (`.nvmrc`).
- **`track` and `identify` never throw.** They queue. Failures go to `onError` (default: a console warning with no customer data). `lists`, `messages` and `forms` answer at once and reject with `HornoError`.
- **Every answer from Horno is checked** (`src/check.ts`, kheona K3.11) before it is used.
- **Browser:** the client names itself in `X-Client`, since a page cannot set `User-Agent`, which would also break the CORS preflight. Node uses `User-Agent`.
- **Consent `pending` writes nothing to the device.** `denied` also replaces the device id with one that is never stored.
- **Retries:** network errors, 429 and 5xx keep the items, with a pause that doubles from 1 s up to 60 s. Any other refusal drops the batch and reports it.
- **One flush at a time** (`#sending`), or the same events would leave twice.
- **Event ids are made when the event is tracked,** so Horno keeps one copy of an event sent twice (its index is on id and time).
- Batches of 100 events: a request sent while the page closes (`keepalive`) may carry at most 64 kB.

## Layout

| File | Role |
|---|---|
| `src/client.ts` | The `Horno` class: queue, consent, storage, flush, lists, messages, forms |
| `src/transport.ts` | One request to Horno; `HornoError`; how the client names itself |
| `src/check.ts` | Checks of Horno's answers |
| `src/store.ts` | `localStorage`, falling back to memory |
| `src/ids.ts` | UUIDs (built by hand on plain http), fingerprint of url and key for storage keys |
| `src/react.ts` | `HornoProvider`, `useHorno`, `usePageView` |
| `tests/fake.ts` | A stand-in for Horno's API, a clock and a browser page: no network, no DOM |
| `scripts/smoke.mjs` | Live check against a running Horno; never in CI |

## Commands

`npm test` (build, then `node --test` under c8), `npm run lint`, `npm run typecheck`, `npm run format:check`, `npm run knip`, `npm run depcruise`, `npm run coverage:check`. Lint is Oxlint with the shared rules, type-aware, on TypeScript 7 (which typescript-eslint does not support); `tests/` and `scripts/` are exempt from the truthiness rule only. Live: `npm run smoke` with `HORNO_URL`, `HORNO_COLLECT_KEY`, `HORNO_SERVER_KEY`.

## State

- **Tests:** 37, all passing. Coverage 99.8% of lines, 95.5% of branches (`dist/types.js`, type-only, excluded). The floor in `coverage:check` (99, 95, 100) is the measured figure, enforced by CI.
- **Live check passed against a local Horno on 2026-12-18:** events and identify with a collect-only key; that key refused on lists; subscribe, of, unsubscribe and counts; a message; one customer row in the end.
- **UNVERIFIED:**
  - in a real browser: keepalive on page hide, `localStorage`, CORS from another origin. Tested with a stand-in page, and CORS headers checked by Horno's `tests/lists.ts`.
  - `usePageView`'s effect: React rendered on the server only.
  - the `beforeExit` flush on Node.
- CI: kheona-skill shared workflows at v2.21.1 (`.github/workflows/kskill-*.yml`, generated: do not edit).
  - The secret `CLAUDE_CODE_OAUTH_TOKEN` must be set on the repository by a person, for the review jobs.
  - GitHub Free: no branch protection on a private repository, so the gate is advisory.
- `npm audit`: 0 in the library; 4 moderate in dev tools (glob and minimatch under c8), for Renovate.

## Open

- "Notify the forks" fails on each push to `main` until the token broker lists this repository (tracked in the organisation's infra repository). No fork exists, so nothing is lost meanwhile.
- Renamed from horno-js on 2026-12-18 (repository `horno-sdk-js`, npm name `horno-sdk`), after 0.1.0 was tagged `horno-js-v0.1.0`. `last-release-sha` in `release-please-config.json` points release-please at that release, since the new tags read `horno-sdk-v…`: remove it once 0.2.0 is out.
- Naming across stacks: `<product>-sdk-<platform>` (`horno-sdk-js`, `horno-sdk-flutter`).

- iOS, Android and Flutter libraries (proposed in Horno's notes).
- An event plan in Horno: names, properties, owners.
- Rate limits on Horno's collect endpoints, with the hosting (tracked in the organisation's infra repository).
