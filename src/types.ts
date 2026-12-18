/** Who an event or a change is about. Give the strongest you have: a user id beats an email, an email beats a phone. */
export interface Who {
  userId?: string;
  email?: string;
  phone?: string;
}

/** Free properties of an event: numbers, words, booleans, dates as ISO text, small objects. Sent as JSON. */
export type Properties = Record<string, unknown>;

/**
 * Whether this person agreed to be counted. `pending`: events wait in memory only, nothing is written to the device and
 * nothing is sent; `granted`: they are kept and sent; `denied`: nothing is kept or sent, and what waited is dropped.
 */
export type Consent = 'granted' | 'pending' | 'denied';

/** Where waiting events are kept between pages and visits. `localStorage` in a browser; nothing on a server. */
export interface Store {
  get(key: string): string | null;
  set(key: string, value: string): void;
  remove(key: string): void;
}

export interface Options {
  /** A key from Horno's workspace settings, Connections. In a website or an app: a "Collect only" key, which reads nothing. */
  key: string;
  /** Where Horno is, e.g. `https://horno.example.com`. */
  url: string;
  /** Default `granted`. A site that asks first starts with `pending`, then calls `consent()`. */
  consent?: Consent;
  /** Send as soon as this many events wait. Default 20. */
  flushAt?: number;
  /** Send what waits at least this often, in milliseconds. Default 5000; 0 turns the timer off. */
  flushInterval?: number;
  /** The most events kept while Horno cannot be reached; the oldest go first. Default 1000. */
  maxQueue?: number;
  /** Where waiting events are kept. Default: `localStorage` in a browser, nowhere on a server. `false`: memory only. */
  storage?: Store | false;
  /** The `fetch` to use. Default: the global one. */
  fetch?: typeof fetch;
  /** Told of every failure the library handles itself (a batch refused, events dropped). Default: a console warning. */
  onError?: (error: Error) => void;
  /** The clock, for tests. Default `Date.now`. */
  now?: () => number;
}

export interface FlushResult {
  /** Events and identifications Horno accepted. */
  sent: number;
  /** Refused by Horno and dropped: see `onError`. Items kept for a later try are in neither. */
  failed: number;
}

export interface ListChange {
  recordId: string;
  lists: string[];
  joined: string[];
}
export interface ListLeave {
  recordId: string | null;
  lists: string[];
  left: string[];
}
export interface ListsOf {
  recordId: string | null;
  lists: string[];
}
export interface ListCount {
  name: string;
  customers: number;
}

export interface MessageIn extends Who {
  /** Your own id for it: sending the same message twice keeps one. Default: a new one. */
  id?: string;
  direction: 'in' | 'out';
  /** `email`, `sms`, `push`, `chat`, `invoice`... */
  channel: string;
  subject?: string;
  body: string;
  occurredAt?: Date | string;
  /** The support conversation (a row of a conversations table) it belongs to. */
  conversationId?: string;
}
