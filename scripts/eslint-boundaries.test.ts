import { ESLint } from 'eslint';
import { expect, it, vi } from 'vitest';

// Первый разбор загружает всю конфигурацию ESLint: на занятом компьютере это десятки секунд.
vi.setConfig({ testTimeout: 60_000 });

/** Настоящая конфигурация проекта, но только правило границ: остальные требуют файл в tsconfig. */
const eslint = new ESLint({
  overrideConfig: { files: ['**/*.{ts,tsx}'], languageOptions: { parserOptions: { project: null } } },
  ruleFilter: ({ ruleId }) => ruleId === 'orbita/boundaries',
});

async function problems(filePath: string, code: string): Promise<number> {
  const [result] = await eslint.lintText(code, { filePath });
  const messages = result?.messages ?? [];
  expect(messages.filter((message) => message.fatal)).toEqual([]);
  return messages.filter(({ ruleId }) => ruleId === 'orbita/boundaries').length;
}

const week = 'src/features/week/Example.tsx';

it.each([
  ['соседний раздел относительным путём', week, `import x from '../notes/NotesPage';`],
  ['соседний раздел через src', week, `import x from '../../features/notes/NotesPage';`],
  ['соседний раздел через алиас', week, `import x from '@/features/notes/NotesPage';`],
  ['динамический импорт', week, `const x = () => import('../notes/NotesPage');`],
  ['динамический импорт через алиас', week, `const x = () => import('@/features/notes/NotesPage');`],
  ['импорт с вычисляемым путём', week, `const n = 'x'; const x = () => import('../notes/' + n);`],
  ['повторный экспорт', week, `export { x } from '../notes/NotesPage';`],
  ['store из данных', week, `import { store } from '@/data'; void store.db.notes;`],
  ['store под другим именем', week, `import { store as repos } from '@/data';`],
  ['весь модуль данных', week, `import * as data from '@/data'; void data.store.db;`],
  ['весь модуль данных динамически', week, `const x = async () => (await import('@/data')).store.db;`],
  ['внутренности данных', week, `import { createDatabase } from '../../data/db';`],
  ['Dexie', week, `import Dexie from 'dexie';`],
  ['Dexie динамически', week, `const x = () => import('dexie');`],
  ['Electron', week, `import { shell } from 'electron';`],
  ['внутренности платформы', week, `import { webPlatform } from '@/platform/web';`],
  ['синхронизация', week, `import { syncModule } from '@/sync';`],
  ['planner из чужого раздела', 'src/features/notes/Example.tsx', `import { x } from '@/features/planner/x';`],
  ['planner из оболочки через store', 'src/app/Example.tsx', `import { store } from '@/data';`],
  ['выход из src', week, `import x from '../../../electron/window';`],
])('ловит: %s', async (_name, file, code) => {
  expect(await problems(file, code)).toBeGreaterThan(0);
});

it.each([
  ['свои файлы', 'src/features/week/grid/Example.tsx', `import x from '../WeekPage'; const y = () => import('./y');`],
  ['данные', week, `import { repos, useLive, type Task } from '@/data';`],
  ['дизайн и платформа', week, `import { Card } from '@/design'; import { getPlatform } from '@/platform';`],
  ['другой раздел через index', week, `import { notesFeature } from '@/features/notes';`],
  ['planner из today', 'src/features/today/Example.tsx', `import { x } from '@/features/planner/schedule';`],
  ['planner из goals относительным путём', 'src/features/goals/Example.tsx', `import { x } from '../planner/x';`],
  ['planner из чужого раздела через index', 'src/features/notes/Example.tsx', `import { x } from '@/features/planner';`],
  ['store в синхронизации', 'src/sync/Example.ts', `import { store } from '@/data'; void store.db.syncState;`],
])('пропускает: %s', async (_name, file, code) => {
  expect(await problems(file, code)).toBe(0);
});
