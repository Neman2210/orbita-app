import { readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';

/** Стартовый JS двух входов: файлы из index.html и всё, что вход импортирует статически. */
const budgets = [
  { title: 'Приложение', entry: 'src/start.tsx', limit: 200 },
  // Окно виджета не должно тянуть оболочку и страницы.
  { title: 'Окно виджета', entry: 'src/standalone/start.tsx', limit: 185, forbidden: ['src/start.tsx'] },
];

const manifest = JSON.parse(readFileSync('dist/.vite/manifest.json', 'utf8'));
const sizeOf = (file) => gzipSync(readFileSync(`dist/${file}`)).length / 1024;

function closure(entries) {
  const seen = new Set();
  const queue = [...entries];
  while (queue.length > 0) {
    const key = queue.pop();
    if (seen.has(key)) continue;
    if (!manifest[key]) throw new Error(`Нет в сборке: ${key}`);
    seen.add(key);
    queue.push(...(manifest[key].imports ?? []));
  }
  return seen;
}

for (const { title, entry, limit, forbidden = [] } of budgets) {
  const keys = closure(['index.html', entry]);
  const files = [...keys].map((key) => ({ file: manifest[key].file, size: sizeOf(manifest[key].file) }));
  const total = files.reduce((sum, { size }) => sum + size, 0);
  console.log(`${title}: ${total.toFixed(1)} КБ из ${limit} (gzip)`);
  for (const { file, size } of files.sort((a, b) => b.size - a.size).slice(0, 5)) {
    console.log(`  ${size.toFixed(1).padStart(6)}  ${file}`);
  }
  const extra = forbidden.filter((key) => keys.has(key));
  if (extra.length > 0) console.error(`  лишнее: ${extra.join(', ')}`);
  if (total > limit || extra.length > 0) process.exitCode = 1;
}
