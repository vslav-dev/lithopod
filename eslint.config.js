// @ts-check
import js from '@eslint/js';
import { defineConfig } from 'eslint/config';
import globals from 'globals';
import tseslint from 'typescript-eslint';

const PARENT_IMPORTS = { group: ['../*'], message: 'Use the @/ alias instead of a parent-relative import.' };

export default defineConfig(
  { ignores: ['demos/', 'dist/', 'node_modules/', 'eslint.config.js'] },
  {
    files: ['**/*.ts'],
    extends: [js.configs.recommended, ...tseslint.configs.recommendedTypeChecked],
    languageOptions: {
      globals: globals.browser,
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
    rules: {
      'no-restricted-imports': ['error', { patterns: [PARENT_IMPORTS] }],
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
    },
  },
  {
    // The planet and the robot must stay headless: tests dig and walk in Node.
    files: ['src/config/**/*.ts', 'src/world/**/*.ts', 'src/robot/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            PARENT_IMPORTS,
            { group: ['@/view/*', '@/app/*'], message: 'The planet and the robot must not depend on the browser.' },
          ],
        },
      ],
    },
  },
);
