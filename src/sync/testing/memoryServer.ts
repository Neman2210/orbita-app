import { byteLength, limits, SyncError, type PullPage, type PushAnswer, type PushItem, type SyncTransport } from '../protocol.ts';

interface Version {
  updatedAt: number;
  deviceId: string;
}
interface Stored extends Version {
  table: string;
  seq: number;
  /** Текстом, как в базе: сервер не делит объекты с клиентом. */
  json: string;
}
interface Account {
  seq: number;
  records: Map<string, Stored>;
  versions: Set<string>;
}

const newer = (a: Version, b: Version) => (a.updatedAt === b.updatedAt ? a.deviceId > b.deviceId : a.updatedAt > b.updatedAt);
const uuid = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const versionOf = (value: unknown): Version | null =>
  isObject(value) && Number.isSafeInteger(value.updatedAt) && Number(value.updatedAt) >= 0 && typeof value.deviceId === 'string' && value.deviceId !== ''
    ? { updatedAt: Number(value.updatedAt), deviceId: value.deviceId }
    : null;

/** Сервер в памяти с тем же договором, что у supabase/migrations. Только для тестов. */
export class MemoryServer {
  private readonly accounts = new Map<string, Account>();

  private account(user: string): Account {
    let account = this.accounts.get(user);
    if (!account) this.accounts.set(user, (account = { seq: 0, records: new Map(), versions: new Set() }));
    return account;
  }

  /** Подключение одной учётной записи. `null`: входа нет. */
  connect(user: string | null): SyncTransport {
    const signedIn = () => {
      if (user === null) throw new SyncError('expired');
      return this.account(user);
    };
    return {
      push: (items) => Promise.resolve().then(() => this.push(signedIn(), JSON.stringify(items))),
      pull: (after) => Promise.resolve().then(() => this.pull(signedIn(), after)),
    };
  }

  /** Все записи учётной записи: проверки смотрят, что лежит на сервере. */
  dump(user: string): Record<string, unknown>[] {
    return [...this.account(user).records.values()].map(({ json }) => JSON.parse(json) as Record<string, unknown>);
  }

  private push(account: Account, body: string): PushAnswer[] {
    const items = JSON.parse(body) as PushItem[];
    if (items.length > limits.items || byteLength(body) > limits.batchBytes) throw new SyncError('server');
    return items.map((item) => this.accept(account, item));
  }

  private accept(account: Account, { table, record }: PushItem): PushAnswer {
    const invalid: PushAnswer = { status: 'rejected', reason: 'invalid' };
    if (!/^[A-Za-z][A-Za-z0-9]{0,49}$/.test(table) || !isObject(record)) return invalid;
    const json = JSON.stringify(record);
    if (byteLength(json) > limits.recordBytes) return { status: 'rejected', reason: 'too-large' };
    const version = versionOf(record);
    if (!version || typeof record.id !== 'string' || !uuid.test(record.id)) return invalid;

    const key = `${table}:${record.id}`;
    const versionKey = `${key}:${version.updatedAt}:${version.deviceId}`;
    if (account.versions.has(versionKey)) return { status: 'seen' };
    const stored = account.records.get(key);
    const base = versionOf(record.base);
    const follows = !stored || stored.deviceId === version.deviceId || (base !== null && !newer(stored, base));
    if (stored && !(newer(version, stored) && follows)) {
      return { status: 'conflict', current: JSON.parse(stored.json) as unknown };
    }
    account.versions.add(versionKey);
    account.records.set(key, { ...version, table, seq: ++account.seq, json });
    return { status: 'accepted' };
  }

  private pull(account: Account, after: number): PullPage {
    const fresh = [...account.records.values()].filter(({ seq }) => seq > after).sort((a, b) => a.seq - b.seq);
    const page = fresh.slice(0, limits.items);
    return {
      cursor: page.at(-1)?.seq ?? after,
      more: fresh.length > page.length,
      items: page.map(({ table, json }) => ({ table, record: JSON.parse(json) as unknown })),
    };
  }
}
