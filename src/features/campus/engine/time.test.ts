import { afterEach, expect, it } from 'vitest';
import { campusNow } from '@/lib/date';
import { almatyClock, asEndOfDay, almatyTime, parseMoment, parseTimeOfDay, parseWeekday } from './time';

const deviceZone = process.env.TZ;
afterEach(() => {
  if (deviceZone === undefined) delete process.env.TZ;
  else process.env.TZ = deviceZone;
});

it('часовой пояс устройства ни на что не влияет', () => {
  const offsets = new Set<number>();
  for (const zone of ['America/Los_Angeles', 'Asia/Almaty', 'Pacific/Kiritimati', 'Europe/London']) {
    process.env.TZ = zone;
    offsets.add(new Date(2026, 6, 1).getTimezoneOffset());
    expect(parseMoment('2026-12-23T18:59:00.000Z')).toEqual({ at: Date.UTC(2026, 11, 23, 18, 59), date: '2026-12-23', time: '23:59' });
    expect(parseMoment('2026-12-23T23:59:00')).toEqual({ at: Date.UTC(2026, 11, 23, 18, 59), date: '2026-12-23', time: '23:59' });
    expect(almatyClock(Date.UTC(2026, 11, 31, 19, 0))).toMatchObject({ date: '2027-01-01', time: '00:00', minutes: 0 });
  }
  expect(offsets.size).toBe(4);
});

it('срок у полуночи остаётся в своём дне', () => {
  expect(parseMoment('2026-12-23T18:59:59.999Z')).toMatchObject({ date: '2026-12-23', time: '23:59' });
  expect(parseMoment('2026-12-23T19:00:00Z')).toMatchObject({ date: '2026-12-24', time: '00:00' });
  expect(parseMoment('2026-12-23T00:30:00+05:00')).toMatchObject({ date: '2026-12-23', time: '00:30' });
  expect(parseMoment('2026-12-22T14:30:00-0500')).toMatchObject({ date: '2026-12-23', time: '00:30' });
});

it('срок ровно в полночь это конец предыдущего дня, момент прежний', () => {
  const cases = { '2026-12-23T19:00:00Z': '2026-12-23', '2026-11-30T19:00:00.000Z': '2026-11-30', '2026-12-31T19:00:00Z': '2026-12-31', '2028-02-29T19:00:00Z': '2028-02-29' };
  for (const [value, date] of Object.entries(cases)) {
    const moment = parseMoment(value);
    expect(moment && asEndOfDay(moment), value).toEqual({ at: Date.parse(value), date, time: '24:00' });
    expect(almatyTime(date, '24:00')).toBe(Date.parse(value));
  }
  for (const value of ['2026-12-23T18:59:00Z', '2026-12-23T19:01:00Z', '2026-12-23T19:00:01Z', '2026-12-23']) {
    const moment = parseMoment(value);
    expect(moment && asEndOfDay(moment), value).toEqual(moment);
  }
});

it('дата без времени действует до конца дня', () => {
  expect(parseMoment('2026-12-23')).toEqual({ at: Date.UTC(2026, 11, 23, 19) - 1, date: '2026-12-23', time: null });
});

it('не дата это null', () => {
  for (const value of ['', 'завтра', '2026-02-30', '2026-13-01', '2026-12-23T25:00', '2026-12-23T10:00:99Z', '0000-01-01', '2026-12-23T10:00Z; DROP'])
    expect(parseMoment(value), value).toBeNull();
});

it('совпадает с campusNow каркаса', () => {
  for (let at = Date.UTC(2026, 0, 1); at < Date.UTC(2027, 0, 1); at += 40 * 3_600_000 + 7 * 60_000) {
    const { date, minutes } = almatyClock(at);
    expect({ date, minutes }).toEqual(campusNow(new Date(at)));
  }
});

it('туда и обратно', () => {
  expect(almatyClock(almatyTime('2026-12-23', '08:05'))).toMatchObject({ date: '2026-12-23', time: '08:05' });
  expect(almatyClock(almatyTime('2026-12-31', '24:00'))).toMatchObject({ date: '2027-01-01', time: '00:00' });
});

it('время занятия', () => {
  expect(['09:00', '09:00:00', '2026-12-23T04:00:00Z'].map(parseTimeOfDay)).toEqual(Array(3).fill('09:00'));
  expect(['', '24:00', '9', '12:60', 'утро'].map(parseTimeOfDay)).toEqual(Array(5).fill(null));
});

it('день недели', () => {
  expect(['MONDAY', 'SATURDAY', 'Sunday'].map(parseWeekday)).toEqual([1, 6, 7]);
  expect([1, 0, '', 'день', null].map(parseWeekday)).toEqual(Array(5).fill(null));
});

it('год остаётся четырёхзначным, а невозможный пояс это не дата', () => {
  expect(parseMoment('9999-12-31T23:00:00Z')).toEqual({ at: Date.UTC(9999, 11, 31, 23), date: '9999-12-31', time: '23:59' });
  for (const value of ['2026-12-23T10:00:00+99:00', '2026-12-23T10:00:00+05:60']) expect(parseMoment(value), value).toBeNull();
  expect(parseMoment('9999-12-31T18:00:00Z')).toMatchObject({ date: '9999-12-31', time: '23:00' });
  expect(parseMoment('2026-12-23T10:00:00+14:00')).toMatchObject({ date: '2026-12-23', time: '01:00' });
});
