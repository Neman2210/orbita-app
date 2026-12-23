import { readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';

/** Стартовый JS из index.html и всё, что он импортирует статически. Бюджет из docs/ARCHITECTURE.md. */
const budget = 200 * 1024;
const html = readFileSync('dist/index.html', 'utf8');
const queue = [...html.matchAll(/(?:src|href)="\/(assets\/[^"]+\.js)"/g)].map((match) => match[1]);
const sizes = new Map();
while (queue.length > 0) {
  const file = queue.pop();
  if (sizes.has(file)) continue;
  const code = readFileSync(`dist/${file}`, 'utf8');
  sizes.set(file, gzipSync(code).length);
  for (const [, name] of code.matchAll(/(?:from|import)\s*["']\.\/([\w.-]+\.js)["']/g)) queue.push(`assets/${name}`);
}
const total = [...sizes.values()].reduce((sum, size) => sum + size, 0);
for (const [file, size] of sizes) console.log(`${(size / 1024).toFixed(1).padStart(7)} КБ  ${file}`);
console.log(`${(total / 1024).toFixed(1).padStart(7)} КБ  всего, бюджет ${budget / 1024} КБ (gzip)`);
if (total > budget) process.exit(1);
