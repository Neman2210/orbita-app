import { expect, it } from 'vitest';
import { addDays, campusNow, formatMonth, fromMinutes, parseIsoDate, startOfWeek, toIsoDate, toMinutes, weekDates } from './date';

it('переводит дату туда и обратно в местном времени', () => {
  expect(toIsoDate(parseIsoDate('2026-12-23'))).toBe('2026-12-23');
  expect(toIsoDate(new Date(2026, 0, 1, 0, 5))).toBe('2026-01-01');
});

it('считает дни через границы месяца и года', () => {
  expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
  expect(addDays('2028-03-01', -1)).toBe('2028-02-29');
});

it('неделя начинается с понедельника', () => {
  expect(startOfWeek('2026-12-27')).toBe('2026-12-21');
  expect(startOfWeek('2026-12-21')).toBe('2026-12-21');
  expect(weekDates('2026-12-23')).toHaveLength(7);
});

it('переводит время в минуты', () => {
  expect(toMinutes('16:30')).toBe(990);
  expect(fromMinutes(990)).toBe('16:30');
});

it('месяц в родительном падеже', () => {
  expect(formatMonth(parseIsoDate('2026-12-23'))).toBe('декабря');
});

it('время кампуса не зависит от часового пояса устройства', () => {
  expect(campusNow(new Date('2026-12-23T20:30:00Z'))).toEqual({ date: '2026-12-24', minutes: 90 });
  expect(campusNow(new Date('2026-12-23T18:59:00Z'))).toEqual({ date: '2026-12-23', minutes: 1439 });
});
