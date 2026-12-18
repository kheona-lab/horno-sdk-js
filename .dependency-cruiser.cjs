// dependency-cruiser (K3.12): kheona-skill's shared rules, plus this library's one layering rule.
/** @type {import('dependency-cruiser').IConfiguration} */
module.exports = {
  extends: './node_modules/kheona-skill/.github/config/kskill-dependency-cruiser.cjs',
  forbidden: [
    {
      name: 'react-only-in-its-entry',
      comment: 'React is an optional peer: only src/react.ts may import it, so the main entry runs without it.',
      severity: 'error',
      from: { path: '^src/', pathNot: '^src/react\\.ts$' },
      to: { path: '^react($|/)|node_modules/react/' },
    },
    {
      name: 'core-never-imports-react-entry',
      severity: 'error',
      from: { path: '^src/', pathNot: '^src/react\\.ts$' },
      to: { path: '^src/react\\.ts$' },
    },
  ],
};
