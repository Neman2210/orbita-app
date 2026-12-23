import { spawn } from 'node:child_process';
import electron from 'electron';
import { createServer } from 'vite';

/** Vite с горячей заменой и окно Electron. Порт задаёт PORT. */
await import('./build-electron.mjs');
const server = await createServer();
await server.listen();
const url = server.resolvedUrls?.local[0];
if (!url) throw new Error('Vite не сообщил адрес');

const child = spawn(electron, ['.'], { stdio: 'inherit', env: { ...process.env, ORBITA_DEV_SERVER: url } });
child.on('exit', async (code) => {
  await server.close();
  process.exit(code ?? 0);
});
