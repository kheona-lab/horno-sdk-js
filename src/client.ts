import { listOf, number, read, text, textOrNull, texts } from './check.js';
import { fingerprint, uuid } from './ids.js';
import { browserStore } from './store.js';
import { call, HornoError, type Line } from './transport.js';
import type { Consent, FlushResult, ListChange, ListCount, ListLeave, ListsOf, MessageIn, Options, Properties, Store, Who } from './types.js';

/** What waits to be sent, in the order it happened. */
type Item = { kind: 'event'; body: EventBody } | { kind: 'identify'; body: IdentifyBody };
interface EventBody extends Who {
  id: string;
  name: string;
  properties: Properties;
  occurredAt: string;
  deviceId?: string;
}
interface IdentifyBody extends Who {
  name?: string;
  deviceId?: string;
}

const BATCH = 100; // events per request: Horno takes up to 1000, but a page being closed may send at most 64 kB
const LONGEST_WAIT = 60_000; // the longest pause between two tries while Horno cannot be reached
const NAME = 200; // the longest event name Horno keeps readable

interface NodeProcess {
  once?: (event: string, fn: () => void) => void;
}
/** Clients of this process, flushed once when Node has nothing left to do. */
const open = new Set<Horno>();
let watching = false;

/**
 * Sends a product's activity to Horno: who its customers are, what they do, which lists they are on.
 *
 * The same class runs in a browser and on a server. In a browser it gives each device an anonymous id, keeps events
 * across pages and while offline, and sends what waits when the page is hidden. On a server, name the customer in each
 * call and `await shutdown()` before the process ends.
 */
export class Horno {
  readonly lists: {
    /** Puts a customer on lists, creating the customer and the lists as needed. Needs a key that can write: from a server. */
    subscribe(o: Who & { lists: string | string[]; name?: string }): Promise<ListChange>;
    /** Takes a customer off lists. An unknown customer or list is not an error. Needs a key that can write. */
    unsubscribe(o: Who & { lists: string | string[] }): Promise<ListLeave>;
    /** The lists one customer is on. Needs a key that can read. */
    of(o: Who): Promise<ListsOf>;
    /** Every list, with how many customers are on it. Needs a key that can read. */
    all(): Promise<ListCount[]>;
  };
  readonly messages: {
    /** Records a message sent to or received from a customer: an email, an SMS, a support reply. Horno sends nothing. */
    record(m: MessageIn): Promise<{ id: string }>;
  };
  readonly forms: {
    /** The link to one of Horno's public forms that answers as this customer. Needs a key that can write. */
    link(o: Who & { form: string }): Promise<{ url: string }>;
  };

  readonly #line: Line;
  readonly #o: Required<Pick<Options, 'flushAt' | 'maxQueue' | 'now' | 'onError'>>;
  readonly #store: Store | null;
  readonly #prefix: string;
  #queue: Item[] = [];
  #who: Who = {};
  #device: string | undefined;
  #consent: Consent;
  #timer: ReturnType<typeof setInterval> | undefined;
  #sending: Promise<FlushResult> | null = null;
  #retryAt = 0;
  #failures = 0;
  readonly #hide = () => {
    if (globalThis.document.visibilityState === 'hidden') void this.flush({ keepalive: true });
  };

  constructor(options: Options) {
    if (typeof options.key !== 'string' || !options.key.trim()) throw new HornoError('Give the key made in Horno, workspace settings, Connections', null, false);
    if (typeof options.url !== 'string' || !/^https?:\/\/[^/\s]+/i.test(options.url)) throw new HornoError('Give where Horno is, such as https://horno.example.com', null, false);
    const browser = typeof window !== 'undefined' && typeof document !== 'undefined';
    const f = options.fetch ?? globalThis.fetch;
    if (typeof f !== 'function') throw new HornoError('This runtime has no fetch: pass one in the options', null, false);
    this.#line = { url: options.url.replace(/\/+$/, ''), key: options.key.trim(), fetch: f.bind(globalThis), browser };
    this.#o = {
      flushAt: Math.max(1, options.flushAt ?? 20),
      maxQueue: Math.max(1, options.maxQueue ?? 1000),
      now: options.now ?? Date.now,
      onError: options.onError ?? ((e: Error) => console.warn(`horno-sdk-js: ${e.message}`)),
    };
    this.#store = options.storage === false ? null : (options.storage ?? (browser ? browserStore() : null));
    this.#prefix = `horno:${fingerprint(this.#line.url + this.#line.key)}:`;
    this.#consent = options.consent ?? 'granted';
    if (this.#consent === 'granted') this.#load();
    if (browser && !this.#device) this.#device = uuid();
    this.#save();

    const every = options.flushInterval ?? 5000;
    if (every > 0) {
      this.#timer = setInterval(() => void this.flush(), every);
      (this.#timer as { unref?: () => void }).unref?.(); // why: Node's timers have unref; a browser's id is a number
    }
    if (browser) {
      document.addEventListener('visibilitychange', this.#hide);
    } else {
      open.add(this);
      const p = (globalThis as { process?: NodeProcess }).process;
      if (!watching && typeof p?.once === 'function') {
        watching = true;
        p.once('beforeExit', () => {
          watching = false;
          void Promise.all([...open].map((h) => h.flush()));
        });
      }
    }

    this.lists = {
      subscribe: async (o) =>
        read<ListChange>(
          await this.#call('/api/v1/lists/subscribe', { ...this.#named(o), lists: o.lists, ...(o.name !== undefined && { name: o.name }) }),
          { recordId: text, lists: texts, joined: texts },
          'a subscription',
        ),
      unsubscribe: async (o) =>
        read<ListLeave>(await this.#call('/api/v1/lists/unsubscribe', { ...this.#named(o), lists: o.lists }), { recordId: textOrNull, lists: texts, left: texts }, 'an unsubscription'),
      of: async (o) => read<ListsOf>(await this.#call('/api/v1/lists/of', this.#named(o)), { recordId: textOrNull, lists: texts }, "a customer's lists"),
      all: async () => read<{ lists: ListCount[] }>(await this.#call('/api/v1/lists'), { lists: listOf({ name: text, customers: number }) }, 'the lists').lists,
    };
    this.messages = {
      record: async (m) => {
        const { occurredAt, ...rest } = m;
        const body = { ...rest, id: m.id ?? uuid(), ...(occurredAt !== undefined && { occurredAt: new Date(occurredAt).toISOString() }) };
        return read<{ id: string }>(await this.#call('/api/v1/messages', body), { id: text }, 'a message');
      },
    };
    this.forms = {
      link: async (o) => read<{ url: string }>(await this.#call('/api/v1/form-links', { ...this.#named(o), form: o.form }), { url: text }, 'a form link'),
    };
  }

  /** Events and identifications waiting to be sent. */
  get queued(): number {
    return this.#queue.length;
  }

  /** This device's anonymous id, in a browser; undefined on a server. */
  get deviceId(): string | undefined {
    return this.#device;
  }

  /**
   * Says who is using the product: call it when someone signs in or signs up. In a browser it is remembered, and the
   * device's earlier activity joins theirs in Horno. On a server, it applies to this call only.
   */
  identify(who: Who & { name?: string }): void {
    if (this.#consent === 'denied') return;
    const known = this.#named(who);
    if (!known.userId && !known.email && !known.phone) return this.#o.onError(new HornoError('identify needs a userId, email or phone', null, false));
    if (this.#line.browser) this.#who = { ...this.#who, ...known };
    this.#push({ kind: 'identify', body: { ...known, ...(who.name !== undefined && { name: who.name }), ...(this.#device !== undefined && { deviceId: this.#device }) } });
  }

  /**
   * Records that something happened. On a server, say who it was about in `o`; in a browser it is the person identified,
   * or this device until then. `o.at` dates it in the past; `o.id` makes sending it twice keep one.
   */
  track(name: string, properties: Properties = {}, o: Who & { at?: Date | string; id?: string } = {}): void {
    if (this.#consent === 'denied') return;
    if (typeof name !== 'string' || !name.trim() || name.length > NAME) return this.#o.onError(new HornoError(`An event needs a name of 1 to ${NAME} characters`, null, false));
    const given = this.#named(o);
    const who = given.userId || given.email || given.phone ? given : this.#who;
    if (!who.userId && !who.email && !who.phone && !this.#device)
      return this.#o.onError(new HornoError(`"${name}" was not sent: on a server, name the customer (userId, email or phone)`, null, false));
    const at = o.at === undefined ? new Date(this.#o.now()) : new Date(o.at);
    if (Number.isNaN(at.getTime())) return this.#o.onError(new HornoError(`"${name}" was not sent: its date cannot be read`, null, false));
    this.#push({ kind: 'event', body: { id: o.id ?? uuid(), name: name.trim(), properties, occurredAt: at.toISOString(), ...who, ...(this.#device !== undefined && { deviceId: this.#device }) } });
  }

  /** Records a page view, with the page's path and title in a browser. */
  page(properties: Properties = {}): void {
    const l = this.#line.browser ? { path: location.pathname, title: document.title, ...(document.referrer && { referrer: document.referrer }) } : {};
    this.track('Viewed a page', { ...l, ...properties });
  }

  /** Records the person's answer to a consent question. See `Consent`. */
  consent(state: Consent): void {
    this.#consent = state;
    if (state === 'denied') {
      this.#queue = [];
      this.#who = {};
      this.#device = this.#line.browser ? uuid() : undefined; // a new one, never written down, so nothing links before and after
      for (const k of ['queue', 'who', 'device']) this.#store?.remove(this.#prefix + k);
    } else if (state === 'granted') {
      this.#save();
      void this.flush();
    }
  }

  /** Forgets who is signed in, and gives this device a new anonymous id: call it when someone signs out. */
  reset(): void {
    this.#who = {};
    if (this.#line.browser) this.#device = uuid();
    this.#save();
  }

  /**
   * Sends what waits. Resolves when Horno has answered; never rejects. What Horno could not take for a reason that may
   * pass (unreachable, busy) stays for a later try, after a pause that grows to a minute.
   */
  async flush(o: { keepalive?: boolean } = {}): Promise<FlushResult> {
    while (this.#sending) {
      const first = await this.#sending; // another flush is under way: one at a time, or the same events would leave twice
      if (this.#queue.length === 0) return first;
    }
    this.#sending = this.#send(o.keepalive === true);
    try {
      return await this.#sending;
    } finally {
      this.#sending = null;
    }
  }

  /** Stops the timer and sends what waits. Call it before a server process ends. */
  async shutdown(): Promise<FlushResult> {
    if (this.#timer !== undefined) clearInterval(this.#timer);
    this.#timer = undefined;
    if (this.#line.browser) document.removeEventListener('visibilitychange', this.#hide);
    open.delete(this);
    this.#retryAt = 0;
    return this.flush();
  }

  async #send(keepalive: boolean): Promise<FlushResult> {
    const done: FlushResult = { sent: 0, failed: 0 };
    if (this.#consent !== 'granted' || (!keepalive && this.#o.now() < this.#retryAt)) return done;
    while (this.#queue.length > 0) {
      const head = this.#queue[0];
      if (!head) break;
      const stop = this.#queue.findIndex((x) => x.kind !== 'event');
      const take = head.kind === 'identify' ? [head] : this.#queue.slice(0, Math.min(BATCH, stop === -1 ? BATCH : stop));
      try {
        if (head.kind === 'identify') read(await call(this.#line, '/api/v1/identify', head.body, { keepalive }), { recordId: text }, 'an identification');
        else read(await call(this.#line, '/api/v1/events', { events: take.map((x) => x.body) }, { keepalive }), { accepted: number }, 'the events');
        done.sent += take.length;
        this.#failures = 0;
        this.#retryAt = 0;
      } catch (e) {
        const err = e instanceof HornoError ? e : new HornoError(String(e), null, true);
        if (err.retryable) {
          this.#failures++;
          this.#retryAt = this.#o.now() + Math.min(LONGEST_WAIT, 1000 * 2 ** (this.#failures - 1));
          return done;
        }
        done.failed += take.length;
        this.#o.onError(new HornoError(`${take.length} ${take.length > 1 ? 'items were' : 'item was'} refused and dropped: ${err.message}`, err.status, false));
      }
      this.#queue = this.#queue.slice(take.length);
      this.#save();
    }
    return done;
  }

  #push(item: Item): void {
    this.#queue.push(item);
    if (this.#queue.length > this.#o.maxQueue) {
      const over = this.#queue.length - this.#o.maxQueue;
      this.#queue = this.#queue.slice(over);
      this.#o.onError(new HornoError(`Horno could not be reached for a while: the ${over} oldest ${over > 1 ? 'items were' : 'item was'} dropped`, null, false));
    }
    this.#save();
    if (this.#queue.length >= this.#o.flushAt) void this.flush();
  }

  /** Only the identifiers given, trimmed; never an empty one. */
  #named(w: Who): Who {
    const one = (x: unknown) => (typeof x === 'string' && x.trim() ? x.trim() : undefined);
    const userId = one(w.userId),
      email = one(w.email),
      phone = one(w.phone);
    return { ...(userId !== undefined && { userId }), ...(email !== undefined && { email }), ...(phone !== undefined && { phone }) };
  }

  async #call(path: string, body?: unknown): Promise<unknown> {
    return call(this.#line, path, body);
  }

  /** Nothing is written to the device before consent is granted. */
  #save(): void {
    if (this.#consent !== 'granted' || !this.#store) return;
    this.#store.set(this.#prefix + 'queue', JSON.stringify(this.#queue));
    this.#store.set(this.#prefix + 'who', JSON.stringify(this.#who));
    if (this.#device !== undefined) this.#store.set(this.#prefix + 'device', this.#device);
  }

  #load(): void {
    if (!this.#store) return;
    const parse = (k: string): unknown => {
      try {
        return JSON.parse(this.#store?.get(this.#prefix + k) ?? 'null');
      } catch {
        return null;
      }
    };
    const q = parse('queue'),
      w = parse('who');
    if (Array.isArray(q)) this.#queue = q.filter(isItem);
    if (typeof w === 'object' && w !== null) this.#who = this.#named(w);
    this.#device = this.#store.get(this.#prefix + 'device') ?? undefined;
  }
}

/** A waiting item read back from the device, which anything on the page could have changed. */
function isItem(x: unknown): x is Item {
  if (typeof x !== 'object' || x === null || !('kind' in x) || !('body' in x) || typeof x.body !== 'object' || x.body === null) return false;
  return x.kind === 'identify' || (x.kind === 'event' && 'id' in x.body && 'name' in x.body && typeof x.body.id === 'string' && typeof x.body.name === 'string');
}
