import js from '@eslint/js';
import globals from 'globals';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  { ignores: ['dist', 'dev-dist', 'coverage', 'node_modules', 'playwright-report', 'test-results'] },
  {
    extends: [js.configs.recommended, ...tseslint.configs.recommended],
    files: ['**/*.ts'],
    languageOptions: {
      ecmaVersion: 2022,
      globals: globals.browser,
    },
    rules: {
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],
    },
  },
  {
    files: ['src/game/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: [
                'three',
                'three/*',
                'idb-keyval',
                '../render/*',
                '../engine/*',
                '../main',
              ],
              message:
                'src/game/ must remain 100% pure headless TypeScript with zero Three.js, DOM, persistence, or engine imports.',
            },
          ],
        },
      ],
      'no-restricted-globals': [
        'error',
        { name: 'window', message: 'DOM/window globals are forbidden in src/game/.' },
        { name: 'document', message: 'DOM/document globals are forbidden in src/game/.' },
        { name: 'navigator', message: 'navigator is forbidden in src/game/.' },
        { name: 'indexedDB', message: 'indexedDB is forbidden in src/game/.' },
        { name: 'localStorage', message: 'localStorage is forbidden in src/game/.' },
        { name: 'AudioContext', message: 'Web Audio is forbidden in src/game/.' },
        { name: 'requestAnimationFrame', message: 'RAF is forbidden in src/game/.' },
        { name: 'performance', message: 'performance clock is forbidden in src/game/.' },
      ],
    },
  },
);
