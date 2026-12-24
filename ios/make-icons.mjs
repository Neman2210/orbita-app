/** PNG для iPhone из public/icons/icon.svg. Запускается вручную, когда меняется иконка: `node ios/make-icons.mjs`. */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';

const at = (path) => fileURLToPath(new URL(path, import.meta.url));
const svg = readFileSync(at('../public/icons/icon.svg'), 'utf8');
/** Знак без квадрата: на экране запуска он лежит прямо на фоне. */
const mark = svg.replace(/<rect[^>]*\/>/, '');
const assets = 'App/App/Assets.xcassets';

const browser = await chromium.launch();
const page = await browser.newPage();
for (const [source, size, path, omitBackground] of [
  // Apple не принимает прозрачность в иконке, углы скругляет сама система.
  [svg, 1024, `${assets}/AppIcon.appiconset/icon.png`, false],
  [mark, 320, `${assets}/LaunchLogo.imageset/logo@2x.png`, true],
  [mark, 480, `${assets}/LaunchLogo.imageset/logo@3x.png`, true],
]) {
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(`<style>*{margin:0}svg{display:block;width:100vw;height:100vh}</style>${source}`);
  await page.screenshot({ path: at(path), omitBackground });
}
await browser.close();
