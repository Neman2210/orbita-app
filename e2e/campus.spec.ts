import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { demoNow, useFakeCampus } from './campusBridge.ts';
import { expect, expectNoSideScroll, goTo, isPhone, openApp, test } from './helpers.ts';

const tab = (page: Page, name: string) => page.getByRole('radiogroup', { name: 'Раздел кампуса' }).getByText(name, { exact: true });
const region = (page: Page, name: string) => page.getByRole('region', { name, exact: true });
const refresh = (page: Page) => page.getByRole('button', { name: 'Обновить' });

async function signIn(page: Page) {
  const campus = await useFakeCampus(page);
  await openApp(page, '/campus');
  await page.getByRole('button', { name: 'Войти' }).click();
  await expect(refresh(page)).toBeEnabled();
  await expect(page.getByText('Обновлено сегодня в 09:30')).toBeVisible();
  return campus;
}

/** Кнопка работает не чаще раза в минуту, поэтому часы идут вперёд. */
async function refreshLater(page: Page, minutes = 2) {
  await page.clock.setFixedTime(new Date(demoNow.getTime() + minutes * 60_000));
  await refresh(page).click();
  await expect(refresh(page)).toBeEnabled();
}

async function expectAccessible(page: Page) {
  const { violations } = await new AxeBuilder({ page }).analyze();
  expect(violations.map(({ id, nodes }) => [id, nodes[0]?.html])).toEqual([]);
  await expectNoSideScroll(page);
}

test('в браузере раздел честно говорит, что недоступен', async ({ page }) => {
  await openApp(page, '/campus');
  await expect(page.getByText('Здесь кампус пока недоступен')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Войти' })).toHaveCount(0);
  await openApp(page, '/settings');
  await expect(page.getByText('На этом устройстве кампус пока недоступен.')).toBeVisible();
});

test('вход и занятия: сейчас, сегодня, неделя', async ({ page }) => {
  const campus = await useFakeCampus(page);
  await openApp(page, '/campus');
  await expect(page.getByText('Войди в кампус')).toBeVisible();
  // До входа сайт не трогаем.
  expect(campus.asked).toEqual([]);
  await expectAccessible(page);
  await page.getByRole('button', { name: 'Войти' }).click();

  const next = region(page, 'Идёт сейчас');
  await expect(next).toContainText('ещё 1 ч 20 мин');
  await expect(next).toContainText('Введение в телескопы');
  await expect(next).toContainText('Лекция, онлайн, Зорина Д. Е.');
  const today = region(page, 'Сегодня');
  await expect(today.getByRole('listitem')).toHaveCount(2);
  await expect(today).toContainText('Практика, А-101, Лунина А. Б.');
  const week = region(page, '21 декабря – 27 декабря');
  await expect(week.getByRole('heading', { level: 3 })).toHaveCount(6);
  await page.getByRole('button', { name: 'Следующая неделя' }).click();
  // Вторник и среда той недели выходные: дат у занятий нет.
  await expect(region(page, '28 декабря – 3 января').getByText('Занятий нет')).toHaveCount(3);
  await expect(refresh(page)).toBeEnabled();
  await expectAccessible(page);
  await page.clock.setFixedTime(new Date('2026-12-23T05:55:00Z'));
  await page.reload();
  await expect(region(page, 'Следующая пара')).toContainText('через 15 мин');
});

test('ссылка на онлайн-занятие открывается снаружи', async ({ page }) => {
  const campus = await useFakeCampus(page);
  campus.change(({ schedule }) => {
    const meeting = schedule.sections[4]?.meetings[0];
    if (meeting) Object.assign(meeting, { meetingUrl: 'https://example.com/room' });
  });
  await openApp(page, '/campus');
  await page.getByRole('button', { name: 'Войти' }).click();
  await region(page, 'Идёт сейчас').getByRole('button', { name: /Подключиться/ }).click();
  await expect.poll(() => campus.opened).toEqual(['https://example.com/room']);
});

test('задания: группы, состояния и период', async ({ page }) => {
  const campus = await useFakeCampus(page);
  campus.change(({ assignments }) => {
    const [first] = assignments.assignments;
    if (first) Object.assign(first, { title: 'Очень длинное название задания про наблюдение за спутниками и кольцами далёких планет', lockReasons: [{ code: 'WAIT', message: 'Сначала пройдите тест' }] });
  });
  await openApp(page, '/campus/assignments');
  await page.getByRole('button', { name: 'Войти' }).click();
  const tasks = region(page, 'Задания');
  await expect(tasks.getByRole('heading', { name: 'Просрочено' })).toBeVisible();
  const row = (text: string) => tasks.getByRole('listitem').filter({ has: page.getByText(text, { exact: true }) });
  await expect(row('Викторина')).toContainText('Вчера, до 23:59');
  await expect(row('Чистка линзы')).toContainText('Вернули на доработку');
  await expect(row('Чистка линзы')).toContainText('Добавьте фотографии');
  await expect(row('Легенда карты')).toContainText('27 декабря, до полуночи');
  await expect(row('Рельеф кратера')).toContainText('Без срока');
  await expect(row('Сначала пройдите тест')).toContainText('Сегодня, до 23:59');
  await expect(row('Пересдача викторины')).toBeHidden();
  await tasks.locator('summary', { hasText: 'Не назначено вам' }).click();
  await expect(row('Пересдача викторины')).toBeVisible();
  await tasks.getByText('Сдано и закрыто').click();
  await expect(row('Хронология запусков')).toContainText('Оценено');
  await expect(refresh(page)).toBeEnabled();
  await expectAccessible(page);

  await tasks.getByRole('button', { name: /Триместр 2/ }).click();
  await page.getByRole('menuitemcheckbox', { name: /Триместр 1/ }).click();
  await expect(tasks.getByText('Несданных заданий нет')).toBeVisible();
});

test('оценки, посещаемость и новости', async ({ page }) => {
  const campus = await useFakeCampus(page);
  campus.change(({ home }) => {
    const [first] = home.announcements.items;
    if (first) first.body = 'Вход: [campus.example.edu](https://example.com/login), [карта](https://example.com/map)';
  });
  await openApp(page, '/campus/grades');
  await page.getByRole('button', { name: 'Войти' }).click();
  const grades = region(page, 'Оценки');
  await expect(grades.getByRole('progressbar', { name: 'Основы звёздной навигации: итог' })).toContainText('91,5%');
  await expect(grades.locator('ul > li').filter({ hasText: 'Картография Марса' })).toContainText('Оценок ещё нет');
  await expect(region(page, 'Посещаемость')).toContainText('Можно пропустить ещё 1 занятие, порог 70%');
  await expect(refresh(page)).toBeEnabled();
  await expectAccessible(page);

  await tab(page, 'Новости').click();
  await expect(page).toHaveURL(/\/campus\/news$/);
  await page.getByText('Ночь наблюдений переносится').click();
  const link = page.getByRole('link', { name: /campus\.example\.edu\.kz/ });
  await expect(link).toContainText('на самом деле example.com');
  await expect(page.getByRole('link', { name: 'карта', exact: true })).toBeVisible();
  await link.click();
  await expect.poll(() => campus.opened).toEqual(['https://example.com/login']);
  await expect(region(page, 'Уведомления').getByRole('listitem')).toHaveCount(3);
  await expectAccessible(page);
  await region(page, 'Кампус заметил').getByRole('link', { name: 'Показать' }).first().click();
  await expect(region(page, 'Задания')).toBeVisible();
});

test('истёкшая сессия: видны сохранённые данные, после входа всё как прежде', async ({ page }) => {
  const campus = await signIn(page);
  campus.signedIn = false;
  await refreshLater(page);
  await expect(page.getByRole('status').filter({ hasText: 'Сессия кампуса закончилась' })).toBeVisible();
  await expect(page.getByText('Обновлено сегодня в 09:30')).toBeVisible();
  await expect(region(page, 'Сегодня').getByRole('listitem')).toHaveCount(2);
  await expectAccessible(page);
  await page.getByRole('button', { name: 'Войти' }).click();
  await expect(page.getByText('Обновлено сегодня в 09:32')).toBeVisible();
  await expect(page.getByText('Сессия кампуса закончилась')).toHaveCount(0);
});

test('смена формата и пропущенные записи не прячут остальное', async ({ page }) => {
  const campus = await signIn(page);
  campus.change(({ assignments }) => {
    Object.assign(assignments.assignments[1] ?? {}, { deadline: 'когда-нибудь' });
  });
  const grades = campus.site['/ru/grades'];
  if (!grades) throw new Error('Нет страницы оценок');
  grades.body = '<html><body>Новый сайт</body></html>';
  await refreshLater(page);
  await tab(page, 'Оценки').click();
  await expect(region(page, 'Оценки')).toContainText('Сайт кампуса изменился');
  await expect(region(page, 'Оценки')).toContainText('Показано сохранённое сегодня в 09:30');
  await expect(region(page, 'Оценки')).toContainText('91,5%');
  await tab(page, 'Задания').click();
  await expect(region(page, 'Задания')).toContainText('Не удалось прочитать 1 запись');
  await expect(region(page, 'Задания')).toContainText('Рельеф кратера');
  await goTo(page, 'Настройки');
  await page.getByText('Что не прочиталось').click();
  await expect(page.getByText('assignments[].deadline')).toBeVisible();
  await expectAccessible(page);
});

test('без сети и при перегрузке видно последнее сохранённое, кнопка не чаще раза в минуту', async ({ page }) => {
  const campus = await signIn(page);
  const before = campus.asked.length;
  await refresh(page).click();
  await expect(page.getByText(/Ещё раз можно через \d+ с/)).toBeVisible();
  expect(campus.asked).toHaveLength(before);

  campus.failure = { ok: false, reason: 'offline', message: 'Нет сети.' };
  await refreshLater(page, 2);
  await expect(page.getByRole('status').filter({ hasText: 'Нет сети' })).toBeVisible();
  await page.reload();
  await expect(region(page, 'Сегодня').getByRole('listitem')).toHaveCount(2);

  campus.failure = null;
  for (const response of Object.values(campus.site)) response.status = 503;
  await refreshLater(page, 4);
  await expect(page.getByRole('status').filter({ hasText: 'Кампус перегружен' })).toBeVisible();
});

test('пусто: каждая часть говорит об этом словами', async ({ page }) => {
  const campus = await useFakeCampus(page);
  campus.change((props) => {
    props.assignments.assignments = [];
    props.home.announcements.items = [];
    props.home.observations = [];
    props.notifications.items = [];
  });
  await openApp(page, '/campus/assignments');
  await page.getByRole('button', { name: 'Войти' }).click();
  await expect(page.getByText('Заданий нет', { exact: true })).toBeVisible();
  await tab(page, 'Новости').click();
  await expect(page.getByText('Объявлений нет')).toBeVisible();
  await expect(page.getByText('Уведомлений нет')).toBeVisible();
});

test('занятия и сроки видны в «Сегодня» и «Неделе», выход убирает всё', async ({ page }) => {
  const campus = await signIn(page);
  await goTo(page, 'Сегодня');
  const plan = page.locator('[data-widget="today-plan"]');
  await expect(plan).toContainText('Введение в телескопы');
  await expect(page.locator('[data-widget="campus-tasks"]')).toContainText('Викторина');
  await expect(page.locator('[data-widget="campus-next"]')).toContainText('уже идёт');
  await goTo(page, 'Неделя');
  await expect(page.getByRole('button', { name: /Основы звёздной навигации, 11:10–12:50, Практика, А-101/ })).toBeVisible();

  await goTo(page, 'Настройки');
  await page.getByRole('button', { name: 'Выйти из кампуса' }).click();
  await expectAccessible(page);
  await page.getByRole('dialog').getByRole('button', { name: 'Выйти', exact: true }).click();
  await expect(page.getByText('Вход не выполнен.')).toBeVisible();
  expect(campus.signedIn).toBe(false);
  await goTo(page, 'Сегодня');
  await expect(plan).not.toContainText('Введение в телескопы');
  await expect(page.locator('[data-widget="campus-tasks"]')).toContainText('Кампус не подключён');
  await goTo(page, 'Кампус');
  await expect(page.getByText('Войди в кампус')).toBeVisible();
});

test('зоны касания на телефоне не меньше 44px', async ({ page }) => {
  test.skip(!isPhone(page), 'Проверка телефона');
  await signIn(page);
  for (const name of ['Занятия', 'Задания', 'Оценки', 'Новости']) {
    await tab(page, name).click();
    // Раздел рисуется не сразу: без ожидания новости проверялись бы пустыми.
    if (name === 'Новости') await expect(region(page, 'Объявления').locator('summary').first()).toBeVisible();
    const small = await page.locator('main button, main summary, main label, main a').evaluateAll((elements) =>
      elements.flatMap((element) => {
        // Ссылка внутри текста объявления это исключение и по WCAG. Вложения под текстом (`files`) это уже отдельные строки.
        if (element.matches('details p a, details li a') && !element.closest('[class*="files"]')) return [];
        const { width, height } = element.getBoundingClientRect();
        if (width === 0) return [];
        const after = getComputedStyle(element, '::after');
        const area = [Math.max(width, parseFloat(after.width) || 0), Math.max(height, parseFloat(after.height) || 0)];
        return area.some((side) => side < 43.5) ? [`${element.textContent}: ${area.join('×')}`] : [];
      }),
    );
    expect({ name, small }).toEqual({ name, small: [] });
  }
});

test('виджеты в отдельном окне: содержимое не выходит за карточку', async ({ page }) => {
  await signIn(page);
  const sizes = { S: [172, 176], M: [360, 280], L: [460, 460], XL: [760, 420] } as const;
  for (const id of ['campus-next', 'campus-tasks']) {
    for (const [size, [width, height]] of Object.entries(sizes)) {
      if (id === 'campus-tasks' && size === 'XL') continue;
      await page.setViewportSize({ width, height });
      await page.goto(`/widget/${id}?size=${size}`);
      await expect(page.locator('main section')).toContainText(id === 'campus-next' ? 'Введение в телескопы' : 'Викторина');
      const outside = await page.locator('main section').evaluate((card) => {
        const box = card.getBoundingClientRect();
        return [...card.querySelectorAll('span, strong, a, h2')].filter((element) => {
          const own = element.getBoundingClientRect();
          const list = element.closest('ul')?.getBoundingClientRect();
          const isCut = list !== undefined && own.left >= list.right;
          return own.width > 0 && !isCut && (own.right > box.right + 1 || own.bottom > box.bottom + 1);
        }).map((element) => element.textContent);
      });
      expect({ id, size, outside }).toEqual({ id, size, outside: [] });
    }
  }
});

test('маленький виджет: время и подпись видны целиком', async ({ page }) => {
  await signIn(page);
  await page.setViewportSize({ width: 172, height: 176 });
  // 09:30 идёт лекция, 10:51 до практики 19 минут, вечером остаётся срок, ночью завтрашняя пара.
  for (const [time, text] of [['04:30', 'уже идёт'], ['05:51', 'через 19 мин'], ['08:00', 'Сегодня']] as const) {
    await page.clock.setFixedTime(new Date(`2026-12-23T${time}:00Z`));
    await page.goto('/widget/campus-next?size=S');
    const row = page.locator('main li');
    await expect(row).toContainText(text);
    const cut = await row.evaluate((element) => {
      const box = element.getBoundingClientRect();
      return [...element.querySelectorAll('span, strong')]
        .filter((part) => {
          const own = part.getBoundingClientRect();
          return own.right > box.right + 0.5 || own.bottom > box.bottom + 0.5;
        })
        .map((part) => part.textContent);
    });
    expect({ text, cut }).toEqual({ text, cut: [] });
  }
});

test('слово без пробелов не растягивает страницу ни на одной вкладке', async ({ page }) => {
  const word = 'Сверхдлинноеслово'.repeat(12);
  const campus = await useFakeCampus(page);
  campus.change((props) => {
    for (const section of props.schedule.sections) Object.assign(section, { courseTitle: word, instructorNames: [word] });
    for (const grade of props.grades.courseGrades) Object.assign(grade, { courseTitle: word });
    for (const course of props.attendance.courses) Object.assign(course, { courseTitle: word });
    for (const task of props.assignments.assignments) task.title = word;
    for (const item of props.notifications.items) Object.assign(item, { title: word, message: word });
    for (const item of props.home.announcements.items) Object.assign(item, { title: word, body: word });
  });
  await openApp(page, '/campus');
  await page.getByRole('button', { name: 'Войти' }).click();
  await expect(refresh(page)).toBeEnabled();
  for (const name of ['Занятия', 'Задания', 'Оценки', 'Новости']) {
    await tab(page, name).click();
    await expect(page.locator('main section').getByText(word).first()).toBeVisible();
    const outside = await page.locator('main section').evaluateAll((cards) =>
      cards.flatMap((card) => {
        const { right } = card.getBoundingClientRect();
        return [...card.querySelectorAll('*')].filter((part) => part.getBoundingClientRect().right > right + 1).map((part) => part.className);
      }),
    );
    expect({ name, outside }).toEqual({ name, outside: [] });
    await expectNoSideScroll(page);
  }
});

test('очередь на расписании: после обновления причина остаётся в карточке', async ({ page }) => {
  const campus = await useFakeCampus(page);
  const schedule = campus.site['/ru/schedule'];
  if (!schedule) throw new Error('Нет расписания');
  const { finalUrl } = schedule;
  schedule.finalUrl = 'https://campus.example.edu/__queue?next=/ru/schedule';
  await openApp(page, '/campus');
  await page.getByRole('button', { name: 'Войти' }).click();
  // Оценки открытый раздел спрашивает отдельно, и с их ответом общее пояснение исчезает.
  await expect(page.getByText('Обновлено сегодня в 09:30')).toBeVisible();
  await expect(page.getByRole('status').filter({ hasText: 'Кампус поставил в очередь' })).toHaveCount(0);
  await expect(region(page, 'Сегодня')).toContainText('Не обновлено: кампус поставил в очередь');
  schedule.finalUrl = finalUrl;
  await refreshLater(page);
  await expect(region(page, 'Сегодня').getByRole('listitem')).toHaveCount(2);
});
