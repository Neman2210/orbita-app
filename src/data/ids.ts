/** `crypto.randomUUID` есть только в защищённом контексте, а схема `capacitor://` им не считается. */
export function newId(): string {
  return formatUuid(crypto.getRandomValues(new Uint8Array(16)), 4);
}

/**
 * Одинаковый id для одинаковых частей. Нужен записям, у которых смысловой ключ:
 * отметка привычки за день, настройка, снимок метрики. Два устройства без сети
 * создадут одну и ту же запись, а не дубль. Это не криптография.
 */
export function deriveId(...parts: readonly (string | number)[]): string {
  const text = JSON.stringify(parts);
  // cyrb128
  let [a, b, c, d] = [1779033703, 3144134277, 1013904242, 2773480762];
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    a = b ^ Math.imul(a ^ code, 597399067);
    b = c ^ Math.imul(b ^ code, 2869860233);
    c = d ^ Math.imul(c ^ code, 951274213);
    d = a ^ Math.imul(d ^ code, 2716044179);
  }
  a = Math.imul(c ^ (a >>> 18), 597399067);
  b = Math.imul(d ^ (b >>> 22), 2869860233);
  c = Math.imul(a ^ (c >>> 17), 951274213);
  d = Math.imul(b ^ (d >>> 19), 2716044179);
  a ^= b ^ c ^ d;
  const bytes = new Uint8Array(16);
  const view = new DataView(bytes.buffer);
  [a, b ^ a, c ^ a, d ^ a].forEach((word, index) => view.setUint32(index * 4, word >>> 0));
  return formatUuid(bytes, 8);
}

/** id отметки повтора задачи. */
export const taskOccurrenceId = (taskId: string, date: string) => deriveId('taskOccurrences', taskId, date);

/** id отметки привычки за день. */
export const habitLogId = (habitId: string, date: string) => deriveId('habitLogs', habitId, date);

/** id отметки конкурса. */
export const contestMarkId = (eventKey: string) => deriveId('contestMarks', eventKey);

/** id снимка метрики за день. */
export const metricSnapshotId = (
  snapshot: Readonly<Record<'projectId' | 'source' | 'ref' | 'metric' | 'date', string>>,
) =>
  deriveId(
    'metricSnapshots',
    snapshot.projectId,
    snapshot.source,
    snapshot.ref,
    snapshot.metric,
    snapshot.date,
  );

function formatUuid(bytes: Uint8Array, version: 4 | 8): string {
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | (version << 4);
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-');
}
