import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { _electron } from '@playwright/test';

/**
 * Процессор и память в покое для трёх фонов, около минуты: `node scripts/measure-background.mjs <картинка>`.
 * Окно маленькое, в углу, фокус не забирает. Обои владельца не читаются: картинка задаётся аргументом.
 */
const [picture] = process.argv.slice(2);
if (!picture) throw new Error('Укажи картинку');
const profile = mkdtempSync(join(tmpdir(), 'orbita-measure-'));
const app = await _electron.launch({
  args: ['--host-resolver-rules=MAP *.example.edu ~NOTFOUND', '.'],
  env: { ...process.env, ORBITA_USER_DATA: profile, ORBITA_HIDDEN: '1', ORBITA_WALLPAPER: picture },
});
const limit = setTimeout(() => app.process().kill(), 90_000);
try {
  const page = await app.firstWindow();
  await page.locator('main h1').waitFor();
  await app.evaluate(({ BrowserWindow, screen }) => {
    const [window] = BrowserWindow.getAllWindows();
    const { workArea } = screen.getPrimaryDisplay();
    window?.setMinimumSize(300, 200);
    window?.setBounds({ x: workArea.x + workArea.width - 420, y: workArea.y + workArea.height - 320, width: 400, height: 300 });
    window?.setSkipTaskbar(true);
    window?.showInactive();
  });
  // Первый прогон забирает стоимость запуска и не считается, последний показывает разброс.
  for (const [index, mode] of ['solid', 'solid', 'glass', 'clear', 'solid'].entries()) {
    await page.evaluate((value) => localStorage.setItem('orbita.background', JSON.stringify({ mode: value, strength: 40 })), mode);
    await page.reload();
    await page.locator('main h1').waitFor();
    await page.waitForTimeout(index === 0 ? 8_000 : 3_000);
    const samples = await app.evaluate(async ({ app: main }) => {
      const seen = [];
      main.getAppMetrics();
      for (let index = 0; index < 5; index++) {
        await new Promise((resolve) => setTimeout(resolve, 2_000));
        const metrics = main.getAppMetrics();
        seen.push({
          cpu: metrics.reduce((sum, item) => sum + item.cpu.percentCPUUsage, 0),
          memory: metrics.reduce((sum, item) => sum + (item.memory.privateBytes ?? 0), 0) / 1024,
        });
      }
      return seen;
    });
    const summary = (key, digits) => {
      const values = samples.map((sample) => sample[key]).sort((x, y) => x - y);
      return `${values[2].toFixed(digits)} (до ${values[4].toFixed(digits)})`;
    };
    console.log(`${(index === 0 ? 'разогрев' : mode).padEnd(9)} CPU ${summary('cpu', 2)} %, память ${summary('memory', 0)} МБ`);
  }
} finally {
  clearTimeout(limit);
  await app.close().catch(() => undefined);
  rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
