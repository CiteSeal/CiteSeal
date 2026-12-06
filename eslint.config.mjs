import Module from 'node:module';
import js from '@eslint/js';
import prettier from 'eslint-config-prettier';
import reactHooks from 'eslint-plugin-react-hooks';
import globals from 'globals';

// typescript-eslint parses with TypeScript's JavaScript API, which TypeScript 7 no longer ships. The repo
// compiles with 7, so 6 is installed beside it as `typescript-6` and the linter's `require('typescript')` is
// sent there. Remove this, the alias and the override in package.json once typescript-eslint supports 7.
const resolveFilename = Module._resolveFilename;
Module._resolveFilename = function (request, ...rest) {
  return resolveFilename.call(this, request === 'typescript' ? 'typescript-6' : request, ...rest);
};
const { default: tseslint } = await import('typescript-eslint');

export default tseslint.config(
  {
    ignores: [
      '**/node_modules/',
      '**/dist/',
      'out/',
      'build/',
      'site/',
      'docs/',
      '.demo-video/',
      '.screens/',
      '.impeccable/',
      '.claude/',
      'scripts/screens/.film-tmp.mjs',
    ],
  },
  js.configs.recommended,
  tseslint.configs.recommended,
  {
    rules: {
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrors: 'none' },
      ],
      // File names and extracted text are cleaned of control characters on purpose.
      'no-control-regex': 'off',
      // typescript-eslint's recommended set turns this off because tsc reports it, but tsc misses a key written
      // twice in a literal that also spreads something in, so it is asked for here.
      'no-dupe-keys': 'error',
    },
  },
  {
    // CommonJS files are loaded with `node -r`, where `require` is the only way in.
    files: ['**/*.cjs'],
    rules: { '@typescript-eslint/no-require-imports': 'off' },
  },
  {
    files: ['src/main/**', 'src/preload/**', 'server/**', 'scripts/**', 'tests/**', '*.{js,mjs,ts,mts}'],
    languageOptions: { globals: globals.node },
  },
  {
    // The scripts drive a browser and pass it functions to run in the page.
    files: ['src/renderer/**', 'tests/**', 'scripts/**'],
    languageOptions: { globals: globals.browser },
  },
  {
    // The two classic hook rules only: the rest of the plugin's recommended set checks code for the React
    // Compiler, which this app does not use, and rejects patterns it relies on (a ref kept current in render).
    files: ['src/renderer/**/*.{ts,tsx}'],
    plugins: { 'react-hooks': reactHooks },
    rules: {
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': ['warn', { additionalHooks: '^useLiveEffect$' }],
    },
  },
  prettier,
);
