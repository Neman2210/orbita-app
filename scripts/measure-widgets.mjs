import { mkdtempSync, rmSync } from 'node:fs';
import { cpus, tmpdir } from 'node:os';
import { join } from 'node:path';
import { _electron } from '@playwright/test';

/**
 * Память и процессор виджетов в покое, около минуты: `node scripts/measure-widgets.mjs <картинка вместо обоев>`.
 * Нужна свежая сборка. Окна невидимые, профиль временный, обои владельца не читаются.
 * Процессор считается в процентах одного ядра, память это личные байты процессов.
 */
const [picture] = process.argv.slice(2);
if (!picture) throw new Error('Укажи картинку');
const kinds = [
  ['campus-lesson', 'S'],
  ['campus-schedule', 'L'],
  ['today-plan', 'L'],
  ['today-top3', 'M'],
  ['campus-tasks', 'M'],
  ['goals-habits', 'S'],
  ['launcher-quick', 'S'],
];
const profile = mkdtempSync(join(tmpdir(), 'orbita-measure-'));
const app = await _electron.launch({
  args: ['--host-resolver-rules=MAP *.example.edu ~NOTFOUND', '.'],
  env: { ...process.env, ORBITA_USER_DATA: profile, ORBITA_HIDDEN: '1', ORBITA_WALLPAPER: picture },
});
const limit = setTimeout(() => app.process().kill(), 120_000);

/** Отрезки по 5 секунд: средний показывает покой, наибольший разброс. */
async function measure(title, samples) {
  const seen = await app.evaluate(async ({ app: main }, count) => {
    const read = () => {
      const metrics = main.getAppMetrics();
      const memory = { all: 0 };
      for (const { type, memory: used } of metrics) {
        const size = (used.privateBytes ?? 0) / 1024;
        memory.all += size;
        memory[type] = (memory[type] ?? 0) + size;
      }
      return { cpu: metrics.reduce((sum, { cpu }) => sum + (cpu.cumulativeCPUUsage ?? 0), 0), memory, count: metrics.length };
    };
    const rows = [];
    let last = read();
    for (let index = 0; index < count; index++) {
      const from = performance.now();
      await new Promise((resolve) => setTimeout(resolve, 5_000));
      const next = read();
      rows.push({ cpu: ((next.cpu - last.cpu) / (performance.now() - from)) * 100_000, memory: next.memory, count: next.count });
      last = next;
    }
    return rows;
  }, samples);
  const cpu = seen.map((row) => row.cpu).sort((a, b) => a - b);
  const { memory, count } = seen.at(-1);
  const parts = Object.entries(memory).map(([type, size]) => `${type} ${size.toFixed(0)}`);
  console.log(
    `${title}: CPU ${cpu[Math.floor(cpu.length / 2)].toFixed(2)} % ядра (до ${cpu.at(-1).toFixed(2)}), процессов ${count}, МБ: ${parts.join(', ')}`,
  );
}

try {
  const page = await app.firstWindow();
  await page.locator('main h1').waitFor();
  console.log(`Потоков процессора: ${cpus().length}`);
  await page.waitForTimeout(12_000);
  await measure('Только главное окно', 4);
  for (const [widget, size] of kinds) {
    await page.evaluate(([id, one]) => globalThis.orbita.desktop.widgets.add(id, one), [widget, size]);
  }
  await page.waitForTimeout(12_000);
  await measure('И семь виджетов', 6);
} finally {
  clearTimeout(limit);
  await app.close().catch(() => undefined);
  rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
