import type { Store } from './types.js';

/** Kept in memory only: lost when the page or the process ends. */
export function memoryStore(): Store {
  const m = new Map<string, string>();
  return { get: (k) => m.get(k) ?? null, set: (k, v) => void m.set(k, v), remove: (k) => void m.delete(k) };
}

/**
 * The browser's `localStorage`, or memory when it cannot be used (disabled, full, a private window). A failure to write is
 * not an error the page should see: events then live as long as the page.
 */
export function browserStore(): Store {
  const memory = memoryStore();
  let local: Storage;
  try {
    local = globalThis.localStorage;
    local.setItem('horno:probe', '1');
    local.removeItem('horno:probe');
  } catch {
    return memory;
  }
  return {
    get: (k) => {
      try {
        return local.getItem(k);
      } catch {
        return memory.get(k);
      }
    },
    set: (k, v) => {
      try {
        local.setItem(k, v);
      } catch {
        memory.set(k, v);
      }
    },
    remove: (k) => {
      try {
        local.removeItem(k);
      } catch {
        memory.remove(k);
      }
    },
  };
}
