import { Editor, getSchema } from '@tiptap/core';
import type { Node } from '@tiptap/pm/model';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { newId, repos, store, type JsonValue, type Note } from '@/data';
import { recoverAll } from '../model/journal';
import { deleteFolder, moveFolder, undoDeleteFolder, untrashNote } from '../model/actions';
import { cleanPastedHtml, extensions, isAllowedLink, safeUrl } from './extensions';
import { mergeDocs, showDoc } from './merge';
import { contentOf, NoteSession, parseDoc, plainTextOf } from './session';

const schema = getSchema(extensions);
const json = (...lines: string[]): JsonValue => ({
  type: 'doc',
  content: lines.map((text) => ({ type: 'paragraph', ...(text && { content: [{ type: 'text', text }] }) })),
});
const doc = (...lines: string[]): Node => parseDoc(schema, json(...lines));
const text = (node: Node | null) => node && node.textBetween(0, node.content.size, '|');

beforeEach(async () => {
  localStorage.clear();
  await Promise.all(store.db.tables.map((table) => table.clear()));
});

describe('слияние двух правок', () => {
  test('разные места: остаются обе', () => {
    const merged = mergeDocs(doc('один', 'два', 'три'), doc('один!', 'два', 'три'), doc('один', 'два', 'три', 'четыре'));
    expect(text(merged)).toBe('один!|два|три|четыре');
    expect(text(mergeDocs(doc('аб', 'вг', 'де'), doc('аб', 'вг', 'д_е'), doc('а_б', 'вг', 'де')))).toBe('а_б|вг|д_е');
  });

  test('одно место: автоматически не сводится', () => {
    expect(mergeDocs(doc('один'), doc('один и два'), doc('один и три'))).toBeNull();
    expect(mergeDocs(doc('ааа'), doc('аааа'), doc('ааааа'))).toBeNull();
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
    const { id, session } = start(await create('т', 'один'));
    session.change({ doc: doc('один и два') });
    await repos.notes.update(id, { content: json('один и три'), plainText: 'один и три' });
    await session.flush();
    expect(await texts()).toEqual(['т: один и два', 'т (копия): один и три']);
  });

  test('без своих правок чужая версия просто показывается', async () => {
    const { id, session, shown } = start(await create('т', 'один'));
    session.receive(await repos.notes.update(id, { title: 'новое', content: json('один', 'два') }));
    expect(shown).toEqual(['один|два']);
    expect(session.read()).toEqual({ title: 'новое', status: 'saved', gone: null });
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
