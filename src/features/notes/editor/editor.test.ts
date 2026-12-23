import { Editor, getSchema } from '@tiptap/core';
import type { Node } from '@tiptap/pm/model';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { newId, repos, store, swatchNames, type JsonValue, type Note } from '@/data';
import { recoverAll } from '../model/journal';
import { unsaved } from '../model/unsaved';
import { deleteFolder, moveFolder, undoDeleteFolder, untrashNote } from '../model/actions';
import { cleanPastedHtml, extensions, isAllowedLink, safeUrl } from './extensions';
import { mergeDocs, mergeTitles, showDoc } from './merge';
import { contentOf, parseDoc, plainTextOf } from './content';
import { NoteSession } from './session';

const schema = getSchema(extensions);
const json = (...lines: string[]): JsonValue => ({
  type: 'doc',
  content: lines.map((text) => ({ type: 'paragraph', ...(text && { content: [{ type: 'text', text }] }) })),
});
const doc = (...lines: string[]): Node => parseDoc(schema, json(...lines));
const text = (node: Node | null) => node && node.textBetween(0, node.content.size, '|');

beforeEach(async () => {
  localStorage.clear();
  sessionStorage.clear();
  await Promise.all(store.db.tables.map((table) => table.clear()));
});

describe('слияние двух правок', () => {
  test('разные места: остаются обе', () => {
    const merged = mergeDocs(doc('один', 'два', 'три'), doc('один!', 'два', 'три'), doc('один', 'два', 'три', 'четыре'));
    expect(text(merged)).toBe('один!|два|три|четыре');
    expect(text(mergeDocs(doc('аб', 'вг', 'де'), doc('аб', 'вг', 'д_е'), doc('а_б', 'вг', 'де')))).toBe('а_б|вг|д_е');
  });

  test('вставки в одно место встают рядом, своя первой', () => {
    expect(text(mergeDocs(doc('один'), doc('один и два'), doc('один и три')))).toBe('один и два и три');
    expect(text(mergeDocs(doc('ааа'), doc('аааа'), doc('ааааа')))).toBe('аааааа');
    expect(text(mergeDocs(doc(''), doc('а'), doc('б')))).toBe('аб');
    expect(text(mergeDocs(doc('аб'), doc('ав', 'гб'), doc('адб')))).toBe('ав|гдб');
  });

  test('обе стороны переделали один участок: автоматически не сводится', () => {
    expect(mergeDocs(doc('старое слово'), doc('новое слово'), doc('другое слово'))).toBeNull();
  });

  test('соседние участки: удаление своей буквы и вставка сразу за ней', () => {
    expect(text(mergeDocs(doc('абв'), doc('аб'), doc('абвг')))).toBe('абг');
  });

  test('названия сводятся так же', () => {
    expect(mergeTitles('План', 'План А', 'Мой План')).toBe('Мой План А');
    expect(mergeTitles('План', 'План А', 'План Б')).toBe('План А Б');
    expect(mergeTitles('План', 'Дом', 'Лес')).toBeNull();
    expect([mergeTitles('а', 'а', 'б'), mergeTitles('а', 'б', 'а')]).toEqual(['б', 'б']);
  });

  test('чужая вставка у самого курсора не разрывает слово', () => {
    const editor = new Editor({ extensions, content: json('сло') as object });
    editor.commands.setTextSelection(4);
    editor.view.dispatch(showDoc(editor.state, parseDoc(editor.schema, json('слочужое'))));
    editor.commands.insertContent('во');
    expect(editor.getText()).toBe('словочужое');
    editor.destroy();
  });

  test('правка только с одной стороны', () => {
    expect(text(mergeDocs(doc('а'), doc('а'), doc('б')))).toBe('б');
    expect(text(mergeDocs(doc('а'), doc('б'), doc('а')))).toBe('б');
  });

  test('чужая правка выше курсора сдвигает его вместе с текстом', () => {
    const editor = new Editor({ extensions, content: json('первая', 'вторая') as object });
    editor.commands.setTextSelection(12);
    const before = editor.state.selection.$head.parentOffset;
    editor.view.dispatch(showDoc(editor.state, parseDoc(editor.schema, json('новая строка', 'первая', 'вторая'))));
    const { $head } = editor.state.selection;
    expect([$head.parent.textContent, $head.parentOffset]).toEqual(['вторая', before]);
    editor.destroy();
  });
});

describe('вставка и ссылки', () => {
  const paste = (html: string) => {
    const editor = new Editor({ extensions, content: cleanPastedHtml(html) });
    const result = { html: editor.getHTML(), text: editor.getText() };
    editor.destroy();
    return result;
  };

  test('скрипты, стили, картинки и обработчики не проходят', () => {
    const { html, text: plain } = paste(
      '<style>p{color:red}</style><script>alert(1)</script><p onclick="x()" style="color:red">Текст<img src=x onerror="alert(1)"></p><iframe src="https://e.com"></iframe><svg><a href="javascript:alert(1)">s</a></svg>',
    );
    expect(plain).toBe('Текст');
    expect(html).toBe('<p>Текст</p>');
  });

  test('опасная ссылка становится текстом, обычная остаётся', () => {
    const { html } = paste(
      '<p><a href="java\nscript:alert(1)">а</a> <a href="data:text/html,x">б</a> <a href="/notes">в</a> <a href="https://example.com/x">г</a></p>',
    );
    expect(html).toContain('а б в ');
    expect(html.match(/<a /g)).toHaveLength(1);
    expect(html).toContain('href="https://example.com/x"');
  });

  test('опасная ссылка из испорченной записи не попадает в адрес', () => {
    const content = {
      type: 'doc',
      content: [{ type: 'paragraph', content: [{ type: 'text', text: 'x', marks: [{ type: 'link', attrs: { href: 'javascript:alert(1)' } }] }] }],
    };
    const editor = new Editor({ extensions, content });
    expect(editor.getHTML()).not.toContain('javascript');
    editor.destroy();
    for (const href of ['javascript:alert(1)', ' javascript:alert(1)', 'JaVa\tScript:alert(1)', 'data:text/html,1', 'file:///c:/x', 'vbscript:x', 'tg://x', '//e.com']) {
      expect([href, isAllowedLink(href), safeUrl(href)]).toEqual([href, false, null]);
    }
    for (const href of ['https://a.kz', 'http://a.kz/b?c', 'a.kz', 'a.kz:8080/b', 'a.kz/b?u=http://c']) {
      expect([href, isAllowedLink(href)]).toEqual([href, true]);
    }
  });

  test('цвет только из палитры, чужое значение не становится стилем', () => {
    const { html } = paste('<p><span data-color="red;background:url(//e)">а</span><mark data-color="pink">б</mark><mark style="background:lime">в</mark></p>');
    expect(html).toBe('<p>а<mark data-color="pink" style="--mark: var(--swatch-pink);" data-mark="highlight">б</mark>в</p>');
    const editor = new Editor({
      extensions,
      content: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'x', marks: [{ type: 'textColor', attrs: { color: 'red;x:y' } }] }] }] },
    });
    expect(editor.getHTML()).toBe('<p><span data-mark="textColor">x</span></p>');
    editor.destroy();
  });

  test.each(['', 'abc', 'NaN', '-', '1e999'])('нумерованный список с start="%s" вставляется с обычного начала', (value) => {
    const html = `<ol start="${value}"><li>а</li></ol><ol start="4"><li>б</li></ol>`;
    expect(paste(html).html.match(/start="\d+"/g)?.at(-1)).toBe('start="4"');
    expect(paste(html).html).not.toContain('NaN');
  });

  test.each([NaN, Infinity, -Infinity])('%s в атрибуте не мешает сохранить запись', async (start) => {
    const bad = schema.nodes.orderedList?.create({ start }, schema.nodes.listItem?.create(null, schema.nodes.paragraph?.create(null, schema.text('а'))));
    if (!bad) throw new Error('Нет списка');
    const broken = schema.topNodeType.create(null, bad);
    const { id } = await repos.notes.create({ title: 'т', content: contentOf(broken) });
    expect(parseDoc(schema, (await repos.notes.get(id))?.content ?? null).firstChild?.attrs.start).toBe(1);
  });

  test('чек-лист из самой «Орбиты» сохраняет отметки при вставке', () => {
    const list = '<ul data-type="taskList"><li data-checked="true" data-type="taskItem"><label><input type="checkbox" checked="checked"><span></span></label><div><p>сделано</p></div></li></ul>';
    expect(paste(list).html).toContain('data-checked="true"');
  });
});

describe('сохранение', () => {
  /** Место на диске кончилось: база отказывает в записи, пока тест не вернёт её. */
  const fillDisk = () =>
    vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(() => {
      throw new DOMException('Нет места', 'QuotaExceededError');
    });
  afterEach(() => vi.restoreAllMocks());

  const start = (record: Note | null, id = record?.id ?? newId()) => {
    const session = new NoteSession({
      id,
      record,
      text: { title: record?.title ?? '', doc: parseDoc(schema, record?.content ?? null) },
      folderId: null,
    });
    const shown: string[] = [];
    const moved: string[] = [];
    const close = session.open({ show: (next) => shown.push(text(next.doc) ?? ''), onMoved: (next) => moved.push(next) });
    return { id, session, shown, moved, close };
  };
  const create = (title: string, ...lines: string[]) => repos.notes.create({ title, content: json(...lines), plainText: lines.join('\n') });
  const texts = async () => (await repos.notes.list({ sort: (a, b) => a.createdAt - b.createdAt })).map((note) => `${note.title}: ${note.plainText}`);

  test('новая запись появляется с первой правкой, пустая не остаётся', async () => {
    const { id, session } = start(null);
    await session.flush();
    expect(await repos.notes.list()).toEqual([]);
    session.change({ doc: doc('привет') });
    await session.flush();
    expect((await repos.notes.get(id))?.plainText).toBe('привет');
  });

  test('набранное во время сохранения не теряется, закрытие дописывает остаток', async () => {
    const { id, session, close } = start(await create('т', 'а'));
    session.change({ doc: doc('аб') });
    const first = session.flush();
    session.change({ doc: doc('абв') });
    close();
    await first;
    await vi.waitFor(async () => expect((await repos.notes.get(id))?.plainText).toBe('абв'));
    await vi.waitFor(() => expect(localStorage).toHaveLength(0));
  });

  test('чужая правка в другом месте сливается', async () => {
    const note = await create('т', 'один', 'два', 'три');
    const { id, session, shown } = start(note);
    session.change({ doc: doc('один!', 'два', 'три') });
    await repos.notes.update(id, { content: json('один', 'два', 'три?'), pinned: true });
    await session.flush();
    expect(await repos.notes.get(id)).toMatchObject({ plainText: 'один!\nдва\nтри?', pinned: true });
    expect(shown).toEqual(['один!|два|три?']);
    expect(await repos.notes.list()).toHaveLength(1);
  });

  test('чужая правка того же места: набранное остаётся, чужая версия лежит копией', async () => {
    const { id, session } = start(await create('т', 'старое слово'));
    session.change({ doc: doc('новое слово') });
    await repos.notes.update(id, { content: json('другое слово'), plainText: 'другое слово' });
    await session.flush();
    expect(await texts()).toEqual(['т: новое слово', 'т (копия): другое слово']);
  });

  test('два окна набирают в одном месте наперегонки: все буквы целы, копий нет', async () => {
    const note = await create('', '');
    const sides = ['абвгдежзик', '0123456789'].map((letters) => {
      const session = new NoteSession({ id: note.id, record: note, text: { title: '', doc: doc('') }, folderId: null });
      let shown = doc('');
      let caret = 1;
      session.open({
        show: (next) => {
          const editor = new Editor({ extensions, content: shown.toJSON() as object });
          editor.commands.setTextSelection(caret);
          editor.view.dispatch(showDoc(editor.state, editor.schema.nodeFromJSON(next.doc.toJSON())));
          caret = editor.state.selection.head;
          editor.destroy();
          shown = next.doc;
        },
        onMoved: () => undefined,
      });
      const type = (letter: string) => {
        shown = shown.replace(caret, caret, doc(letter).slice(1, 2));
        caret += 1;
        session.change({ doc: shown });
      };
      return { session, letters, type };
    });
    for (let index = 0; index < 10; index++) {
      for (const { type, letters } of sides) type(letters[index] ?? '');
      await Promise.all(sides.map(({ session }) => session.flush()));
      const current = await repos.notes.get(note.id);
      if (current && index % 3 === 0) sides.forEach(({ session }) => session.receive(current));
    }
    for (let round = 0; round < 3; round++) for (const { session } of sides) await session.flush();
    const all = await repos.notes.list();
    expect(all).toHaveLength(1);
    expect([...(all[0]?.plainText ?? '')].sort().join('')).toBe([...'абвгдежзик0123456789'].sort().join(''));
  });

  test('новая запись, которую начали и стёрли, в базе не остаётся, а следующая буква её возвращает', async () => {
    const { id, session, close } = start(null);
    session.change({ doc: doc('Я') });
    await session.flush();
    session.change({ doc: doc('') });
    await session.flush();
    expect(await repos.notes.list()).toEqual([]);
    const deleted = await repos.notes.get(id);
    if (deleted) session.receive(deleted);
    expect(session.read()).toMatchObject({ gone: null, title: '' });
    session.change({ doc: doc('Мы') });
    await session.flush();
    expect(await texts()).toEqual([': Мы']);
    session.change({ doc: doc('') });
    await session.flush();
    await repos.notes.get(id);
    close();
    await session.flush();
    expect(await repos.notes.list()).toEqual([]);
    // Старая запись, стёртая до пустой, остаётся: её создали не сейчас.
    const old = start(await create('т', 'один'));
    old.session.change({ title: '', doc: doc('') });
    await old.session.flush();
    expect(await repos.notes.list()).toHaveLength(1);
  });

  test('пустая новая запись с цветом остаётся', async () => {
    const { id, session } = start(null);
    await session.ensure();
    session.receive(await repos.notes.update(id, { color: 'red' }));
    session.change({ doc: doc('Я') });
    await session.flush();
    session.change({ doc: doc('') });
    await session.flush();
    expect(await repos.notes.list()).toHaveLength(1);
  });

  test('пришла версия с незнакомым содержимым: только чтение, базу не трогаем', async () => {
    const note = await create('т', 'один');
    const { id, session } = start(note);
    const content = { type: 'doc', content: [{ type: 'paragraph', attrs: { align: 'center' } }] };
    session.receive(await repos.notes.update(id, { content }));
    expect(session.read().unreadable).toBe(true);
    await session.flush();
    expect((await repos.notes.get(id))?.content).toEqual(content);
  });

  test('после ошибки базы новый редактор забирает набранное, и текст не раздваивается', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const note = await create('т', 'один');
    const first = start(note);
    const disk = fillDisk();
    first.session.change({ doc: doc('один и два') });
    first.close();
    await first.session.flush();
    expect(unsaved.readFailed()).toEqual([{ id: note.id, title: 'т' }]);

    const previous = unsaved.find(note.id);
    if (!previous) throw new Error('Текст потерян');
    const draft = previous.draft();
    expect(draft.content).toEqual(json('один и два'));
    const next = new NoteSession({
      id: note.id,
      record: draft.base,
      text: { title: draft.title, doc: parseDoc(schema, draft.content) },
      saved: { title: 'т', doc: doc('один') },
      folderId: null,
      previous,
    });
    next.open({ show: () => undefined, onMoved: () => undefined });
    expect(localStorage).toHaveLength(1);
    next.change({ doc: doc('один и два и три') });
    await next.flush();
    await next.flush();
    expect(next.read().status).toBe('failed');
    expect(unsaved.readFailed()).toHaveLength(1);
    disk.mockRestore();
    await next.flush();
    expect(next.read().status).toBe('saved');
    expect(await texts()).toEqual(['т: один и два и три']);
    expect(unsaved.readFailed()).toEqual([]);
    expect(localStorage).toHaveLength(0);
  });

  test('стёртую новую запись тем временем дописали в другом окне: чужой текст цел', async () => {
    const { id, session } = start(null);
    session.change({ doc: doc('Я') });
    await session.flush();
    session.change({ doc: doc('') });
    await session.flush();
    await repos.notes.restore(id);
    await repos.notes.update(id, { content: json('чужое'), plainText: 'чужое' });
    session.change({ doc: doc('моё') });
    await session.flush();
    expect(await texts()).toEqual([': моёчужое']);
  });

  /**
   * Возврат в запись, пока прежний редактор повторяет сохранение. Перебираются все порядки шести событий, а запись
   * прежнего редактора в базу задерживается в каждой точке: до и после первого и второго обращения.
   */
  describe('передача текста во время повтора', () => {
    const steps = ['чужая правка', 'починка базы', 'повтор', 'база отпускает', 'возврат', 'набор'] as const;
    type Step = (typeof steps)[number];
    const orders: Step[][] = [];
    const arrange = (done: Step[], rest: readonly Step[]) => {
      if (rest.length === 0) orders.push(done);
      for (const step of rest) {
        if (step === 'набор' && !done.includes('возврат')) continue;
        if (step === 'база отпускает' && !done.includes('повтор')) continue;
        arrange([...done, step], rest.filter((other) => other !== step));
      }
    };
    arrange([], steps);

    async function play(order: readonly Step[], hold: number, foreign: string[], known: boolean) {
      await Promise.all([store.db.notes.clear(), store.db.outbox.clear()]);
      const real = { update: Reflect.get(repos.notes, 'update'), upsert: Reflect.get(repos.notes, 'upsert') };
      let broken = true;
      let open: () => void = () => undefined;
      const gate = new Promise<void>((resolve) => (open = resolve));
      let point = 0;
      let retrying = false;
      const pass = async <T>(write: () => Promise<T>): Promise<T> => {
        const held = retrying;
        if (held && point++ === hold) await gate;
        if (broken) throw new DOMException('нет места', 'QuotaExceededError');
        const settled = await write().then((value) => () => value, (error: unknown) => () => { throw error; });
        if (held && point++ === hold) await gate;
        return settled();
      };
      const update = vi.spyOn(repos.notes, 'update').mockImplementation((id, patch) => pass(() => real.update(id, patch)));
      const upsert = vi.spyOn(repos.notes, 'upsert').mockImplementation((id, input) => pass(() => real.upsert(id, input)));

      const note = await create('т', 'раз', 'два');
      const first = start(note);
      first.session.change({ doc: doc('раз', 'два моё') });
      first.close();
      await first.session.flush();

      /** Что чужая правка заменила, видя это перед собой. Такое исчезает по воле владельца. */
      let replaced = '';
      let next: NoteSession | null = null;
      let shown = doc('');
      const show = (text: { doc: Node }) => (shown = text.doc);
      const tell = async () => {
        const record = await repos.notes.get(note.id);
        if (record && known) next?.receive(record);
      };
      const run: Record<Step, () => unknown> = {
        'чужая правка': () => real.update(note.id, (current) => {
          const lines = (text(parseDoc(schema, current.content)) ?? '').split('|').map((line, index) => {
            const changed = foreign[index]?.replace('*', line) ?? line;
            if (!changed.includes(line)) replaced += line;
            return changed;
          });
          return { content: json(...lines), plainText: lines.join('\n') };
        }),
        'починка базы': () => (broken = false),
        повтор: () => {
          retrying = true;
          void first.session.flush();
          retrying = false;
        },
        'база отпускает': () => open(),
        возврат: async () => {
          const record = (await repos.notes.get(note.id)) ?? note;
          const previous = unsaved.find(note.id);
          const draft = previous?.draft();
          const base = draft?.base ?? record;
          const text = draft ? { title: draft.title, doc: parseDoc(schema, draft.content) } : { title: record.title, doc: parseDoc(schema, record.content) };
          next = new NoteSession({ id: note.id, record: base, text, saved: { title: base.title, doc: parseDoc(schema, base.content) }, folderId: null, previous });
          shown = text.doc;
          next.open({ show, onMoved: () => undefined });
        },
        набор: () => {
          const end = shown.content.size - 1;
          shown = shown.replace(end, end, doc('+набор').slice(1, 7));
          next?.change({ doc: shown });
        },
      };
      for (const step of order) {
        await run[step]();
        await tell();
      }
      const last = next as NoteSession | null;
      if (!last) throw new Error('Не вернулись');
      for (let round = 0; round < 20 && (last.read().status !== 'saved' || round < 3); round++) {
        await last.flush();
        await new Promise((resolve) => setTimeout(resolve));
        const record = await repos.notes.get(note.id);
        if (record) last.receive(record);
      }
      const all = await repos.notes.list();
      const main = await repos.notes.get(note.id);
      update.mockRestore();
      upsert.mockRestore();
      return { replaced, status: last.read().status, main: text(parseDoc(schema, main?.content ?? null)) ?? '', shown: text(shown) ?? '', all: all.map((item) => text(parseDoc(schema, item.content)) ?? '') };
    }

    const count = (where: string, word: string) => where.split(word).length - 1;

    test.each([
      ['другой абзац', ['* чужое'], 0],
      ['то же место', ['*', '* чужое'], 0],
      ['тот же абзац заменён', ['*', 'чужое'], 1],
    ] as const)('чужая правка: %s', async (kind, foreign, copies) => {
      vi.spyOn(console, 'error').mockImplementation(() => undefined);
      expect(orders).toHaveLength(180);
      const wrong: unknown[] = [];
      for (const [index, order] of orders.entries()) {
        for (let hold = 0; hold < 4; hold++) {
          // Обычно каждый порядок с одной из точек задержки, полный перебор: NOTES_ORDERS=all.
          if (process.env.NOTES_ORDERS !== 'all' && (index + kind.length) % 4 !== hold) continue;
          const end = await play(order, hold, [...foreign], (index >> 2) % 2 === 0);
          const words = ['моё', 'чужое', 'набор'];
          const good =
            end.status === 'saved' &&
            end.shown === end.main &&
            words.every((word) => end.all.some((item) => item.includes(word)) || end.replaced.includes(word)) &&
            end.all.every((item) => words.every((word) => count(item, word) <= 1)) &&
            end.all.length <= 1 + copies &&
            (copies > 0 || words.every((word) => count(end.main, word) === 1));
          if (!good) wrong.push({ order: order.join(', '), hold, ...end });
        }
      }
      expect(wrong.length, JSON.stringify(wrong.slice(0, 4), null, 1)).toBe(0);
    }, 120_000);
  });

  test('окно упало во время передачи: прежнее сохранение успело, набранное дописывается без второй копии', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const note = await create('т', 'раз');
    const first = start(note);
    const disk = fillDisk();
    first.session.change({ doc: doc('раз моё') });
    first.close();
    await first.session.flush();
    disk.mockRestore();
    const previous = unsaved.find(note.id);
    if (!previous) throw new Error('Текст потерян');
    const next = new NoteSession({ id: note.id, record: note, text: { title: 'т', doc: doc('раз моё') }, saved: { title: 'т', doc: doc('раз') }, folderId: null, previous });
    next.open({ show: () => undefined, onMoved: () => undefined });
    next.change({ doc: doc('раз моё и ещё') });
    const left = { ...localStorage };
    await next.flush();
    // Как если бы вторая запись не успела: в базе текст прежнего редактора, в журнале новый.
    await store.db.notes.put({ ...note, content: json('раз моё'), plainText: 'раз моё' });
    for (const [key, value] of Object.entries(left)) localStorage.setItem(key, String(value));
    await recoverAll();
    expect(await texts()).toEqual(['т: раз моё и ещё']);
  });

  test('освобождённое место в журнале не занимается снова: другое окно могло ждать его в очереди', async () => {
    const { session } = start(await create('т', 'один'));
    session.change({ doc: doc('один и') });
    const [before] = Object.keys(localStorage);
    await session.flush();
    session.change({ doc: doc('один и два') });
    expect(Object.keys(localStorage)).toHaveLength(1);
    expect(Object.keys(localStorage)[0]).not.toBe(before);
    await session.flush();
  });

  test('журнал полон: текст ложится в запасное место и сразу в базу', async () => {
    const setItem = Reflect.get(Storage.prototype, 'setItem');
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, key, value) {
      if (this === localStorage) throw new DOMException('Нет места', 'QuotaExceededError');
      setItem.call(this, key, value);
    });
    const { id, session } = start(await create('т', 'один'));
    session.change({ doc: doc('один и два') });
    expect(sessionStorage).toHaveLength(1);
    await vi.waitFor(async () => expect((await repos.notes.get(id))?.plainText).toBe('один и два'), { timeout: 250, interval: 5 });
    await vi.waitFor(() => expect(sessionStorage).toHaveLength(0));
  });

  test('без своих правок чужая версия просто показывается', async () => {
    const { id, session, shown } = start(await create('т', 'один'));
    session.receive(await repos.notes.update(id, { title: 'новое', content: json('один', 'два') }));
    expect(shown).toEqual(['один|два']);
    expect(session.read()).toEqual({ title: 'новое', status: 'saved', gone: null, unreadable: false });
  });

  test('удалённая запись возвращается вместе с набранным, и не в корзину', async () => {
    const { id, session } = start(await create('т', 'один'));
    await repos.notes.update(id, { trashedAt: 5 });
    await repos.notes.softDelete(id);
    session.change({ doc: doc('один и два') });
    await session.flush();
    expect(await repos.notes.get(id)).toMatchObject({ plainText: 'один и два', deletedAt: null, trashedAt: null });
  });

  test('запись новее этой версии: текст уходит в новую, правка продолжается в ней', async () => {
    const note = await create('т', 'один');
    const { id, session, moved } = start(note);
    await store.applyRemote('notes', [{ ...note, color: 'ультрафиолет', updatedAt: Date.now() + 1000, deviceId: 'я' }]);
    session.change({ doc: doc('один и два') });
    await session.flush();
    session.change({ doc: doc('один и два и три') });
    await session.flush();
    expect(moved).toHaveLength(1);
    expect((await repos.notes.get(id))?.plainText).toBe('один');
    expect(await repos.notes.get(moved[0] ?? '')).toMatchObject({ title: 'т (копия)', plainText: 'один и два и три', conflictOf: id });
  });

  test('база не отвечает: текст ждёт в журнале и сохраняется повтором', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { id, session } = start(await create('т', 'один'));
    const broken = vi.spyOn(repos.notes, 'update').mockRejectedValueOnce(new Error('нет места'));
    session.change({ doc: doc('один и два') });
    await session.flush();
    expect(session.read().status).toBe('failed');
    expect(localStorage).toHaveLength(1);
    broken.mockRestore();
    await session.flush();
    expect(session.read().status).toBe('saved');
    expect((await repos.notes.get(id))?.plainText).toBe('один и два');
    expect(localStorage).toHaveLength(0);
  });

  test('запись с незнакомым содержимым не открывается на правку', () => {
    expect(() => parseDoc(schema, { type: 'doc', content: [{ type: 'hologram' }] })).toThrow();
    expect(() => parseDoc(schema, 5)).toThrow();
    expect(contentOf(parseDoc(schema, null))).toBeNull();
    expect(plainTextOf(doc('а', '', 'б'))).toBe('а\n\nб');
  });

  describe('содержимое версии новее', () => {
    const paragraph = (extra: object) => ({ type: 'paragraph', content: [{ type: 'text', text: 'x' }], ...extra });
    const marked = (...marks: object[]) => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'x', marks }] }] });
    const item = (attrs: object) => ({ type: 'doc', content: [{ type: 'taskList', content: [{ type: 'taskItem', attrs, content: [paragraph({})] }] }] });

    const unknown: [string, unknown][] = [
      ['корень не документ', { type: 'text', text: 'x' }],
      ['корень абзац', paragraph({})],
      ['поле документа', { type: 'doc', content: [paragraph({})], version: 2 }],
      ['атрибут документа', { type: 'doc', attrs: { lang: 'kk' }, content: [paragraph({})] }],
      ['атрибут пункта', item({ checked: false, due: '2027-01-01' })],
      ['атрибут пункта со значением null', item({ checked: false, due: null })],
      ['выравнивание абзаца', { type: 'doc', content: [paragraph({ attrs: { textAlign: 'center' } })] }],
      ['поле узла', { type: 'doc', content: [paragraph({ comment: 1 })] }],
      ['поле текста', { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'x', id: 1 }] }] }],
      ['метка', marked({ type: 'glow' })],
      ['атрибут метки', marked({ type: 'highlight', attrs: { color: 'red', style: 'wave' } })],
      ['поле метки', marked({ type: 'bold', since: 1 })],
      ['метка на абзаце', { type: 'doc', content: [paragraph({ marks: [{ type: 'bold' }] })] }],
      ['узел', { type: 'doc', content: [{ type: 'hologram' }] }],
      ['глубоко внутри', { type: 'doc', content: [{ type: 'bulletList', content: [{ type: 'listItem', content: [paragraph({ attrs: { dir: 'rtl' } })] }] }] }],
    ];
    test.each(unknown)('%s: не открывается на правку', (_, content) => {
      expect(() => parseDoc(schema, content as JsonValue)).toThrow();
    });

    test('другой порядок ключей и меток, пропущенные значения по умолчанию, пустые списки и дробный текст: не помеха', () => {
      const content = {
        content: [
          { type: 'orderedList', content: [{ content: [paragraph({ marks: [], attrs: {} })], type: 'listItem' }] },
          { type: 'taskList', content: [{ type: 'taskItem', content: [paragraph({})] }] },
          { type: 'paragraph', content: [] },
          {
            type: 'paragraph',
            content: [
              { text: 'а', type: 'text', marks: [{ type: 'italic' }, { type: 'bold' }] },
              { type: 'text', marks: [{ type: 'bold' }, { type: 'italic' }], text: 'б' },
              { type: 'text', text: 'в', marks: [{ type: 'link', attrs: { href: 'https://a.kz' } }] },
              { type: 'text', text: 'г' },
              { type: 'text', text: 'д', marks: [] },
            ],
          },
        ],
        type: 'doc',
      };
      expect(parseDoc(schema, content as JsonValue).textContent).toBe('xxабвгд');
    });
  });

  test('всё, что умеет сам редактор, после базы открывается на правку', async () => {
    const editor = new Editor({ extensions });
    // Одинаковая последовательность «случайных» действий при каждом запуске.
    let seed = 7;
    const random = (limit: number) => (seed = (seed * 48271) % 2147483647) % limit;
    const swatch = () => swatchNames[random(swatchNames.length)] ?? 'red';
    const actions: (() => unknown)[] = [
      () => editor.commands.toggleBold(),
      () => editor.commands.toggleItalic(),
      () => editor.commands.toggleUnderline(),
      () => editor.commands.toggleStrike(),
      () => editor.commands.toggleTaskList(),
      () => editor.commands.toggleBulletList(),
      () => editor.commands.toggleOrderedList(),
      () => editor.commands.toggleHeading({ level: 2 }),
      () => editor.commands.toggleHeading({ level: 3 }),
      () => editor.commands.setSwatch('textColor', swatch()),
      () => editor.commands.setSwatch('highlight', swatch()),
      () => editor.commands.setSwatch('highlight', null),
      () => editor.commands.setLink({ href: 'https://example.com/?a=1' }),
      () => editor.commands.setHardBreak(),
      () => editor.commands.updateAttributes('taskItem', { checked: true }),
      () => editor.commands.sinkListItem('taskItem') || editor.commands.sinkListItem('listItem'),
      () => editor.commands.splitListItem('taskItem') || editor.commands.splitListItem('listItem') || editor.commands.splitBlock(),
      () => editor.commands.insertContent(['слово ', 'қазақша ', 'a', '😀'][random(4)] ?? ''),
      () => editor.commands.insertContent(['слово ', 'https://a.kz ', 'б'][random(3)] ?? ''),
      () => editor.commands.insertContent(cleanPastedHtml('<h1>З</h1><ol start="4" type="a"><li>п</li></ol><a href="https://a.kz" title="т" class="к" target="_self" rel="me">с</a><p style="text-align:center">ц<br>р</p><mark data-color="pink">м</mark>')),
      () => {
        const size = editor.state.doc.content.size;
        const [a, b] = [random(size + 1), random(size + 1)].sort((x, y) => x - y) as [number, number];
        return editor.commands.setTextSelection({ from: a, to: b });
      },
      () => editor.commands.deleteSelection(),
      () => editor.commands.undo(),
    ];
    const used = new Set<string>();
    for (let step = 0; step < 700; step++) {
      actions[random(actions.length)]?.();
      const { doc: now } = editor.state;
      now.descendants((node) => {
        used.add(node.type.name);
        node.marks.forEach((mark) => used.add(mark.type.name));
      });
      expect(parseDoc(schema, JSON.parse(JSON.stringify(contentOf(now))) as JsonValue).eq(schema.nodeFromJSON(now.toJSON()))).toBe(true);
      if (step % 100 === 0) {
        const { id } = await repos.notes.create({ content: contentOf(now) });
        parseDoc(schema, (await repos.notes.get(id))?.content ?? null);
      }
      if (now.content.size > 1_500) editor.commands.clearContent();
    }
    // Проверены все узлы и метки схемы: новую в редакторе без проверки не добавить.
    expect([...used].sort()).toEqual([...Object.keys(schema.nodes), ...Object.keys(schema.marks)].filter((name) => name !== 'doc').sort());
    editor.destroy();
  }, 30_000);

  describe('после обрыва', () => {
    /** Окно закрыли, не дождавшись базы. */
    const crash = (record: Note | null, next: Node, id?: string) => {
      const { session, id: noteId } = start(record, id);
      session.change({ doc: next });
      return noteId;
    };
    beforeEach(() => vi.useFakeTimers({ toFake: ['setTimeout'] }));
    afterEach(() => vi.useRealTimers());

    test('новая и правленая запись дописываются, журнал пустеет', async () => {
      const old = crash(await create('т', 'один'), doc('один и два'));
      const fresh = crash(null, doc('новая'));
      await recoverAll();
      expect((await repos.notes.get(old))?.plainText).toBe('один и два');
      expect((await repos.notes.get(fresh))?.plainText).toBe('новая');
      expect(localStorage).toHaveLength(0);
    });

    test('цвет поменяли в другом окне: это не конфликт. Поменяли текст: остаются обе версии', async () => {
      const note = await create('т', 'один');
      crash(note, doc('один и два'));
      await repos.notes.update(note.id, { color: 'red' });
      await recoverAll();
      expect(await texts()).toEqual(['т: один и два']);

      crash((await repos.notes.get(note.id)) ?? null, doc('моё'));
      await repos.notes.update(note.id, { content: json('чужое'), plainText: 'чужое' });
      await recoverAll();
      expect((await texts()).sort()).toEqual(['т (копия): моё', 'т: чужое']);
    });

    test('база не принимает перенос: текст виден, ждёт и доезжает сам', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => undefined);
      const note = await create('т', 'один');
      crash(note, doc('один и два'));
      const fresh = crash(null, doc('новая'));
      const disk = fillDisk();
      await recoverAll();
      const waiting = unsaved.readFailed().map(({ id }) => id).sort();
      expect(waiting).toEqual([note.id, fresh].sort());
      expect(localStorage).toHaveLength(2);
      disk.mockRestore();
      await vi.advanceTimersByTimeAsync(5_100);
      await vi.waitFor(async () => expect((await texts()).sort()).toEqual([': новая', 'т: один и два']));
      await vi.waitFor(() => expect([unsaved.readFailed().length, localStorage.length]).toEqual([0, 0]));
    });

    test('испорченная строка журнала не мешает остальным', async () => {
      localStorage.setItem('orbita.notes.unsaved.x', '{');
      const id = crash(null, doc('цела'));
      await recoverAll();
      expect((await repos.notes.get(id))?.plainText).toBe('цела');
      expect(localStorage).toHaveLength(0);
    });
  });
});

describe('папки', () => {
  test('удаление: вложенные папки удаляются, записи идут в корзину, отмена возвращает всё', async () => {
    const outer = await repos.folders.create({ name: 'а' });
    const inner = await repos.folders.create({ name: 'б', parentId: outer.id });
    const note = await repos.notes.create({ title: 'т', folderId: inner.id });
    const other = await repos.notes.create({ title: 'чужая' });
    const removed = await deleteFolder(outer.id);
    expect(await repos.folders.list()).toEqual([]);
    expect((await repos.notes.get(note.id))?.trashedAt).not.toBeNull();
    expect((await repos.notes.get(other.id))?.trashedAt).toBeNull();
    await undoDeleteFolder(removed);
    expect(await repos.folders.list()).toHaveLength(2);
    expect(await repos.notes.get(note.id)).toMatchObject({ trashedAt: null, folderId: inner.id });

    await deleteFolder(outer.id);
    await untrashNote(note.id);
    expect(await repos.notes.get(note.id)).toMatchObject({ trashedAt: null, folderId: null });
  });

  test('перенос внутрь себя отклоняется', async () => {
    const outer = await repos.folders.create({ name: 'а' });
    const inner = await repos.folders.create({ name: 'б', parentId: outer.id });
    await expect(moveFolder(outer.id, inner.id)).rejects.toThrow('внутрь');
    await moveFolder(inner.id, null);
    await moveFolder(outer.id, inner.id);
    expect((await repos.folders.get(outer.id))?.parentId).toBe(inner.id);
  });
});
