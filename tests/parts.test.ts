import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import { fingerprint, uuid } from '../dist/ids.js';
import { read, text } from '../dist/check.js';
import { client, HornoError } from '../dist/transport.js';

describe('ids', () => {
  it('are UUIDs, built by hand where the page has no randomUUID (plain http)', () => {
    const own = Object.getOwnPropertyDescriptor(globalThis.crypto, 'randomUUID');
    Object.defineProperty(globalThis.crypto, 'randomUUID', { value: undefined, configurable: true });
    try {
      const ids = new Set(Array.from({ length: 200 }, () => uuid()));
      assert.equal(ids.size, 200);
      for (const id of ids) assert.match(id, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    } finally {
      if (own) Object.defineProperty(globalThis.crypto, 'randomUUID', own);
      else delete (globalThis.crypto as unknown as Record<string, unknown>).randomUUID;
    }
    assert.match(uuid(), /^[0-9a-f-]{36}$/);
  });

  it('keeps two workspaces apart in one browser', () => {
    assert.equal(fingerprint('https://a.example' + 'k1'), fingerprint('https://a.example' + 'k1'));
    assert.notEqual(fingerprint('https://a.example' + 'k1'), fingerprint('https://a.example' + 'k2'));
    assert.match(fingerprint(''), /^[0-9a-f]{8}$/);
  });
});

describe('answers', () => {
  it('are checked, never trusted as they come', () => {
    assert.deepEqual(read({ id: 'x', more: 1 }, { id: text }, 'a thing'), { id: 'x', more: 1 });
    for (const bad of [null, [], 'x', { id: 1 }])
      assert.throws(
        () => read(bad, { id: text }, 'a thing'),
        (e: HornoError) => e.status === null && !e.retryable,
      );
  });
});

describe('the name the library gives itself', () => {
  it('says the runtime, never a person', () => {
    assert.match(client(false), /^horno-sdk-js\/\S+ \(node v\d+/);
    assert.match(client(true), /^horno-sdk-js\/\S+ \(browser\)$/);
    const p = globalThis.process;
    Object.defineProperty(globalThis, 'process', { value: undefined, configurable: true, writable: true });
    try {
      assert.match(client(false), /\(server\)$/);
    } finally {
      Object.defineProperty(globalThis, 'process', { value: p, configurable: true, writable: true });
    }
  });
});
