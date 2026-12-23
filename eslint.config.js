import js from '@eslint/js';
import reactHooks from 'eslint-plugin-react-hooks';
import reactRefresh from 'eslint-plugin-react-refresh';
import { defineConfig, globalIgnores } from 'eslint/config';
import globals from 'globals';
import tseslint from 'typescript-eslint';

const noDexie = {
  group: ['dexie', 'dexie-react-hooks', '@/data/*', '!@/data/index'],
  message: 'Данные только через репозитории: импортируй из "@/data".',
};
const noPlatformInternals = {
  group: ['electron', '@capacitor/*', '@/platform/*'],
  message: 'Возможности платформы только через "@/platform".',
};

export default defineConfig(
  globalIgnores([
    '.worktrees/**',
    'dist/**',
    'dist-electron/**',
    'release/**',
    'ios/**',
    'test-results/**',
    'playwright-report/**',
    'coverage/**',
  ]),
  {
    files: ['**/*.{ts,tsx}'],
    extends: [js.configs.recommended, tseslint.configs.recommendedTypeChecked],
    languageOptions: {
      globals: { ...globals.browser },
      parserOptions: {
        project: ['./tsconfig.app.json', './tsconfig.node.json'],
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/consistent-type-imports': 'error',
      '@typescript-eslint/no-misused-promises': ['error', { checksVoidReturn: { attributes: false } }],
      'no-console': ['error', { allow: ['error', 'warn'] }],
    },
  },
  {
    files: ['src/**/*.{ts,tsx}'],
    extends: [reactHooks.configs.flat.recommended, reactRefresh.configs.vite],
  },
  {
    files: ['src/features/**/*.{ts,tsx}', 'src/app/**/*.{ts,tsx}', 'src/design/**/*.{ts,tsx}'],
    rules: { 'no-restricted-imports': ['error', { patterns: [noDexie, noPlatformInternals] }] },
  },
  {
    // Раздел не лезет внутрь другого раздела: внутри своего пути относительные, к чужому только "@/features/<имя>".
    files: ['src/features/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            noDexie,
            noPlatformInternals,
            { group: ['@/features/*/*'], message: 'Импортируй раздел через его index.ts.' },
            { group: ['../../*'], message: 'Выход из раздела только через алиас "@/".' },
          ],
        },
      ],
    },
  },
  {
    files: ['**/*.test.{ts,tsx}', 'src/test/**'],
    rules: { 'no-restricted-imports': 'off' },
  },
  {
    files: ['scripts/**/*.{js,mjs}', '*.js'],
    extends: [js.configs.recommended],
    languageOptions: { globals: { ...globals.node, ...globals.serviceworker } },
    rules: { 'no-console': 'off' },
  },
);
