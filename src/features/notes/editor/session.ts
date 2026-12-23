import type { Node, Schema } from '@tiptap/pm/model';
import {
  atomically,
  deriveId,
  newId,
  RecordDeletedError,
  RecordOutdatedError,
  repos,
  type InputOf,
  type JsonValue,
  type Note,
} from '@/data';
import { showToast } from '@/design';
import { closing, copyTitle, fingerprint, openJournal } from '../model/journal';
import { mergeDocs } from './merge';

export interface NoteText {
  title: string;
  doc: Node;
}

export interface SessionState {
  title: string;
  /** `failed`: база не приняла запись, повтор через несколько секунд, текст пока в журнале. */
  status: 'saved' | 'saving' | 'failed';
  /** Запись в корзине или удалена, а несохранённого нет: править её нельзя, пока не вернут. */
  gone: 'trashed' | 'deleted' | null;
}

export interface SessionView {
  /** Показать в редакторе текст, пришедший не от владельца. */
  show: (text: NoteText) => void;
  /** Правка продолжается в новой записи: старую эта версия приложения менять не может. */
  onMoved: (id: string) => void;
}

/** Запись в базе уже не та, поверх которой шла правка. */
class ChangedElsewhere extends Error {
  readonly current: Note;
  constructor(current: Note) {
    super('Запись изменили в другом месте');
    this.current = current;
  }
}

const saveDelay = 300;
const retryDelay = 5_000;

/** `null` у пустой записи, как договорено в схеме. */
export const contentOf = (doc: Node): JsonValue =>
  doc.childCount === 1 && doc.firstChild?.type.name === 'paragraph' && doc.firstChild.childCount === 0
    ? null
    : (doc.toJSON() as JsonValue);

/** Текст без разметки: по строке на абзац и пункт списка. */
export const plainTextOf = (doc: Node): string => doc.textBetween(0, doc.content.size, '\n', '\n').trim();

/** Документ из базы. Бросает исключение, если в нём есть то, чего эта версия не знает: молча терять нельзя. */
export function parseDoc(schema: Schema, content: JsonValue): Node {
  if (content === null) return schema.topNodeType.createAndFill() ?? schema.node('doc');
  const doc = schema.nodeFromJSON(content);
  doc.check();
  return doc;
}

const isNewer = (a: Note, b: Note | null) =>
  !b || a.updatedAt > b.updatedAt || (a.updatedAt === b.updatedAt && a.deviceId > b.deviceId);

/**
 * Одна открытая запись: что набрано, что сохранено и что лежит в базе.
 * Живёт отдельно от React: сохранение доходит до конца и после закрытия редактора.
 */
export class NoteSession {
  id: string;

  private readonly schema: Schema;
  private readonly folderId: string | null;
  private readonly journal = openJournal();
  private text: NoteText;
  /** Последний текст, общий у редактора и базы. */
  private saved: NoteText;
  private savedPrint: string;
  /** Запись, поверх которой идёт правка. `null`: в базе её ещё нет. */
  private base: Note | null;
  private latest: Note | null = null;
  private sending: string | null = null;
  private running: Promise<void> | null = null;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private view: SessionView | null = null;
  private listeners = new Set<() => void>();
  private state: SessionState;

  constructor({ id, record, text, folderId }: { id: string; record: Note | null; text: NoteText; folderId: string | null }) {
    this.id = id;
    this.base = record;
    this.text = this.saved = text;
    this.schema = text.doc.type.schema;
    this.savedPrint = fingerprint(record?.title ?? '', record?.content ?? null);
    this.folderId = record?.folderId ?? folderId;
    this.state = this.next('saved');
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };
  read = (): SessionState => this.state;

  private get dirty(): boolean {
    return this.text.title !== this.saved.title || !this.text.doc.eq(this.saved.doc);
  }

  /** Смотрим на запись, которую сессия уже приняла: устаревшая из живого запроса прервала бы набор. */
  private next(status: SessionState['status']): SessionState {
    const { base } = this;
    const gone = status !== 'saved' || !base ? null : base.deletedAt !== null ? 'deleted' : base.trashedAt !== null ? 'trashed' : null;
    return { title: this.text.title, status, gone };
  }

  private emit(status: SessionState['status']): void {
    const next = this.next(status);
    const { title, status: before, gone } = this.state;
    if (title === next.title && before === next.status && gone === next.gone) return;
    this.state = next;
    this.listeners.forEach((listener) => listener());
  }

  /** Правка владельца. */
  change(patch: Partial<NoteText>): void {
    this.text = { ...this.text, ...patch };
    this.note();
    this.emit(this.dirty ? (this.state.status === 'failed' ? 'failed' : 'saving') : 'saved');
    if (this.dirty) this.schedule(saveDelay);
  }

  /** Синхронно: даже если окно закроют прямо сейчас, текст уже на диске. */
  private note(): void {
    if (!this.dirty && !this.running) {
      this.journal.clear();
      return;
    }
    const { title, doc } = this.text;
    this.journal.write({
      id: this.id,
      title,
      content: contentOf(doc),
      plainText: plainTextOf(doc),
      folderId: this.folderId,
      over: this.base || this.sending ? [this.savedPrint, ...(this.sending ? [this.sending] : [])] : [],
    });
  }

  /** Не откладывает уже назначенное сохранение: при непрерывном наборе база обновляется каждые 300 мс. */
  private schedule(delay: number): void {
    this.timer ??= setTimeout(() => void this.flush(), delay);
  }

  /** Подключает редактор. Возвращает закрытие: оно сохраняет остаток. */
  open(view: SessionView): () => void {
    this.view = view;
    return () => this.close();
  }

  private close(): void {
    this.view = null;
    const { id } = this;
    const done = this.finish().finally(() => {
      if (closing.get(id) === done) closing.delete(id);
    });
    closing.set(id, done);
  }

  private async finish(): Promise<void> {
    do await this.flush();
    while (this.dirty && this.state.status !== 'failed');
  }

  /** Сохраняет сейчас. `create`: записать и пустую, например чтобы поставить ей цвет. */
  flush(create = false): Promise<void> {
    clearTimeout(this.timer);
    this.timer = undefined;
    this.running ??= this.save(create).finally(() => {
      this.running = null;
      const { latest } = this;
      this.latest = null;
      if (latest) this.receive(latest);
      if (!this.dirty) this.note();
      else this.schedule(saveDelay);
    });
    return this.running;
  }

  private async save(create: boolean): Promise<void> {
    while (this.dirty || (create && !this.base)) {
      const sent = this.text;
      const fields = { title: sent.title, content: contentOf(sent.doc), plainText: plainTextOf(sent.doc) };
      this.sending = fingerprint(fields.title, fields.content);
      this.note();
      try {
        this.adopt(await this.write(fields), sent);
      } catch (error) {
        try {
          await this.recover(error, fields);
          continue;
        } catch (failure) {
          this.fail(failure);
          return;
        }
      } finally {
        this.sending = null;
      }
      if (this.dirty && this.view) {
        this.note();
        this.schedule(saveDelay);
        return;
      }
    }
    this.emit(this.dirty ? 'saving' : 'saved');
  }

  private write(fields: Pick<Note, 'title' | 'content' | 'plainText'>): Promise<Note> {
    const { base } = this;
    if (!base) return repos.notes.upsert(this.id, { ...fields, folderId: this.folderId } satisfies InputOf<'notes'>);
    return repos.notes.update(this.id, (current) => {
      if (current.updatedAt !== base.updatedAt || current.deviceId !== base.deviceId) throw new ChangedElsewhere(current);
      return fields;
    });
  }

  private adopt(record: Note, text: NoteText): void {
    this.base = record;
    this.saved = text;
    this.savedPrint = fingerprint(record.title, record.content);
  }

  /** Ожидаемые причины отказа. После них сохранение повторяется. Остальное бросает дальше. */
  private async recover(error: unknown, fields: Pick<Note, 'title' | 'content' | 'plainText'>): Promise<void> {
    if (error instanceof ChangedElsewhere) {
      await this.combine(error.current);
      return;
    }
    if (error instanceof RecordDeletedError) {
      // Возвращается туда, где была, а не в корзину, из которой её удалили.
      const back = await atomically(async () => {
        await repos.notes.restore(this.id);
        return repos.notes.update(this.id, { trashedAt: null });
      });
      await this.combine(back);
      showToast({ text: 'Эту запись удалили в другом месте. Твой текст сохранён, запись вернулась.' });
      return;
    }
    if (error instanceof RecordOutdatedError) {
      const { base } = this;
      const id = newId();
      const title = copyTitle(fields.title);
      const record = await repos.notes.upsert(id, {
        ...fields,
        title,
        folderId: base?.folderId ?? this.folderId,
        color: base?.color ?? null,
        conflictOf: this.id,
      });
      this.id = id;
      this.adopt(record, { title, doc: parseDoc(this.schema, fields.content) });
      // Пока шла запись, могли печатать дальше: название меняем, только если его не трогали.
      if (this.text.title === fields.title) this.text = { ...this.text, title };
      this.view?.show(this.text);
      this.view?.onMoved(id);
      showToast({
        tone: 'danger',
        text: 'Обнови приложение: эту запись изменила более новая версия. Твой текст сохранён отдельной записью.',
      });
      return;
    }
    throw error;
  }

  /** Сводит набранное с тем, что лежит в базе. Не сводится: версия из базы остаётся копией. */
  private async combine(current: Note): Promise<void> {
    if (this.takeOver(current)) return;
    // id как у копий синхронизации: одна и та же версия не сохранится дважды.
    const id = deriveId('note-conflict', current.id, current.updatedAt, current.deviceId);
    if (!(await repos.notes.get(id))) {
      const { title, content, plainText, folderId, color, order } = current;
      await repos.notes.upsert(id, { title: copyTitle(title), content, plainText, folderId, color, order, conflictOf: current.id });
    }
    this.base = current;
    this.savedPrint = fingerprint(current.title, current.content);
    showToast({ text: 'Запись правили в двух местах сразу. Другая версия лежит рядом копией.' });
  }

  /** Принимает версию из базы без потерь или возвращает `false`, ничего не меняя. */
  private takeOver(current: Note): boolean {
    let doc: Node;
    try {
      doc = parseDoc(this.schema, current.content);
    } catch {
      return false;
    }
    const { text, saved } = this;
    const merged = mergeDocs(saved.doc, text.doc, doc);
    const titleClash = text.title !== saved.title && current.title !== saved.title && text.title !== current.title;
    if (!merged || titleClash) return false;
    this.adopt(current, { title: current.title, doc });
    const next = { title: text.title === saved.title ? current.title : text.title, doc: merged };
    if (next.title !== text.title || !merged.eq(text.doc)) {
      this.text = next;
      this.view?.show(next);
    }
    return true;
  }

  /** Новая версия записи из базы: своя, из другого окна или с сервера. */
  receive(record: Note): void {
    if (record.id !== this.id || !isNewer(record, this.base)) return;
    if (this.running) {
      if (isNewer(record, this.latest)) this.latest = record;
      return;
    }
    if (this.dirty) {
      void this.flush();
      return;
    }
    // Удалённая запись остаётся на экране, над ней кнопка «Вернуть».
    if (record.deletedAt !== null) this.base = record;
    else if (!this.takeOver(record)) return;
    this.emit('saved');
  }

  /** Записывает пустую новую запись, если ей нужно поставить цвет или закрепить. */
  async ensure(): Promise<string> {
    while (!this.base && this.state.status !== 'failed') await this.flush(true);
    return this.id;
  }

  private fail(error: unknown): void {
    console.error('Заметки: текст не сохранён в базе', error);
    if (this.state.status !== 'failed') {
      showToast({ tone: 'danger', text: 'Не получилось сохранить запись. Не закрывай окно, повторяю попытку.' });
    }
    this.emit('failed');
    this.schedule(retryDelay);
  }
}
