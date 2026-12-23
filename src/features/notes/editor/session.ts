import type { Node } from '@tiptap/pm/model';
import { atomically, deriveId, newId, RecordDeletedError, RecordOutdatedError, repos, type InputOf, type Note } from '@/data';
import { showToast } from '@/design';
import { closing, copyTitle, fingerprint, openJournal, retryDelay } from '../model/journal';
import { unsaved, type Draft, type Handover, type Holder } from '../model/unsaved';
import { isBlank } from '../model/view';
import { contentOf, parseDoc, plainTextOf } from './content';
import { mergeDocs, mergeTitles } from './merge';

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
  /** Пришла версия, которую это приложение понимает не целиком: только чтение. */
  unreadable: boolean;
}

export interface SessionView {
  /** Показать в редакторе текст, пришедший не от владельца. */
  show: (text: NoteText) => void;
  /** Правка продолжается в новой записи: старую эта версия приложения менять не может. */
  onMoved: (id: string) => void;
}

type Fields = Pick<Note, 'title' | 'content' | 'plainText'>;

/** Запись в базе уже не та, поверх которой шла правка. */
class ChangedElsewhere extends Error {
  readonly current: Note;
  constructor(current: Note) {
    super('Запись изменили в другом месте');
    this.current = current;
  }
}

const saveDelay = 300;

const isNewer = (a: Note, b: Note | null) =>
  !b || a.updatedAt > b.updatedAt || (a.updatedAt === b.updatedAt && a.deviceId > b.deviceId);

/**
 * Одна открытая запись: что набрано, что сохранено и что лежит в базе.
 * Живёт отдельно от React: сохранение доходит до конца и после закрытия редактора.
 */
export class NoteSession implements Holder {
  id: string;

  private readonly journal = openJournal();
  /** Создана в этом редакторе: если всё стереть, в базе её не остаётся. */
  private readonly fresh: boolean;
  private readonly conflictOf: string | null;
  private folderId: string | null;
  private text: NoteText;
  /** Последний текст, общий у редактора и базы. */
  private saved: NoteText;
  private savedPrint: string;
  /** Запись, поверх которой идёт правка. `null`: в базе её нет. */
  private base: Note | null = null;
  /** Новая запись, которую начали и стёрли. Первая же буква вернёт её с тем же id. */
  private discarded: Note | null = null;
  /** Версия, поверх которой пишем, но которую не показали: сначала копия. */
  private owed: Note | null = null;
  /** Пока прежний владелец дописывает своё: что он мог оставить в базе. */
  private inherited: string[] = [];
  private latest: Note | null = null;
  private sending: string | null = null;
  private running: Promise<void> | null = null;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private view: SessionView | null = null;
  /** У кого забрать несохранённый текст, когда редактор покажется. */
  private previous: Holder | null;
  private retired = false;
  private unreadable = false;
  private listeners = new Set<() => void>();
  private state: SessionState;

  constructor(options: {
    id: string;
    record: Note | null;
    /** Текст на экране. */
    text: NoteText;
    /** Текст `record`, если на экране другой: несохранённый. */
    saved?: NoteText;
    folderId: string | null;
    conflictOf?: string | null;
    fresh?: boolean;
    previous?: Holder;
  }) {
    const { id, record, text, saved = text, folderId, conflictOf = null, fresh = record === null, previous = null } = options;
    this.id = id;
    this.text = text;
    this.saved = saved;
    this.savedPrint = fingerprint('', null);
    this.folderId = folderId;
    this.conflictOf = conflictOf;
    this.fresh = fresh;
    this.previous = previous;
    if (record) this.adopt(record, saved);
    this.state = this.next(previous?.failed ? 'failed' : this.dirty ? 'saving' : 'saved');
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };
  read = (): SessionState => this.state;

  get failed(): boolean {
    return this.state.status === 'failed';
  }

  private get dirty(): boolean {
    return this.text.title !== this.saved.title || !this.text.doc.eq(this.saved.doc);
  }

  draft(): Draft {
    const { title, doc } = this.text;
    return { title, content: contentOf(doc), base: this.base, folderId: this.folderId, conflictOf: this.conflictOf };
  }

  prints(): string[] {
    const { title, doc } = this.text;
    return [fingerprint(title, contentOf(doc)), ...(this.sending ? [this.sending] : []), ...this.inherited];
  }

  async retire(): Promise<Handover> {
    this.retired = true;
    clearTimeout(this.timer);
    unsaved.remove(this);
    this.journal.clear();
    await this.running;
    const { id, base, discarded, folderId, text, saved, owed } = this;
    const plain = ({ title, doc }: NoteText) => ({ title, content: contentOf(doc) });
    return { id, base, discarded, folderId, text: plain(text), saved: plain(saved), owed };
  }

  /** Смотрим на запись, которую сессия уже приняла: устаревшая из живого запроса прервала бы набор. */
  private next(status: SessionState['status']): SessionState {
    const { base, unreadable } = this;
    const gone = status !== 'saved' || !base ? null : base.deletedAt !== null ? 'deleted' : base.trashedAt !== null ? 'trashed' : null;
    return { title: this.text.title, status, gone, unreadable };
  }

  private emit(status: SessionState['status']): void {
    if (this.retired) return;
    const { state } = this;
    const next = this.next(status);
    const same = (Object.keys(next) as (keyof SessionState)[]).every((key) => state[key] === next[key]);
    if (same) return;
    this.state = next;
    if (next.status !== 'saved') unsaved.add(this);
    this.listeners.forEach((listener) => listener());
  }

  /** Правка владельца. */
  change(patch: Partial<NoteText>): void {
    this.text = { ...this.text, ...patch };
    const safe = this.note();
    this.emit(this.dirty ? (this.failed ? 'failed' : 'saving') : 'saved');
    if (!this.dirty) return;
    // Журнал полон: одна надежда на базу, ждать нельзя.
    if (safe || this.failed) this.schedule(saveDelay);
    else void this.flush();
  }

  /** Синхронно: даже если окно закроют прямо сейчас, текст уже на диске. `false`: в журнале нет места. */
  private note(): boolean {
    if (this.retired) return true;
    if (!this.dirty && !this.running) {
      this.journal.clear();
      unsaved.remove(this);
      return true;
    }
    unsaved.add(this);
    const { title, doc } = this.text;
    return this.journal.write({
      id: this.id,
      title,
      content: contentOf(doc),
      plainText: plainTextOf(doc),
      folderId: this.folderId,
      conflictOf: this.conflictOf,
      over: [this.owed || !(this.base || this.discarded) ? null : this.savedPrint, this.sending, ...this.inherited].filter(
        (print) => print !== null,
      ),
    });
  }

  /** Не откладывает уже назначенное сохранение: при непрерывном наборе база обновляется каждые 300 мс. */
  private schedule(delay: number): void {
    if (this.retired) return;
    this.timer ??= setTimeout(() => void this.flush(), delay);
  }

  /** Подключает редактор. Возвращает закрытие: оно сохраняет остаток. */
  open(view: SessionView): () => void {
    this.view = view;
    if (this.previous) this.takeText(this.previous);
    return () => this.close();
  }

  /** Прошлый редактор этой записи не смог сохраниться. С этой минуты за его текст отвечаем мы. */
  private takeText(previous: Holder): void {
    this.previous = null;
    const origin = this.text;
    this.inherited = previous.prints();
    this.running = previous
      .retire()
      .then((rest) => this.inherit(origin, rest))
      .finally(() => {
        this.inherited = [];
        this.settle();
        if (this.retired) return;
        if (this.dirty) void this.flush();
        else this.emit('saved');
      });
    // Прежняя строка журнала уже убрана, наша ложится в тот же миг.
    this.note();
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
    while (this.dirty && !this.failed);
  }

  /**
   * Прежний владелец закончил. Оба начинали с `origin`: он мог свести текст с чужой правкой, здесь могли печатать.
   * Сводим по `origin`, поэтому его собственный текст не вставляется второй раз, а чужой не пропадает.
   */
  private inherit(origin: NoteText, rest: Handover): void {
    const { schema } = this.text.doc.type;
    const own = ({ title, content }: Handover['text']): NoteText => ({ title, doc: parseDoc(schema, content) });
    const theirs = own(rest.text);
    const doc = mergeDocs(origin.doc, this.text.doc, theirs.doc);
    const title = mergeTitles(origin.title, this.text.title, theirs.title);

    this.base = rest.base;
    this.discarded = rest.discarded;
    this.folderId = rest.folderId;
    this.saved = own(rest.saved);
    this.savedPrint = fingerprint((rest.base ?? rest.discarded)?.title ?? '', (rest.base ?? rest.discarded)?.content ?? null);
    this.owed = rest.owed;
    if (!doc || title === null) this.owed = rest.base;
    else if (title !== this.text.title || !doc.eq(this.text.doc)) {
      this.text = { title, doc };
      this.view?.show(this.text);
    }
    if (rest.id !== this.id) {
      this.id = rest.id;
      this.view?.onMoved(rest.id);
    }
  }

  /** Сохраняет сейчас. `create`: записать и пустую, например чтобы поставить ей цвет. */
  flush(create = false): Promise<void> {
    clearTimeout(this.timer);
    this.timer = undefined;
    this.running ??= this.save(create).finally(() => this.settle());
    return this.running;
  }

  private settle(): void {
    this.running = null;
    if (this.retired) return;
    const { latest } = this;
    this.latest = null;
    if (latest) this.receive(latest);
    if (this.dirty) this.schedule(saveDelay);
    else this.note();
  }

  private async save(create: boolean): Promise<void> {
    while (!this.retired && (this.dirty || (create && !this.base))) {
      const sent = this.text;
      const fields = { title: sent.title, content: contentOf(sent.doc), plainText: plainTextOf(sent.doc) };
      this.sending = fingerprint(fields.title, fields.content);
      this.note();
      try {
        if (this.owed) await this.keepCopy(this.owed);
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
        this.emit('saving');
        const safe = this.note();
        this.schedule(safe ? saveDelay : 0);
        return;
      }
    }
    this.emit(this.dirty ? 'saving' : 'saved');
  }

  private write(fields: Fields): Promise<Note> {
    const { base, id } = this;
    if (!base) {
      const input = { ...fields, folderId: this.folderId, conflictOf: this.conflictOf } satisfies InputOf<'notes'>;
      return atomically(async () => {
        // Пока у нас записи нет, её могло завести или вернуть другое окно.
        const current = await repos.notes.get(id);
        if (current?.deletedAt === null) throw new ChangedElsewhere(current);
        return repos.notes.upsert(id, input);
      });
    }
    const update = () =>
      repos.notes.update(id, (current) => {
        if (current.updatedAt !== base.updatedAt || current.deviceId !== base.deviceId) throw new ChangedElsewhere(current);
        return fields;
      });
    if (!this.fresh || !isBlank({ ...base, ...fields })) return update();
    return atomically(async () => {
      const blank = await update();
      await repos.notes.softDelete(id);
      return (await repos.notes.get(id)) ?? blank;
    });
  }

  private adopt(record: Note, text: NoteText): void {
    const discarded = this.fresh && record.deletedAt !== null && isBlank(record);
    this.base = discarded ? null : record;
    this.discarded = discarded ? record : null;
    this.folderId = record.folderId;
    this.saved = text;
    this.savedPrint = fingerprint(record.title, record.content);
    this.unreadable = false;
  }

  /** Ожидаемые причины отказа. После них сохранение повторяется. Остальное бросает дальше. */
  private async recover(error: unknown, fields: Fields): Promise<void> {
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
        folderId: this.folderId,
        color: base?.color ?? null,
        conflictOf: this.id,
      });
      this.id = id;
      this.adopt(record, { title, doc: parseDoc(this.text.doc.type.schema, fields.content) });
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
    await this.keepCopy(current);
    this.base = current;
    this.savedPrint = fingerprint(current.title, current.content);
  }

  private async keepCopy(current: Note): Promise<void> {
    // id как у копий синхронизации: одна и та же версия не сохранится дважды.
    const id = deriveId('note-conflict', current.id, current.updatedAt, current.deviceId);
    if (!(await repos.notes.get(id))) {
      const { title, content, plainText, folderId, color, order } = current;
      await repos.notes.upsert(id, { title: copyTitle(title), content, plainText, folderId, color, order, conflictOf: current.id });
    }
    this.owed = null;
    showToast({ text: 'Запись правили в двух местах сразу. Другая версия лежит рядом копией.' });
  }

  /** Принимает версию из базы без потерь или возвращает `false`, ничего не меняя. */
  private takeOver(current: Note): boolean {
    const { text, saved } = this;
    let doc: Node;
    try {
      doc = parseDoc(text.doc.type.schema, current.content);
    } catch {
      return false;
    }
    const merged = mergeDocs(saved.doc, text.doc, doc);
    const title = mergeTitles(saved.title, text.title, current.title);
    if (!merged || title === null) return false;
    this.adopt(current, { title: current.title, doc });
    if (title !== text.title || !merged.eq(text.doc)) {
      this.text = { title, doc: merged };
      this.view?.show(this.text);
    }
    return true;
  }

  /** Новая версия записи из базы: своя, из другого окна или с сервера. */
  receive(record: Note): void {
    if (this.retired || record.id !== this.id || !isNewer(record, this.base ?? this.discarded)) return;
    if (this.running) {
      if (isNewer(record, this.latest)) this.latest = record;
      return;
    }
    if (this.dirty) {
      // При ошибке базы попытка уже назначена.
      if (!this.failed) void this.flush();
      return;
    }
    if (record.deletedAt !== null) {
      // Удалённая запись остаётся на экране, над ней кнопка «Вернуть». Стёртой новой возвращать нечего.
      if (this.base) this.base = record;
    } else if (!this.takeOver(record)) this.unreadable = true;
    this.emit('saved');
  }

  /** Записывает пустую новую запись, если ей нужно поставить цвет или закрепить. */
  async ensure(): Promise<string> {
    do await this.flush(true);
    while (!this.base && !this.failed);
    return this.id;
  }

  private fail(error: unknown): void {
    if (this.retired) return;
    if (!this.failed) {
      console.error('Заметки: текст не сохранён в базе', error);
      showToast({ tone: 'danger', text: 'Не получилось сохранить запись. Не закрывай окно, повторяю попытку.' });
    }
    this.emit('failed');
    this.schedule(retryDelay);
  }
}
