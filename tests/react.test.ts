import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { Horno } from '../dist/index.js';
import { HornoProvider, useHorno, usePageView } from '../dist/react.js';
import { fakeHorno } from './fake.ts';

describe('React', () => {
  const horno = new Horno({ key: 'k', url: 'https://horno.example', fetch: fakeHorno().fetch, flushInterval: 0 });

  it('gives every component the one client', () => {
    let seen: Horno | null = null;
    const Child = () => {
      seen = useHorno();
      usePageView('/pricing', { plan: 'team' }); // an effect: runs in a browser, not while rendering on the server
      return createElement('p', null, 'hi');
    };
    assert.equal(renderToString(createElement(HornoProvider, { client: horno }, createElement(Child))), '<p>hi</p>');
    assert.equal(seen, horno);
    assert.equal(horno.queued, 0, 'no page view counted on the server');
  });

  it('says what is missing when no provider is above', () => {
    const Lost = () => {
      useHorno();
      return null;
    };
    assert.throws(() => renderToString(createElement(Lost)), /HornoProvider/);
  });
});
