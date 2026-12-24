import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { button, card, fakeSupabase, password, signIn, status, synced } from '../syncSite.ts';
import { expect, launch, test } from './helpers.ts';

test('вход переживает перезапуск, на диске он зашифрован, выход его стирает', async ({ userData }) => {
  const open = async () => {
    const app = await launch(userData);
    const site = await fakeSupabase(app.context());
    const view = await app.firstWindow();
    await expect(view.locator('main h1')).toBeVisible();
    await view.getByRole('link', { name: 'Настройки' }).click();
    return { app, view, site };
  };
  const secrets = () => readFileSync(join(userData, 'secrets.json'), 'utf8');

  const first = await open();
  await signIn(first.view);
  await expect(status(first.view, synced)).toBeVisible();
  await expect(first.view.getByText('Он сохранён в защищённом хранилище устройства')).toBeVisible();
  expect(secrets()).toContain('sync.session');
  for (const text of [password, 'refresh', 'one@example.com', 'eyJ']) expect(secrets()).not.toContain(text);
  await first.app.close();

  const second = await open();
  await button(second.view, 'Синхронизировать').click();
  await expect(status(second.view, synced)).toBeVisible();
  // Сессия взята из хранилища: пароль второй раз не понадобился.
  expect(second.site.requests).not.toContain('/auth/v1/token');
  expect(second.site.requests).toContain('/rest/v1/rpc/orbita_pull');
  await button(second.view, 'Выйти').click();
  await second.view.getByRole('dialog').getByRole('button', { name: 'Выйти' }).click();
  await expect(card(second.view)).toContainText('Нужно войти снова');
  // Надпись появляется сразу, сессия стирается следом, после ответа сервера.
  await expect.poll(secrets).not.toContain('sync.session');
  await second.app.close();
});
