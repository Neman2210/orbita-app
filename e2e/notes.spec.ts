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
    await page.evaluate(() => {
      IDBDatabase.prototype.transaction = () => {
        throw new DOMException('Окно закрывается', 'InvalidStateError');
      };
    });
    await page.keyboard.press('Control+End');
    await page.keyboard.type(' и конец');
    await page.goto('/week');
    await expect.poll(async () => (await readNotes(page))[0]?.plainText).toBe('начало и конец');
  });
  test.use({ ignoredErrors: [/Окно закрывается|не сохранён в базе/] });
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
    await page.keyboard.press('Control+End');
    await page.keyboard.type(' моё');
    // Другое окно записало своё между набором и сохранением.
    await put(page, 'notes', [noteRow(1, 'Общая', ['основа чужое'], { updatedAt: Date.now() + 5_000, deviceId: 'other' })]);
    await page.keyboard.type(' слово');
    await expect(page.getByText('Запись правили в двух местах сразу')).toBeVisible();
    await expect(body(page)).toHaveText('основа моё слово');
    await expect(body(other)).toHaveText('основа моё слово');
    await expect
      .poll(async () => (await readNotes(page)).map((note) => `${note.title}: ${note.plainText}`).sort())
      .toEqual(['Общая (копия): основа чужое', 'Общая: основа моё слово']);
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
  await expect(page.locator('nav[aria-label="Папки заметок"] > ul > li')).toHaveCount(1);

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
  await button(page, 'В корзину').click();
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
