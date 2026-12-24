import AxeBuilder from '@axe-core/playwright';
import type { BrowserContext, Page } from '@playwright/test';
import { swatchNames, type Folder, type JsonValue, type Note } from '../src/data/schema.ts';
import { expect, expectNoSideScroll, goTo, isPhone, openApp, reloadOffline, test } from './helpers.ts';

const uuid = (index: number) => `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`;
const base = (index: number) => ({
  id: uuid(index),
  createdAt: index,
  updatedAt: Date.now() - index * 3_600_000,
  deletedAt: null,
  deviceId: 'test',
  order: 0,
  color: null,
});
const folderRow = (index: number, name: string, parentId: string | null = null): Folder => ({ ...base(index), name, parentId });
const paragraphs = (...lines: string[]): JsonValue => ({
  type: 'doc',
  content: lines.map((text) => ({ type: 'paragraph', content: [{ type: 'text', text }] })),
});
const noteRow = (index: number, title: string, lines: string[], fields: Partial<Note> = {}): Note => ({
  ...base(index),
  folderId: null,
  title,
  content: paragraphs(...lines),
  plainText: lines.join('\n'),
  pinned: false,
  trashedAt: null,
  conflictOf: null,
  ...fields,
});

/** Пишет в базу мимо приложения: оно узнаёт об этом только при следующем чтении. */
const put = (page: Page, table: string, rows: readonly unknown[]) =>
  page.evaluate(
    ([name, records]) =>
      new Promise<void>((resolve, reject) => {
        const open = indexedDB.open('orbita');
        open.onsuccess = () => {
          const transaction = open.result.transaction(name, 'readwrite');
          records.forEach((row) => transaction.objectStore(name).put(row));
          transaction.oncomplete = () => {
            open.result.close();
            resolve();
          };
          transaction.onerror = () => reject(new Error(transaction.error?.message));
        };
      }),
    [table, rows] as const,
  );
const readNotes = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<Note[]>((resolve) => {
        const open = indexedDB.open('orbita');
        open.onsuccess = () => {
          const all = open.result.transaction('notes').objectStore('notes').getAll() as IDBRequest<Note[]>;
          all.onsuccess = () => {
            open.result.close();
            resolve(all.result);
          };
        };
      }),
  );

async function seed(page: Page, path: string, notes: readonly Note[], folders: readonly Folder[] = []) {
  await openApp(page, '/notes');
  await put(page, 'folders', folders);
  await put(page, 'notes', notes);
  await page.goto(path);
  await expect(page.locator('main h1')).toBeAttached();
}

/** Место на диске кончилось: база читается, но ничего не принимает. */
const breakDatabase = (page: Page) =>
  page.evaluate(() => {
    const put = Reflect.get(IDBObjectStore.prototype, 'put');
    (window as { repairDatabase?: () => void }).repairDatabase = () => (IDBObjectStore.prototype.put = put);
    IDBObjectStore.prototype.put = () => {
      throw new DOMException('Нет места на диске', 'QuotaExceededError');
    };
  });
const repairDatabase = (page: Page) => page.evaluate(() => (window as { repairDatabase?: () => void }).repairDatabase?.());
/** Ошибки, о которых приложение само пишет в консоль, пока база не отвечает. */
// Последнее пишет фоновая уборка удалённых заметок (`src/sync/app.ts`): она тоже натыкается на сломанную базу и позже повторит.
const databaseErrors = [
  /не сохранён в базе|пока не перенесён|действие не выполнено|запись не прочитана|Не получилось стереть текст удалённых заметок/,
];

const body = (page: Page) => page.getByRole('textbox', { name: 'Текст записи' });
const title = (page: Page) => page.getByRole('textbox', { name: 'Название записи' });
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const pick = async (page: Page, group: string, color: string) => {
  const swatches = page.getByRole('radiogroup', { name: group });
  await swatches.locator('label').filter({ hasText: color }).click();
  await expect(swatches).toBeHidden();
};
const openFolders = async (page: Page) => {
  if (isPhone(page)) await page.goto('/notes/folders');
};
const folderLink = (page: Page, name: string) =>
  page.getByRole('navigation', { name: 'Папки заметок' }).getByRole('link', { name: new RegExp(`^${name}`) });
const folderAction = async (page: Page, folder: string, action: string) => {
  await button(page, `Действия: ${folder}`).click();
  await page.getByRole('menuitem', { name: action }).click();
};
const createFolder = async (page: Page, name: string) => {
  await page.getByRole('dialog').getByLabel('Название').fill(name);
  await page.getByRole('dialog').getByRole('button', { name: 'Создать' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
};
const noteLink = (page: Page, name: string) => page.locator('main li a').filter({ hasText: name });

test('папка и запись: форматирование, чек-лист и цвета переживают перезагрузку и работу без сети', async ({ page }) => {
  await openApp(page, '/notes');
  await openFolders(page);
  await button(page, 'Новая папка').click();
  await createFolder(page, 'Учёба');
  await folderLink(page, 'Учёба').click();
  await button(page, 'Новая запись').click();
  await expect(title(page)).toBeFocused();
  await page.keyboard.type('План на неделю');
  await page.keyboard.press('Enter');
  await expect(body(page)).toBeFocused();

  await button(page, 'Стиль абзаца').click();
  await page.getByRole('menuitemcheckbox', { name: 'Заголовок', exact: true }).click();
  await page.keyboard.type('Важное');
  await page.keyboard.press('Enter');
  for (const [name, word] of [['Жирный', 'жир'], ['Курсив', 'курсив'], ['Подчёркнутый', 'черта'], ['Зачёркнутый', 'зачёрк']] as const) {
    await button(page, name).click();
    await page.keyboard.type(word);
    await button(page, name).click();
    await page.keyboard.type(' ');
  }
  await button(page, 'Цвет текста').click();
  await pick(page, 'Цвет текста', 'Красный');
  await expect(body(page)).toBeFocused();
  await page.keyboard.type('красный');
  await button(page, 'Цвет текста').click();
  await pick(page, 'Цвет текста', 'Без цвета');
  await button(page, 'Выделение цветом').click();
  await pick(page, 'Выделение цветом', 'Жёлтый');
  await expect(body(page)).toBeFocused();
  await page.keyboard.type('маркер');
  await button(page, 'Выделение цветом').click();
  await pick(page, 'Выделение цветом', 'Без цвета');
  await page.keyboard.press('Enter');
  await button(page, 'Маркированный список').click();
  await page.keyboard.type('точка');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  await button(page, 'Нумерованный список').click();
  await page.keyboard.type('номер');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  await button(page, 'Чек-лист').click();
  await page.keyboard.type('сделать');
  await page.keyboard.press('Enter');
  await page.keyboard.type('потом');
  await page.getByRole('checkbox', { name: 'Выполнено: сделать' }).check();

  const check = async () => {
    await expect(title(page)).toHaveValue('План на неделю');
    const text = body(page);
    await expect(text.locator('h2')).toHaveText('Важное');
    for (const [tag, word] of [['strong', 'жир'], ['em', 'курсив'], ['u', 'черта'], ['s', 'зачёрк'], ['mark', 'маркер']] as const) {
      await expect(text.locator(tag)).toHaveText(word);
    }
    await expect(text.locator('span[data-color="red"]')).toHaveText('красный');
    await expect(text.locator('ul:not([data-type]) li')).toHaveText('точка');
    await expect(text.locator('ol li')).toHaveText('номер');
    await expect(page.getByRole('checkbox', { name: 'Выполнено: сделать' })).toBeChecked();
    await expect(page.getByRole('checkbox', { name: 'Выполнено: потом' })).not.toBeChecked();
  };
  await check();
  await page.reload();
  await check();
  await expect(folderLink(page, 'Учёба').or(page.locator('main p', { hasText: 'Учёба' })).first()).toBeVisible();
  await reloadOffline(page);
  await check();
  await body(page).click();
  await page.keyboard.press('Control+End');
  await page.keyboard.type(' без сети');
  await page.reload();
  await expect(body(page)).toContainText('потом без сети');
});

test.describe('ввод не теряется', () => {
  test.use({ ignoredErrors: databaseErrors });
  test('при перезагрузке, закрытии вкладки и уходе сразу после последней буквы', async ({ page, context }) => {
    await seed(page, `/notes/${uuid(1)}`, [noteRow(1, 'Первая', ['начало']), noteRow(2, 'Вторая', ['другая'])]);
    const typeAtEnd = async (target: Page, text: string) => {
      await expect(body(target)).toBeVisible();
      await body(target).click();
      await target.keyboard.press('Control+End');
      await target.keyboard.type(text);
    };
    for (let step = 1; step <= 4; step++) {
      await typeAtEnd(page, ` п${step}`);
      await page.evaluate(() => location.reload());
      await expect(body(page)).toContainText(`п${step}`);
    }

    await typeAtEnd(page, ' раздел');
    await goTo(page, 'Неделя');
    await page.goBack();
    await expect(body(page)).toContainText('раздел');

    await typeAtEnd(page, ' соседняя');
    if (isPhone(page)) await page.getByRole('link', { name: 'Все записи' }).click();
    await noteLink(page, 'Вторая').click();
    await expect(title(page)).toHaveValue('Вторая');
    if (isPhone(page)) await page.getByRole('link', { name: 'Все записи' }).click();
    await noteLink(page, 'Первая').click();
    await expect(body(page)).toHaveText('начало п1 п2 п3 п4 раздел соседняя');

    const other = await context.newPage();
    await other.goto(`/notes/${uuid(2)}`);
    await typeAtEnd(other, ' закрыто');
    await other.close();
    await page.goto(`/notes/${uuid(2)}`);
    await expect(body(page)).toHaveText('другая закрыто');
    expect((await readNotes(page)).length).toBe(2);
    await expect.poll(() => page.evaluate(() => Object.keys(localStorage).filter((key) => key.includes('unsaved')))).toEqual([]);
  });

  test('новая запись сохраняется с первой буквы, пустая не остаётся', async ({ page }) => {
    await openApp(page, '/notes');
    await button(page, 'Новая запись').click();
    await expect(title(page)).toBeFocused();
    await page.reload();
    await expect(title(page)).toBeFocused();
    expect(await readNotes(page)).toEqual([]);
    await page.keyboard.type('Я');
    await page.evaluate(() => location.reload());
    await expect(title(page)).toHaveValue('Я');
    await goTo(page, 'Сегодня');
    await expect(page.locator('[data-widget="notes-recent"]')).toContainText('Я');
    expect(await readNotes(page)).toHaveLength(1);
  });

  test('закрытое окно дописывает текст при следующем запуске, даже если открыт другой раздел', async ({ page }) => {
    await seed(page, `/notes/${uuid(1)}`, [noteRow(1, 'Первая', ['начало'])]);
    await body(page).click();
    // База в этом окне не успела ничего записать: остаётся только журнал.
    await breakDatabase(page);
    await page.keyboard.press('Control+End');
    await page.keyboard.type(' и конец');
    await expect(page.locator('[data-status="failed"]')).toBeVisible();
    expect((await readNotes(page))[0]?.plainText).toBe('начало');
    await page.goto('/week');
    await expect.poll(async () => (await readNotes(page))[0]?.plainText).toBe('начало и конец');
  });

  test('соседнее окно закрылось, не сохранив: текст появляется в открытом сразу, без перезагрузки', async ({ page, context }) => {
    await seed(page, `/notes/${uuid(1)}`, [noteRow(1, 'Первая', ['начало'])]);
    const other = await context.newPage();
    await other.goto(`/notes/${uuid(1)}`);
    await breakDatabase(other);
    await body(other).click();
    await other.keyboard.press('Control+End');
    await other.keyboard.type(' и конец');
    await expect(other.locator('[data-status="failed"]')).toBeVisible();
    // Это окно открылось, пока то ещё правит: место в журнале занято.
    await page.reload();
    await expect(body(page)).toHaveText('начало');
    await other.close();
    await expect(body(page)).toHaveText('начало и конец');
    expect(await readNotes(page)).toHaveLength(1);
  });

  test('журнал полон: буквы перед мгновенной перезагрузкой целы', async ({ page }) => {
    await seed(page, `/notes/${uuid(1)}`, [noteRow(1, 'Первая', ['начало'])]);
    await page.evaluate(() => {
      for (let size = 1 << 20; size >= 1; size = Math.floor(size / 2)) {
        try {
          for (let index = 0; ; index++) localStorage.setItem(`fill-${size}-${index}`, 'x'.repeat(size));
        } catch {
          // Места на такой кусок больше нет.
        }
      }
    });
    for (const word of [' раз', ' два', ' три']) {
      await body(page).click();
      await page.keyboard.press('Control+End');
      await page.keyboard.type(word);
      await page.evaluate(() => location.reload());
      await expect(body(page)).toContainText(word.trim());
    }
    await expect(body(page)).toHaveText('начало раз два три');
    expect(await readNotes(page)).toHaveLength(1);
  });

  test('начатая и полностью стёртая запись не остаётся', async ({ page }) => {
    await openApp(page, '/notes/new');
    await expect(title(page)).toBeFocused();
    await page.keyboard.type('Я');
    const live = async () => (await readNotes(page)).filter((note) => note.deletedAt === null).length;
    await expect.poll(live).toBe(1);
    await page.keyboard.press('Backspace');
    await expect.poll(live).toBe(0);
    await page.reload();
    await expect(title(page)).toBeFocused();
    await page.keyboard.type('Снова');
    await expect.poll(live).toBe(1);
    await page.reload();
    await expect(title(page)).toHaveValue('Снова');
  });
});

test.describe('база не принимает записи', () => {
  test.use({ ignoredErrors: databaseErrors });
  const failed = (page: Page) => page.getByRole('status').filter({ hasText: 'Не сохранено, повторяю' });
  const toList = async (page: Page) => {
    if (isPhone(page)) await page.getByRole('link', { name: 'Все записи' }).click();
  };
  const append = async (page: Page, text: string) => {
    await body(page).click();
    await page.keyboard.press('Control+End');
    await page.keyboard.type(text);
  };

  test('набранное видно после ухода и возврата, а после починки базы всё на месте без копий', async ({ page }) => {
    await seed(page, `/notes/${uuid(1)}`, [noteRow(1, 'Первая', ['раз']), noteRow(2, 'Вторая', ['два'])]);
    await breakDatabase(page);
    await append(page, ' и ещё');
    await expect(page.locator('[data-status="failed"]')).toBeVisible();
    await toList(page);
    await expect(failed(page).getByRole('link')).toHaveText(['Первая']);
    await noteLink(page, 'Вторая').last().click();
    await append(page, ' и тоже');
    await expect(page.locator('[data-status="failed"]')).toBeVisible();
    await goTo(page, 'Неделя');
    await goTo(page, 'Заметки');
    await expect(failed(page).getByRole('link')).toHaveText(['Первая', 'Вторая']);
    // Новую запись база не видела, но она не пропадает из виду.
    await button(page, 'Новая запись').click();
    await expect(title(page)).toBeFocused();
    await page.keyboard.type('Третья');
    await expect(page.locator('[data-status="failed"]')).toBeVisible();
    await toList(page);
    await failed(page).getByRole('link', { name: 'Первая' }).click();
    await expect(body(page)).toHaveText('раз и ещё');
    await expect(page.locator('[data-status="failed"]')).toBeVisible();
    await append(page, ' после возврата');
    await toList(page);
    await failed(page).getByRole('link', { name: 'Третья' }).click();
    await expect(title(page)).toHaveValue('Третья');
    await toList(page);
    await noteLink(page, 'Вторая').last().click();
    await expect(body(page)).toHaveText('два и тоже');

    await repairDatabase(page);
    await expect
      .poll(async () => (await readNotes(page)).map((note) => `${note.title}: ${note.plainText}`).sort())
      .toEqual(['Вторая: два и тоже', 'Первая: раз и ещё после возврата', 'Третья: ']);
    await toList(page);
    await expect(failed(page)).toHaveCount(0);
    await expect(page.locator('[data-status="failed"]')).toHaveCount(0);
    await page.reload();
    await noteLink(page, 'Первая').click();
    await expect(body(page)).toHaveText('раз и ещё после возврата');
  });

  test('перезагрузка с неисправной базой: текст из журнала виден и сохраняется после починки', async ({ page }) => {
    await seed(page, `/notes/${uuid(1)}`, [noteRow(1, 'Первая', ['раз'])]);
    await page.addInitScript(() => {
      const put = Reflect.get(IDBObjectStore.prototype, 'put');
      if (sessionStorage.getItem('test.broken')) {
        IDBObjectStore.prototype.put = () => {
          throw new DOMException('Нет места на диске', 'QuotaExceededError');
        };
      }
      (window as { repairDatabase?: () => void }).repairDatabase = () => (IDBObjectStore.prototype.put = put);
    });
    await page.evaluate(() => sessionStorage.setItem('test.broken', '1'));
    await page.reload();
    await append(page, ' и ещё');
    for (let step = 0; step < 2; step++) {
      await page.reload();
      await expect(body(page)).toHaveText('раз и ещё');
      await expect(page.locator('[data-status="failed"]')).toBeVisible();
    }
    await append(page, ' дальше');
    await page.goto('/notes');
    await expect(failed(page).getByRole('link', { name: 'Первая' })).toBeVisible();
    await repairDatabase(page);
    await expect(failed(page)).toHaveCount(0);
    expect((await readNotes(page)).map((note) => note.plainText)).toEqual(['раз и ещё дальше']);
  });

  test('ту же запись тем временем правят в другой вкладке: обе правки целы', async ({ page, context }) => {
    await seed(page, `/notes/${uuid(1)}`, [noteRow(1, 'Первая', ['раз', 'два']), noteRow(2, 'Вторая', ['x'])]);
    await breakDatabase(page);
    await append(page, ' моё');
    await expect(page.locator('[data-status="failed"]')).toBeVisible();
    await toList(page);
    await noteLink(page, 'Вторая').last().click();
    await expect(title(page)).toHaveValue('Вторая');
    const other = await context.newPage();
    await other.goto(`/notes/${uuid(1)}`);
    await expect(body(other)).toHaveText('раздва');
    await body(other).getByText('раз', { exact: true }).click();
    await other.keyboard.press('End');
    await other.keyboard.type(' чужое');
    await expect.poll(async () => (await readNotes(other))[0]?.plainText).toBe('раз чужое\nдва');
    await toList(page);
    await noteLink(page, 'Первая').last().click();
    await expect(body(page)).toContainText('два моё');
    await repairDatabase(page);
    await expect(body(other).locator('p')).toHaveText(['раз чужое', 'два моё']);
    await expect(body(page).locator('p')).toHaveText(['раз чужое', 'два моё']);
    expect(await readNotes(page)).toHaveLength(2);
  });

  for (const busy of [300, 1_000]) {
    test(`возврат во время повтора, база занята ${busy} мс: чужая правка не пропадает`, async ({ page, context }) => {
      test.setTimeout(120_000);
      // Повтор идёт через 5 секунд после отказа: возвращаемся чуть раньше него и сразу после начала.
      for (const shift of [-60, 40]) {
        await seed(page, `/notes/${uuid(1)}`, [noteRow(1, 'Первая', ['раз', 'два'], { updatedAt: Date.now() }), noteRow(2, 'Вторая', ['x'])]);
        await breakDatabase(page);
        const failure = page.waitForEvent('console', (message) => message.text().includes('не сохранён в базе'));
        await append(page, ' моё');
        await failure;
        const failedAt = Date.now();
        await expect(page.locator('[data-status="failed"]')).toBeVisible();
        await toList(page);
        await noteLink(page, 'Вторая').last().click();
        await expect(title(page)).toHaveValue('Вторая');
        await toList(page);

        const other = await context.newPage();
        await other.goto(`/notes/${uuid(1)}`);
        await body(other).getByText('раз', { exact: true }).click();
        await other.waitForTimeout(250);
        await other.keyboard.press('End');
        await other.keyboard.type(' чужое');
        await expect.poll(async () => (await readNotes(other))[0]?.plainText).toBe('раз чужое\nдва');
        await other.close();

        await repairDatabase(page);
        const wait = (until: number) => page.waitForTimeout(Math.max(0, failedAt + 5_000 + until - Date.now()));
        await wait(shift - 150);
        // Долгая чужая транзакция: все остальные записи в базу ждут её.
        await page.evaluate(
          (ms) =>
            new Promise<void>((started) => {
              const open = indexedDB.open('orbita');
              open.onsuccess = () => {
                const store = open.result.transaction('notes', 'readwrite').objectStore('notes');
                const until = performance.now() + ms;
                const hold = () => {
                  const request = store.get('');
                  request.onsuccess = () => (performance.now() < until ? hold() : open.result.close());
                };
                hold();
                started();
              };
            }),
          busy + 150,
        );
        await wait(shift);
        await noteLink(page, 'Первая').last().click();
        await expect(body(page).locator('p')).toHaveText(['раз чужое', 'два моё'], { timeout: 12_000 });
        await expect
          .poll(async () => (await readNotes(page)).map((note) => note.plainText).sort())
          .toEqual(['x', 'раз чужое\nдва моё']);
      }
    });
  }

  test('база не читается: об этом сказано прямо, и можно повторить', async ({ page }) => {
    await seed(page, '/notes', [noteRow(1, 'Первая', ['раз'])]);
    await expect(noteLink(page, 'Первая')).toBeVisible();
    await page.evaluate(() => {
      const get = Reflect.get(IDBObjectStore.prototype, 'get');
      (window as { broken?: boolean }).broken = true;
      IDBObjectStore.prototype.get = function (this: IDBObjectStore, query) {
        if (this.name === 'notes' && (window as { broken?: boolean }).broken) throw new DOMException('Диск не отвечает', 'UnknownError');
        return get.call(this, query);
      };
    });
    await noteLink(page, 'Первая').click();
    await expect(page.getByText('Не получилось прочитать запись')).toBeVisible();
    await page.evaluate(() => ((window as { broken?: boolean }).broken = false));
    await button(page, 'Попробовать ещё раз').click();
    await expect(body(page)).toHaveText('раз');
  });
});

test.describe('правка в двух окнах', () => {
  const two = async (page: Page, context: BrowserContext, lines: string[]) => {
    await seed(page, `/notes/${uuid(1)}`, [noteRow(1, 'Общая', lines)]);
    const other = await context.newPage();
    await other.goto(`/notes/${uuid(1)}`);
    await expect(body(page)).toBeVisible();
    await expect(body(other)).toBeVisible();
    return other;
  };

  test('чужая правка видна сразу, а курсор остаётся в своём слове', async ({ page, context }) => {
    const other = await two(page, context, ['первая', 'вторая']);
    // Первые 200 мс после фокуса ProseMirror отменяет прыжок курсора в начало текста: принимает его за ошибку браузера.
    const settle = () => page.waitForTimeout(300);
    await body(page).getByText('вторая').click();
    await settle();
    await page.keyboard.press('End');
    await page.keyboard.press('ArrowLeft');
    await body(other).getByText('первая').click();
    await settle();
    await other.keyboard.press('Home');
    await other.keyboard.type('новая ');
    await expect(body(page).locator('p').first()).toHaveText('новая первая');
    await page.keyboard.type('Х');
    await expect(body(page).locator('p').nth(1)).toHaveText('втораХя');
    await expect(body(other)).toContainText('втораХя');
    expect(await readNotes(page)).toHaveLength(1);
  });

  test('одновременная правка одного места ничего не теряет', async ({ page, context }) => {
    const other = await two(page, context, ['основа']);
    await body(page).click();
    await page.keyboard.press('Control+a');
    // Другое окно переделало то же слово между набором и сохранением.
    await put(page, 'notes', [noteRow(1, 'Общая', ['чужое'], { updatedAt: Date.now() + 5_000, deviceId: 'other' })]);
    await page.keyboard.type('моё слово');
    await expect(page.getByText('Запись правили в двух местах сразу')).toBeVisible();
    await expect(body(page)).toHaveText('моё слово');
    await expect(body(other)).toHaveText('моё слово');
    await expect
      .poll(async () => (await readNotes(page)).map((note) => `${note.title}: ${note.plainText}`).sort())
      .toEqual(['Общая (копия): чужое', 'Общая: моё слово']);
  });

  test('два окна набирают в одном месте наперегонки: все буквы целы, копий нет', async ({ page, context }) => {
    const other = await two(page, context, ['основа']);
    for (const target of [page, other]) {
      await body(target).click();
      await page.waitForTimeout(300);
      await target.keyboard.press('Control+End');
    }
    const [mine, theirs] = ['абвгдежзик', '0123456789'];
    await Promise.all([page.keyboard.type(mine, { delay: 120 }), other.keyboard.type(theirs, { delay: 135 })]);
    await expect.poll(async () => (await readNotes(page))[0]?.plainText.length).toBe(26);
    const notes = await readNotes(page);
    expect(notes).toHaveLength(1);
    expect([...(notes[0]?.plainText ?? '')].sort()).toEqual([...`основа${mine}${theirs}`].sort());
    await expect(body(page)).toHaveText(notes[0]?.plainText ?? '');
    await expect(body(other)).toHaveText(notes[0]?.plainText ?? '');
  });

  test('запись удалили, пока её правят: текст возвращает её', async ({ page }) => {
    await seed(page, `/notes/${uuid(1)}`, [noteRow(1, 'Общая', ['основа'])]);
    await body(page).click();
    await put(page, 'notes', [noteRow(1, 'Общая', ['основа'], { trashedAt: 5, deletedAt: Date.now(), updatedAt: Date.now() + 5_000 })]);
    await page.keyboard.press('Control+End');
    await page.keyboard.type(' цела');
    await expect(page.getByText('Твой текст сохранён, запись вернулась')).toBeVisible();
    await page.keyboard.type(' и дальше');
    await page.reload();
    await expect(body(page)).toHaveText('основа цела и дальше');
    expect((await readNotes(page))[0]).toMatchObject({ deletedAt: null, trashedAt: null });
  });

  test('запись изменила версия новее: текст уходит в отдельную запись, набор не прерывается', async ({ page }) => {
    await seed(page, `/notes/${uuid(1)}`, [noteRow(1, 'Общая', ['основа'])]);
    await body(page).click();
    await put(page, 'quarantine', [
      { key: `notes:${uuid(1)}`, table: 'notes', raw: { id: uuid(1), updatedAt: Date.now() + 9_000 }, error: '', receivedAt: 1 },
    ]);
    await page.keyboard.press('Control+End');
    await page.keyboard.type(' моё');
    await expect(page.getByText(/Обнови приложение/)).toBeVisible();
    await page.keyboard.type(' дальше');
    await expect(title(page)).toHaveValue('Общая (копия)');
    await expect(page).not.toHaveURL(new RegExp(uuid(1)));
    await page.reload();
    await expect(body(page)).toHaveText('основа моё дальше');
    expect((await readNotes(page)).map((note) => note.plainText).sort()).toEqual(['основа', 'основа моё дальше']);
  });

  test('запись с незнакомым содержимым читается, но не правится', async ({ page }) => {
    const content = { type: 'doc', content: [{ type: 'hologram' }] };
    await seed(page, `/notes/${uuid(1)}`, [noteRow(1, 'Из будущего', ['текст'], { content })]);
    await expect(page.locator('main').getByText(/Обнови приложение/)).toBeVisible();
    await expect(body(page)).toHaveCount(0);
    expect((await readNotes(page))[0]?.content).toEqual(content);

    // Корзина и возврат содержимое не трогают.
    await button(page, 'В корзину').click();
    await expect(page).toHaveURL('/notes');
    await page.goto(`/notes/${uuid(1)}?folder=trash`);
    await page.locator('main').getByRole('button', { name: 'Вернуть' }).click();
    await expect(button(page, 'В корзину')).toBeVisible();
    expect((await readNotes(page))[0]).toMatchObject({ content, trashedAt: null });
    await button(page, 'В корзину').click();
    await expect(page).toHaveURL('/notes?folder=trash');
    await page.goto(`/notes/${uuid(1)}?folder=trash`);
    await button(page, 'Удалить навсегда').click();
    await page.getByRole('dialog').getByRole('button', { name: 'Удалить навсегда' }).click();
    await expect(page.getByText('Корзина пуста')).toBeVisible();
  });

  const task = (attrs: object) => ({ type: 'doc', content: [{ type: 'taskList', content: [{ type: 'taskItem', attrs, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'пункт' }] }] }] }] }) as JsonValue;

  test('незнакомый атрибут из версии новее не стирается: ни при открытии, ни если пришёл в открытую запись', async ({ page, context }) => {
    const content = task({ checked: false, due: '2027-01-01' });
    await seed(page, `/notes/${uuid(1)}`, [noteRow(1, 'Срок', ['пункт'], { content }), noteRow(2, 'Обычная', ['пункт'], { content: task({ checked: false }) })]);
    await expect(page.locator('main').getByText(/Обнови приложение/)).toBeVisible();
    await expect(title(page)).toHaveCount(0);

    await page.goto(`/notes/${uuid(2)}`);
    await expect(body(page)).toBeVisible();
    // Новую версию приносит другое окно, как это сделала бы синхронизация.
    const other = await context.newPage();
    await other.goto(`/notes/${uuid(2)}`);
    await expect(body(other)).toBeVisible();
    await put(other, 'notes', [noteRow(2, 'Обычная', ['пункт'], { content, updatedAt: Date.now() + 5_000, deviceId: 'other' })]);
    await button(other, 'Закрепить').click();
    await expect(page.locator('main').getByText(/Обнови приложение/)).toBeVisible();
    await expect(title(page)).toHaveCount(0);
    expect((await readNotes(page)).map((note) => note.content)).toEqual([content, content]);
  });
});

test('папки: вложенность, переименование, перенос и удаление без потери записей', async ({ page }) => {
  await seed(
    page,
    isPhone(page) ? '/notes/folders' : '/notes',
    [noteRow(5, 'Лекция', ['текст'], { folderId: uuid(2) }), noteRow(6, 'Общая', ['текст'])],
    [folderRow(1, 'Учёба'), folderRow(2, 'Физика', uuid(1)), folderRow(3, 'Личное')],
  );
  await folderAction(page, 'Физика', 'Новая папка внутри');
  await createFolder(page, 'Опыты');
  // Перезагрузка раньше этого оборвала бы запись в базу.
  await expect(folderLink(page, 'Опыты')).toBeVisible();
  await openFolders(page);
  await folderAction(page, 'Опыты', 'Переименовать');
  await page.getByRole('dialog').getByLabel('Название').fill('Лаборатория');
  await page.keyboard.press('Enter');
  await expect(folderLink(page, 'Лаборатория')).toBeVisible();

  // Внутрь себя и своего содержимого нельзя: таких вариантов нет.
  await folderAction(page, 'Учёба', 'Переместить');
  await expect(page.getByRole('dialog').getByRole('radio')).toHaveCount(2);
  await page.getByRole('dialog').getByText('Личное', { exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Переместить' }).click();
  await expect(folderLink(page, 'Учёба').locator('xpath=ancestor::li')).toHaveAttribute('aria-level', '2');

  await folderAction(page, 'Учёба', 'Удалить');
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('2 папки');
  await expect(dialog).toContainText('1 запись переедет в корзину');
  await dialog.getByRole('button', { name: 'Удалить' }).click();
  await expect(folderLink(page, 'Физика')).toHaveCount(0);
  await expect(folderLink(page, 'Корзина')).toContainText('1');
  await page.getByRole('status').getByRole('button', { name: 'Вернуть' }).click();
  await expect(folderLink(page, 'Физика')).toContainText('1');

  await folderAction(page, 'Учёба', 'Удалить');
  await dialog.getByRole('button', { name: 'Удалить' }).click();
  await folderLink(page, 'Корзина').click();
  await noteLink(page, 'Лекция').click();
  await expect(page.getByText('Запись в корзине, поэтому')).toBeVisible();
  await expect(body(page)).toHaveAttribute('contenteditable', 'false');
  await page.locator('main').getByRole('button', { name: 'Вернуть' }).first().click();
  await expect(button(page, 'В корзину')).toBeVisible();
  await page.goto('/notes');
  await expect(noteLink(page, 'Лекция')).toBeVisible();
});

test('поиск, закрепление, цвет, корзина и удаление навсегда', async ({ page }) => {
  await seed(
    page,
    `/notes/${uuid(3)}`,
    [noteRow(1, 'Покупки', ['ёлка и хлеб']), noteRow(2, 'Книги', ['Абай']), noteRow(3, 'Идеи', ['сайт'], { folderId: uuid(9) })],
    [folderRow(9, 'Личное')],
  );
  await button(page, 'Закрепить').click();
  await expect(button(page, 'Открепить')).toBeVisible();
  await button(page, 'Цвет записи').click();
  await pick(page, 'Цвет записи', 'Синий');
  await expect.poll(async () => (await readNotes(page))[2]).toMatchObject({ pinned: true, color: 'blue', plainText: 'сайт' });
  await page.goto('/notes');
  await expect(page.locator('main a[href^="/notes/0"]').first()).toContainText('Идеи');

  await page.goto(`/notes?folder=${uuid(9)}`);
  await page.getByRole('searchbox').fill('ЕЛКА хлеб');
  await expect(page.locator('main a[href^="/notes/0"]')).toHaveCount(1);
  await expect(noteLink(page, 'Покупки')).toBeVisible();
  await page.getByRole('searchbox').fill('нет такого');
  await expect(page.getByText('Ничего не нашлось')).toBeVisible();

  await page.goto(`/notes/${uuid(1)}`);
  await button(page, 'В корзину').click();
  await expect(page).toHaveURL('/notes');
  await expect(noteLink(page, 'Покупки')).toHaveCount(0);
  await page.goto(`/notes/${uuid(2)}`);
  await button(page, 'В корзину').focus();
  await page.keyboard.press('Enter');
  // Клавиатура продолжает со списка: следующий Tab попадает на запись.
  await expect(page.getByRole('group', { name: 'Список записей' })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(noteLink(page, 'Идеи')).toBeFocused();
  await expect(page).toHaveURL('/notes');
  await page.goto(`/notes/${uuid(1)}?folder=trash`);
  await button(page, 'Удалить навсегда').click();
  await page.getByRole('dialog').getByRole('button', { name: 'Отмена' }).click();
  await button(page, 'Удалить навсегда').click();
  await page.getByRole('dialog').getByRole('button', { name: 'Удалить навсегда' }).click();
  await expect(page).toHaveURL('/notes?folder=trash');
  await expect(noteLink(page, 'Покупки')).toHaveCount(0);
  await expect(noteLink(page, 'Книги')).toBeVisible();
  await button(page, 'Очистить корзину').click();
  await page.getByRole('dialog').getByRole('button', { name: 'Удалить навсегда' }).click();
  await expect(page.getByText('Корзина пуста')).toBeVisible();
  await page.goto(`/notes/${uuid(1)}`);
  await expect(page.getByText('Такой записи нет')).toBeVisible();
});

test('вставленный HTML очищается, опасные ссылки не срабатывают', async ({ page, context }) => {
  const link = (text: string, href: string) => ({ type: 'text', text, marks: [{ type: 'link', attrs: { href } }] });
  const content = { type: 'doc', content: [{ type: 'paragraph', content: [link('плохая', 'javascript:document.title="взлом"'), { type: 'text', text: ' ' }, link('хорошая', 'https://example.com/')] }] };
  await seed(page, `/notes/${uuid(1)}`, [noteRow(1, 'Ссылки', ['x'], { content })]);
  const opened: string[] = [];
  await context.route('https://example.com/**', (route) => route.fulfill({ body: 'ok' }));
  context.on('page', (next) => opened.push(next.url()));
  const [bad, good] = [body(page).getByText('плохая'), body(page).getByText('хорошая')];
  for (const modifiers of [[], ['Control']] as ('Control')[][]) await bad.click({ modifiers });
  await page.waitForTimeout(200);
  expect(opened).toEqual([]);
  await expect(page).toHaveURL(new RegExp(uuid(1)));
  expect(await page.title()).not.toBe('взлом');
  const next = context.waitForEvent('page');
  await good.click({ modifiers: ['Control'] });
  await (await next).close();

  // Свой объект буфера: системный буфер владельца не трогаем.
  await body(page).evaluate((element) => {
    const data = new DataTransfer();
    data.setData(
      'text/html',
      '<h1>Заголовок</h1><script>document.title="взлом"</script><p style="color:red" onclick="1">абзац <b>жир</b><img src="x" onerror="document.title=\'взлом\'"></p><a href="javascript:1">ссылка</a><iframe src="https://example.com"></iframe>',
    );
    element.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
  });
  await expect(body(page).locator('h2')).toContainText('Заголовок');
  await expect(body(page).locator('strong')).toHaveText('жир');
  await expect(body(page).locator('script, img:not(.ProseMirror-separator), iframe, [onclick], [style*="red"], a[href^="javascript"]')).toHaveCount(0);
  expect(await page.title()).not.toBe('взлом');
});

test('редактор грузится отдельно и только в заметках', async ({ page }) => {
  const scripts: string[] = [];
  page.on('request', (request) => scripts.push(request.url()));
  await openApp(page, '/today');
  await page.waitForTimeout(2_500);
  expect(scripts.filter((url) => url.includes('NoteEditor'))).toEqual([]);
  await goTo(page, 'Заметки');
  await expect.poll(() => scripts.filter((url) => /NoteEditor.*\.js/.test(url)).length).toBe(1);
});

const gallery = () => {
  const swatchText = swatchNames.flatMap((color, index) => [
    { type: 'text', text: `текст ${color} `, marks: [{ type: 'textColor', attrs: { color } }] },
    { type: 'text', text: `фон ${color} `, marks: [{ type: 'highlight', attrs: { color } }] },
    ...swatchNames.map((back) => ({
      type: 'text',
      text: `${index} `,
      marks: [{ type: 'textColor', attrs: { color } }, { type: 'highlight', attrs: { color: back } }],
    })),
  ]);
  const content = {
    type: 'doc',
    content: [
      { type: 'heading', attrs: { level: 3 }, content: [{ type: 'text', text: 'Подзаголовок сразу' }] },
      { type: 'paragraph', content: swatchText },
      { type: 'taskList', content: [true, false].map((checked) => ({ type: 'taskItem', attrs: { checked }, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Пункт' }] }] })) },
      { type: 'paragraph', content: [{ type: 'text', text: 'длинноеслово'.repeat(30) }] },
      ...Array.from({ length: 20 }, () => ({ type: 'paragraph', content: [{ type: 'text', text: 'Обычный абзац. '.repeat(12) }] })),
    ],
  } as JsonValue;
  return {
    notes: [
      noteRow(20, 'Длинноеназваниебезпробелов'.repeat(6), ['x'], { content, color: 'yellow', pinned: true, folderId: uuid(2) }),
      ...swatchNames.map((color, index) => noteRow(21 + index, `Запись ${color}`, ['Немного текста '.repeat(12)], { color })),
      noteRow(40, 'В корзине', ['текст'], { trashedAt: 1 }),
    ],
    folders: [folderRow(1, 'Учёба'), folderRow(2, 'Оченьдлинноеимяпапки'.repeat(4), uuid(1)), ...[3, 4, 5, 6, 7, 8].map((index) => folderRow(index, `Уровень ${index}`, uuid(index - 1)))],
  };
};
const screens = [
  '/notes',
  '/notes/folders',
  `/notes?folder=${uuid(2)}`,
  '/notes?folder=trash',
  `/notes/${uuid(20)}`,
  `/notes/${uuid(40)}?folder=trash`,
  '/notes/new',
];

test('доступность, края экрана и зоны касания на всех экранах', async ({ page }) => {
  test.slow();
  const { notes, folders } = gallery();
  await seed(page, '/settings', notes, folders);
  for (const palette of ['Зелёная', 'Красная', 'Графит']) {
    await page.goto('/settings');
    await page.getByText(palette, { exact: true }).click();
    await expect(page.getByRole('radio', { name: palette })).toBeChecked();
    await page.waitForTimeout(200);
    for (const path of screens) {
      await page.goto(path);
      await expect(page.locator('main section').first()).toBeVisible();
      if (/new|0000/.test(path) && !path.includes('?folder=0')) await expect(page.locator('.tiptap')).toBeVisible();
      const { violations } = await new AxeBuilder({ page }).analyze();
      expect({ palette, path, violations: violations.map(({ id, nodes }) => [id, nodes[0]?.html]) }).toEqual({ palette, path, violations: [] });
      await expectNoSideScroll(page);
      if (!isPhone(page)) continue;
      const small = await page.locator('main a, main button, main label, main input, main textarea').evaluateAll((elements) =>
        elements
          // Поле внутри подписи нажимают через саму подпись. Ссылки в тексте записи это текст.
          .filter((element) => !element.closest('.visually-hidden, .tiptap p, [popover]') && !(element.matches('input') && element.closest('label')))
          .flatMap((element) => {
            const { width, height } = element.getBoundingClientRect();
            if (width <= 1) return [];
            const after = getComputedStyle(element, '::after');
            const area = [Math.max(width, parseFloat(after.width) || 0), Math.max(height, parseFloat(after.height) || 0)];
            return area.some((side) => side < 44) && !element.matches('textarea') ? [`${element.outerHTML.slice(0, 80)}: ${area.join('×')}`] : [];
          }),
      );
      expect({ path, small }).toEqual({ path, small: [] });
    }
  }
});

test('узкое и низкое окно ПК: папки, список и запись на месте', async ({ page }) => {
  test.skip(isPhone(page), 'Проверка ПК');
  const { notes, folders } = gallery();
  await seed(page, `/notes/${uuid(20)}`, notes, folders);
  for (const [width, height] of [[768, 600], [800, 600], [1100, 700], [1140, 800], [1920, 1080]] as const) {
    await page.setViewportSize({ width, height });
    await expect(body(page)).toBeVisible();
    await expectNoSideScroll(page);
    const outside = await page.locator('main section').evaluateAll((cards) =>
      cards.flatMap((card) => {
        const box = card.getBoundingClientRect();
        return [...card.querySelectorAll('header, button, input, textarea')].filter((element) => {
          const inner = element.getBoundingClientRect();
          return inner.width > 1 && !element.closest('nav, li, .tiptap') && (inner.right > box.right + 1 || inner.bottom > box.bottom + 1);
        }).map((element) => element.outerHTML.slice(0, 80));
      }),
    );
    expect({ width, outside }).toEqual({ width, outside: [] });
    // Прокручиваются колонки, а не страница.
    expect(await page.evaluate(() => document.documentElement.scrollHeight - innerHeight), `${width}x${height}`).toBeLessThanOrEqual(0);
  }
});

test('виджет: все размеры, живое обновление, переход в запись и новая запись', async ({ page, context }) => {
  const { notes } = gallery();
  await seed(page, '/notes', notes);
  const widget = await context.newPage();
  for (const [size, width, height] of [['S', 220, 180], ['M', 360, 270], ['M', 300, 220], ['L', 420, 460], ['L', 900, 700]] as const) {
    await widget.setViewportSize({ width, height });
    await widget.goto(`/widget/notes-recent?size=${size}`);
    const card = widget.locator('main > section');
    await expect(widget.locator('li a').first()).toBeVisible();
    expect(await card.boundingBox()).toEqual({ x: 0, y: 0, width, height });
    const rows = await widget.locator('li:visible').evaluateAll((items) => items.map((item) => item.getBoundingClientRect().bottom));
    expect(Math.max(...rows), `${size} ${width}x${height}`).toBeLessThanOrEqual(height - 15);
    expect(rows.length).toBeGreaterThanOrEqual({ S: 1, M: 2, L: 6 }[size]);
    const { violations } = await new AxeBuilder({ page: widget }).analyze();
    expect(violations.map(({ id, nodes }) => [id, nodes[0]?.html])).toEqual([]);
  }
  await button(page, 'Новая запись').click();
  await expect(title(page)).toBeFocused();
  await page.keyboard.type('Свежая');
  await expect(widget.locator('li a').nth(1)).toContainText('Свежая');

  const opened = context.waitForEvent('page');
  await widget.locator('li a').nth(1).click();
  const app = await opened;
  await expect(title(app)).toHaveValue('Свежая');
  const created = context.waitForEvent('page');
  await widget.getByRole('button', { name: 'Новая запись' }).click();
  const fresh = await created;
  await expect(title(fresh)).toHaveValue('');
  await expect(fresh).toHaveURL(/\/notes\/[0-9a-f-]{36}$/);
});
