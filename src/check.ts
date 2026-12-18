import { HornoError } from './transport.js';

/** Checks of one value of an answer. */
type Check = (v: unknown) => boolean;
export const text: Check = (v) => typeof v === 'string';
export const number: Check = (v) => typeof v === 'number' && Number.isFinite(v);
export const textOrNull: Check = (v) => v === null || typeof v === 'string';
export const texts: Check = (v) => Array.isArray(v) && v.every((x) => typeof x === 'string');
export const listOf =
  (spec: Record<string, Check>): Check =>
  (v) =>
    Array.isArray(v) && v.every((x) => fits(x, spec));

const fits = (x: unknown, spec: Record<string, Check>): x is Record<string, unknown> =>
  typeof x === 'object' && x !== null && !Array.isArray(x) && Object.entries(spec).every(([k, ok]) => ok((x as Record<string, unknown>)[k])); // why: x is a non-null object, read key by key

/** Horno's answer, checked against what this library relies on (kheona K3.11): never trusted as it comes. */
export function read<T>(x: unknown, spec: Record<string, Check>, what: string): T {
  if (!fits(x, spec)) throw new HornoError(`Horno answered ${what} in a form this version of horno-sdk-js does not know`, null, false);
  return x as T; // why: every field T names was checked by `fits` just above
}
