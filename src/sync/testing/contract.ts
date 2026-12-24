import { describe, expect, it } from 'vitest';
import { limits, type PushItem, type SyncTransport } from '../protocol';

export interface ContractServer {
  /** Подключение учётной записи. Имя любое, `null`: входа нет. */
  connect(user: string | null): SyncTransport;
}

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const item = (n: number, updatedAt: number, deviceId = 'a', more: Record<string, unknown> = {}): PushItem => ({
  table: 'notes',
  record: { id: id(n), createdAt: 1, updatedAt, deletedAt: null, deviceId, base: null, ...more },
});
const base = (updatedAt: number, deviceId = 'a') => ({ base: { updatedAt, deviceId } });
const accepted = { status: 'accepted' };
const seen = { status: 'seen' };
const invalid = { status: 'rejected', reason: 'invalid' };

/** Один набор для сервера в памяти и для настоящего SQL. Каждая проверка берёт свою учётную запись. */
export function testContract(title: string, server: () => ContractServer): void {
  let users = 0;
  const open = () => server().connect(`contract-${users++}`);

  describe(`договор сервера: ${title}`, () => {
    it('принимает запись и отдаёт её дословно, с незнакомыми полями, base и порядком ключей', async () => {
      const api = open();
      const sent = item(1, 5, 'a', { ...base(4, 'b'), title: 'Ё «қ» 🙂 \\ "', zeta: 1, alpha: { type: 'doc', b: [1.5, null], a: {} } });
      expect(await api.push([sent])).toEqual([accepted]);
      const page = await api.pull(0);
      expect(page).toMatchObject({ more: false, items: [{ table: 'notes' }] });
      expect(JSON.stringify(page.items[0]?.record)).toBe(JSON.stringify(sent.record));
      expect(await api.pull(page.cursor)).toEqual({ cursor: page.cursor, more: false, items: [] });
    });

    it('повтор уже принятой версии подтверждает, даже если хранит новее', async () => {
      const api = open();
      await api.push([item(1, 5)]);
      expect(await api.push([item(1, 5)])).toEqual([seen]);
      expect(await api.push([item(1, 9, 'b', base(5))])).toEqual([accepted]);
      const { cursor } = await api.pull(0);
      expect(await api.push([item(1, 5)])).toEqual([seen]);
      expect((await api.pull(cursor)).items).toEqual([]);
    });

    it('независимая правка это конфликт с текущей записью, старше она или новее', async () => {
      const api = open();
      const current = item(1, 10, 'a', { title: 'хранится' });
      await api.push([current]);
      const conflict = { status: 'conflict', current: current.record };
      expect(await api.push([item(1, 7, 'b')])).toEqual([conflict]);
      expect(await api.push([item(1, 12, 'b', base(9))])).toEqual([conflict]);
      expect((await api.pull(0)).items).toEqual([current]);
      // Отклонённую версию сервер не запоминает: повтор снова конфликт.
      expect(await api.push([item(1, 7, 'b')])).toEqual([conflict]);
      expect(await api.push([item(1, 12, 'b', base(10))])).toEqual([accepted]);
    });

    it('правки одного устройства идут друг за другом, если подтверждение потерялось', async () => {
      const api = open();
      await api.push([item(1, 5)]);
      expect(await api.push([item(1, 8)])).toEqual([accepted]);
      expect(await api.push([item(1, 6)])).toMatchObject([{ status: 'conflict' }]);
    });

    it('при равном времени новее больший deviceId', async () => {
      const api = open();
      await api.push([item(1, 5, 'b')]);
      expect(await api.push([item(1, 5, 'a', base(5, 'b'))])).toMatchObject([{ status: 'conflict' }]);
      expect(await api.push([item(1, 5, 'c', base(5, 'b'))])).toEqual([accepted]);
      expect(await api.push([item(2, 5, 'Z')])).toEqual([accepted]);
      expect(await api.push([item(2, 5, 'a', base(5, 'Z'))])).toEqual([accepted]);
    });

    it('негодная запись не валит остальные', async () => {
      const api = open();
      const bad: PushItem[] = [
        { table: 'notes', record: { id: 'нет', updatedAt: 1, deviceId: 'a' } },
        { table: 'notes; drop', record: item(3, 1).record },
        item(4, -1),
        item(5, 1, ''),
        { table: 'notes', record: { id: id(6), deviceId: 'a' } },
        { table: 'notes', record: null as unknown as PushItem['record'] },
      ];
      const large = item(7, 1, 'a', { text: 'ы'.repeat(limits.recordBytes / 2) });
      expect(await api.push([item(1, 1), ...bad, large, item(2, 1)])).toEqual([
        accepted,
        ...bad.map(() => invalid),
        { status: 'rejected', reason: 'too-large' },
        accepted,
      ]);
      expect((await api.pull(0)).items).toEqual([item(1, 1), item(2, 1)]);
    });

    it('слишком большую пачку не принимает целиком', async () => {
      const api = open();
      const many = Array.from({ length: limits.items + 1 }, (_, index) => item(index, 1));
      await expect(api.push(many)).rejects.toThrow();
      expect((await api.pull(0)).items).toEqual([]);
      expect(await api.push([])).toEqual([]);
    });

    it('лента идёт по порядку страницами, изменённая запись переходит в конец', async () => {
      const api = open();
      const all = Array.from({ length: limits.items + 5 }, (_, index) => item(index, 1));
      await api.push(all.slice(0, limits.items));
      await api.push(all.slice(limits.items));
      const first = await api.pull(0);
      expect(first).toMatchObject({ more: true, items: all.slice(0, limits.items) });
      await api.push([item(0, 2)]);
      const second = await api.pull(first.cursor);
      expect(second).toMatchObject({ more: false, items: [...all.slice(limits.items), item(0, 2)] });
    });

    it('одна пачка с разными таблицами: одинаковый id в них это разные записи', async () => {
      const api = open();
      const goal = { ...item(1, 1), table: 'goals' };
      expect(await api.push([item(1, 1), goal])).toEqual([accepted, accepted]);
      expect((await api.pull(0)).items).toEqual([item(1, 1), goal]);
    });

    it('чужих записей не видно, без входа не работает', async () => {
      const [mine, other] = [open(), open()];
      await mine.push([item(1, 5, 'a', { title: 'моё' })]);
      expect((await other.pull(0)).items).toEqual([]);
      expect(await other.push([item(1, 1, 'b')])).toEqual([accepted]);
      expect((await mine.pull(0)).items).toEqual([item(1, 5, 'a', { title: 'моё' })]);
      const nobody = server().connect(null);
      await expect(nobody.push([item(1, 1)])).rejects.toMatchObject({ problem: 'expired' });
      await expect(nobody.pull(0)).rejects.toMatchObject({ problem: 'expired' });
    });
  });
}
