import { mkdirSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { chromium } from '@playwright/test';

/** PNG из public/icons/icon.svg. Запускается вручную, когда меняется иконка. */
mkdirSync('resources', { recursive: true });
const browser = await chromium.launch();
const page = await browser.newPage();
await page.goto(pathToFileURL('public/icons/icon.svg').toString());
for (const [size, path] of [
  [192, 'public/icons/icon-192.png'],
  [512, 'public/icons/icon-512.png'],
  [1024, 'resources/icon.png'],
]) {
  await page.setViewportSize({ width: size, height: size });
  await page.screenshot({ path });
}
await browser.close();
