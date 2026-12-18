// knip (K3.7): kheona-skill's shared options (tests import ../dist, mapped back to src), plus this library's files.
// The entry points are package.json `exports`, the tests and the live check.
import base from 'kheona-skill/knip';

export default {
  ...base,
  entry: ['tests/**/*.ts', 'scripts/*.mjs'],
  project: ['src/**/*.ts', 'tests/**/*.ts', 'scripts/*.mjs'],
};
