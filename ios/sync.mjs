/**
 * `cap sync ios`, который работает и на Windows: `node ios/sync.mjs`. Перед ним нужна сборка `vite build`.
 *
 * Capacitor кладёт в проект символическую ссылку на свой пакет. Windows без режима разработчика и прав
 * администратора её не создаёт, а соединение папок (junction) разрешает всем. На Linux и macOS всё как обычно.
 */
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

if (process.platform === 'win32') {
  // Подменяется до загрузки CLI: он берёт функцию из этого же модуля.
  const fs = require('node:fs');
  const { symlink } = fs;
  fs.symlink = (target, path, type, callback) =>
    type === 'dir' ? symlink(resolve(dirname(path), target), path, 'junction', callback) : symlink(target, path, type, callback);
}

process.env.CAP_TELEMETRY_DISABLED = '1';
process.chdir(root);
process.argv = [process.argv[0], 'cap', 'sync', 'ios'];
require('@capacitor/cli/bin/capacitor');
