import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import type { Plugin, ResolvedConfig } from 'vite';

/**
 * Собирает dist/sw.js: список файлов сборки и версия кеша по их содержимому.
 * Новая версия включается, когда закрыты все вкладки со старой, поэтому открытая страница
 * не теряет свои ленивые части.
 */
export function offlinePlugin(): Plugin {
  let config: ResolvedConfig;
  return {
    name: 'orbita-offline',
    apply: 'build',
    configResolved: (resolved) => {
      config = resolved;
    },
    closeBundle() {
      const outDir = join(config.root, config.build.outDir);
      const files = readdirSync(outDir, { recursive: true, withFileTypes: true })
        .filter((entry) => entry.isFile() && /\.(js|css|html|woff2|svg|png|webmanifest)$/.test(entry.name))
        .map((entry) => join(entry.parentPath, entry.name))
        .filter((file) => !file.endsWith('sw.js'))
        .sort();
      const hash = createHash('sha256');
      for (const file of files) hash.update(file).update(readFileSync(file));

      const urls = files.map((file) => `/${relative(outDir, file).replaceAll('\\', '/')}`);
      const template = readFileSync(join(config.root, 'scripts', 'sw.template.js'), 'utf8');
      const worker = template
        .replace("'__VERSION__'", JSON.stringify(hash.digest('hex').slice(0, 12)))
        .replace("['__FILES__']", JSON.stringify(urls));
      writeFileSync(join(outDir, 'sw.js'), worker);
    },
  };
}
