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

  test('журнал полон: текст ложится в запасное место и сразу в базу', async () => {
    const setItem = Storage.prototype.setItem;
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
      let doc: Node | null = null;
      try {
        doc = parseDoc(schema, content as JsonValue);
      } catch {
        return;
      }
      // Метку на абзаце схема умеет хранить: важно, что она на месте.
      expect(doc.toJSON()).toEqual(content);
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
