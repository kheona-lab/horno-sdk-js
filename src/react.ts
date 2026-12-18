// React: one client for the whole app, reached from any component. Create the client once, outside components, so that a
// page rendered on the server does not make one per request.
import { createContext, createElement, useContext, useEffect, type ReactNode } from 'react';
import type { Horno } from './client.js';
import type { Properties } from './types.js';

const Context = createContext<Horno | null>(null);

export function HornoProvider({ client, children }: { client: Horno; children?: ReactNode }): ReactNode {
  return createElement(Context.Provider, { value: client }, children);
}

/** The client given to the nearest HornoProvider. */
export function useHorno(): Horno {
  const h = useContext(Context);
  if (!h) throw new Error('useHorno needs a <HornoProvider client={horno}> above it');
  return h;
}

/** Records a page view each time `path` changes: give it the router's current path. Runs in the browser only. */
export function usePageView(path: string, properties?: Properties): void {
  const h = useHorno();
  const extra = JSON.stringify(properties ?? {});
  useEffect(() => {
    h.page({ path, ...(JSON.parse(extra) as Properties) }); // why: `extra` is this hook's own JSON of a Properties object
  }, [h, path, extra]);
}
