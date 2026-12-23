import { describe, expect, it } from 'vitest';
import { extractFlight, openFlightPage } from './flight';
import { buildFlightPage, flightHtml, serializeFlight, splitRandomly, textRow } from './testing/flight';
import { createRandom, randomInt, type Random } from './testing/random';

const page = (flight: string, ...names: string[]) => openFlightPage(flightHtml([flight]), names);
/** Значение свойства `data` первого объекта, у которого оно есть. */
const read = (html: string) => {
  const opened = openFlightPage(html, ['data']);
  return opened.value(opened.owners('data')[0]?.data);
};
const data = (flight: string) => read(flightHtml([flight]));

const alphabet = ['а', 'Қ', 'ң', 'ө', 'z', '7', ' ', '\n', '"', '\\', '$', ':', ',', '<', '&', '\u2028', '😀', '👩‍🚀', 'T5,', '</script>'];
const randomText = (random: Random, length: number) =>
  Array.from({ length }, () => alphabet[randomInt(random, 0, alphabet.length - 1)]).join('');

function randomValue(random: Random, depth: number): unknown {
  const kind = randomInt(random, 0, depth > 4 ? 5 : 8);
  if (kind === 0) return null;
  if (kind === 1) return random() < 0.5;
  if (kind === 2) return randomInt(random, -1000, 1000) / 4;
  if (kind <= 4) return randomText(random, randomInt(random, 0, 12));
  if (kind === 5) return randomText(random, randomInt(random, 30, 60));
  if (kind === 6) return Array.from({ length: randomInt(random, 0, 4) }, () => randomValue(random, depth + 1));
  return Object.fromEntries(
    Array.from({ length: randomInt(random, 0, 5) }, (_, index) => [`поле${index}`, randomValue(random, depth + 1)]),
  );
}

describe('склейка', () => {
  it('не выполняет скрипты и не путает чужие со своими', () => {
    const html = `<script>window.hacked = true; x.push([1,"0:{\\"data\\":1}"])</script>${flightHtml(['0:{"data":2}\n'])}`;
    expect(read(html)).toBe(2);
    expect('hacked' in window).toBe(false);
  });

  it('похожий на вызов текст внутри данных остаётся текстом', () => {
    const text = 'self.__next_f.push([1,"0:{}"])</script><script>self.__next_f.push([1,"';
    expect(read(buildFlightPage({ data: text }))).toBe(text);
  });

  it('читает несколько вызовов в одном скрипте и двоичные куски', () => {
    const bytes = new TextEncoder().encode('0:{"data":"Қазақ 😀"}\n');
    const base64 = (part: Uint8Array) => btoa(String.fromCharCode(...part));
    // Разрез посреди буквы: именно тогда Next.js переходит на base64.
    const html = `<script>self.__next_f=self.__next_f||[];self.__next_f.push([1,""]);self.__next_f.push([3,"${base64(bytes.slice(0, 11))}"])</script><script>self.__next_f.push([3,"${base64(bytes.slice(11))}"])</script>`;
    expect(read(html)).toBe('Қазақ 😀');
  });

  it('оборванная страница отдаёт то, что успело прийти', () => {
    const html = `${flightHtml(['0:{"data":1}\n', '1:{"other":2}\n']).split('1:{')[0]}`;
    expect(read(html)).toBe(1);
    expect(extractFlight(html).broken).toBe(1);
  });

  it('пустой и посторонний HTML дают пустую страницу', () => {
    for (const html of ['', '<html></html>', '<script', '<script>self.__next_f.push(', '<script>self.__next_f.push([1,"\\q"])</script>'])
      expect(openFlightPage(html, ['data']).owners('data')).toEqual([]);
  });
});

describe('строки потока', () => {
  it('длина текста считается в байтах UTF-8, перевод строки внутри не мешает', () => {
    const text = 'Ғарыш\n1:{"data":"подделка"}\n😀 конец';
    expect(data(`${textRow('a', text)}0:{"data":"$a"}\n`)).toBe(text);
  });

  it('доллар в тексте записи не считается ссылкой', () => {
    expect(data(`${textRow('a', '$undefined')}0:{"data":"$a"}\n`)).toBe('$undefined');
  });

  it('пропускает модули, подсказки, отладку, ошибки и двоичные строки', () => {
    const flight = [
      '2:I[1,["a.js"],"default"]\n',
      ':HL["/a.css","style"]\n',
      '0:D{"data":"отладка"}\n',
      '7:E{"digest":"123"}\n',
      '8:o4,\n\n\n\n',
      '9:X\n',
      '0:{"data":"ок"}\n',
    ].join('');
    const opened = page(flight, 'data');
    expect(opened.owners('data')).toEqual([{ data: 'ок' }]);
    expect(opened.stats).toMatchObject({ rows: 1, broken: 0, errors: 1 });
  });

  it('битая строка не мешает остальным', () => {
    const opened = page('1:{"data":\nмусор без номера\n2:Tzz,\n0:{"data":1}\n', 'data');
    expect(opened.owners('data')).toEqual([{ data: 1 }]);
    expect(opened.stats.broken).toBe(3);
  });

  it('длина больше остатка потока не выходит за край', () => {
    const opened = page('0:{"data":"$1"}\n1:Tffffffffff,хвост', 'data');
    expect(opened.value('$1')).toBe('хвост');
    expect(opened.stats.broken).toBe(1);
  });
});

describe('значения', () => {
  it('даты, отсутствие, экранирование и числа', () => {
    const flight = '0:{"data":{"at":"$D2026-12-23T10:00:00.000Z","none":"$undefined","money":"$$5","inf":"$Infinity","big":"$n12","symbol":"$Sreact.lazy","server":"$h1"}}\n';
    expect(data(flight)).toEqual({
      at: '2026-12-23T10:00:00.000Z',
      none: undefined,
      money: '$5',
      inf: Infinity,
      big: '12',
      symbol: undefined,
      server: undefined,
    });
  });

  it('ссылки, ленивые части, обещания, Map и Set', () => {
    const flight = '0:{"data":["$1","$L1","$@1","$Q2","$W3","$ff"]}\n1:{"a":1}\n2:[["k","$1"]]\n3:[1,2]\n';
    expect(data(flight)).toEqual([{ a: 1 }, { a: 1 }, { a: 1 }, [['k', { a: 1 }]], [1, 2], undefined]);
  });

  it('ссылка с путём идёт через элементы и другие строки', () => {
    const flight = '0:["$","div",null,{"list":"$L1"}]\n1:[{"name":"Курс"}]\n2:{"data":"$0:props:list:0:name"}\n';
    expect(data(flight)).toBe('Курс');
  });

  it('повтор внутри той же строки раскрывается', () => {
    expect(data('0:{"data":{"first":{"x":1},"second":"$0:data:first"}}\n')).toEqual({ first: { x: 1 }, second: { x: 1 } });
  });

  it('ссылка не достаёт встроенные свойства', () => {
    expect(data('0:{"data":["$1:constructor","$1:__proto__:polluted","$1:length"]}\n1:{"a":1}\n')).toEqual([undefined, undefined, undefined]);
  });

  it('__proto__ из данных не меняет прототип', () => {
    const value = data('0:{"data":{"__proto__":{"admin":true},"constructor":"x","a":1}}\n') as Record<string, unknown>;
    expect(Object.getPrototypeOf(value)).toBe(Object.prototype);
    expect(value.admin).toBeUndefined();
    expect(value.constructor).toBe('x');
    expect(({} as Record<string, unknown>).admin).toBeUndefined();
  });
});

describe('враждебный ввод', () => {
  it('циклы обрываются', () => {
    expect(data('0:{"data":"$1"}\n1:{"self":"$1","next":"$2"}\n2:{"back":"$1"}\n')).toEqual({ self: undefined, next: { back: undefined } });
    expect(data('0:{"data":"$1"}\n1:"$1"\n')).toBeUndefined();
    expect(data('0:{"data":"$1:a"}\n1:"$2:a"\n2:"$1:a"\n')).toBeUndefined();
  });

  it('огромная вложенность не переполняет стек', () => {
    const depth = 100_000;
    const opened = page(`0:{"data":${'['.repeat(depth)}{"deep":1}${']'.repeat(depth)}}\n`, 'data', 'deep');
    expect(opened.owners('data')).toHaveLength(1);
    expect(opened.owners('deep')).toHaveLength(1);
    expect(() => opened.value(opened.owners('data')[0])).not.toThrow();
  });

  it('взрывное размножение ссылок остаётся быстрым', () => {
    const rows = Array.from({ length: 60 }, (_, index) => `${index.toString(16)}:{"data":["$${(index + 1).toString(16)}","$${(index + 1).toString(16)}"]}\n`);
    const opened = page(rows.join(''), 'data');
    const started = performance.now();
    opened.value(opened.owners('data')[0]);
    expect(performance.now() - started).toBeLessThan(200);
  });

  it('тысячи коротких записей без переводов строки читаются за линейное время', () => {
    const started = performance.now();
    const opened = page(`${'5:T1,a'.repeat(80_000)}0:{"data":1}\n`, 'data');
    expect(opened.owners('data')).toEqual([{ data: 1 }]);
    expect(performance.now() - started).toBeLessThan(1000);
  });

  it('случайный мусор не бросает исключений', () => {
    const random = createRandom(7);
    const pieces = ['0:', 'T', 'ff,', '{', '}', '"', '$1', '[', ']', '\n', ':', 'I[', 'a', 'қ', '😀', '\\', '1:T3,'];
    for (let run = 0; run < 500; run += 1) {
      const flight = Array.from({ length: 40 }, () => pieces[randomInt(random, 0, pieces.length - 1)]).join('');
      const opened = page(flight, 'data');
      expect(() => opened.value('$1')).not.toThrow();
    }
  });
});

it('любое значение проходит туда и обратно при случайных разрезах', () => {
  for (let seed = 1; seed <= 300; seed += 1) {
    const random = createRandom(seed);
    const value = randomValue(random, 0);
    const html = buildFlightPage({ data: value }, { seed, outline: random(), textFrom: 25, chunkSize: randomInt(random, 1, 40) });
    const opened = openFlightPage(html, ['data']);
    expect(opened.value(opened.owners('data')[0]?.data), `зерно ${seed}`).toEqual(value);
    expect(opened.stats.broken, `зерно ${seed}`).toBe(0);
  }
});

it('разрез в каждом возможном месте даёт одно и то же', () => {
  const flight = serializeFlight({ data: ['Қ😀', { текст: 'ө'.repeat(20) }] }, { noise: false, textFrom: 10, outline: 1 });
  for (let cut = 0; cut <= flight.length; cut += 1)
    expect(read(flightHtml([flight.slice(0, cut), flight.slice(cut)]))).toEqual(['Қ😀', { текст: 'ө'.repeat(20) }]);
});

it('повторный объект в наборе для тестов становится ссылкой, как в React', () => {
  const course = { title: 'Курс' };
  const flight = serializeFlight({ data: [course, course] }, { noise: false, outline: 0 });
  expect(flight).toBe('0:{"data":[{"title":"Курс"},"$0:data:0"]}\n');
  expect(splitRandomly(flight, createRandom(1), 3).join('')).toBe(flight);
});

describe('потери и предел работы', () => {
  it('неразрешённая ссылка отличается от $undefined', () => {
    const opened = page('0:{"data":[{"a":"$undefined"},{"a":"$9"},{"a":"$0:data:7"}]}\n', 'data');
    const { value, lost } = opened.read(opened.owners('data')[0]?.data);
    expect(value).toEqual([{ a: undefined }, { a: undefined }, { a: undefined }]);
    expect(lost).toBe(true);
    expect((value as unknown[]).map((item) => opened.isPartial(item))).toEqual([false, true, true]);
    expect(opened.stats.missing).toBe(1);
  });

  it('цикл и лишняя глубина это тоже потеря, а общий кусок после них читается целиком', () => {
    const opened = page('0:{"data":"$1"}\n1:{"name":"а","next":"$2"}\n2:{"back":"$1"}\n', 'data', 'back');
    expect(opened.read('$1')).toEqual({ value: { name: 'а', next: { back: undefined } }, lost: true });
    expect(opened.read('$2')).toEqual({ value: { back: { name: 'а', next: undefined } }, lost: true });
  });

  it('обрыв числа, модуля и двоичного куска на конце виден', () => {
    for (const flight of ['0:{"data":1}\n5:12', '0:{"data":1}\n5:I[1,["a.js"]', '0:{"data":1}\n5:o9,ab'])
      expect(page(flight, 'data').stats.broken, flight).toBe(1);
    const bytes = btoa(String.fromCharCode(...new TextEncoder().encode('0:{"data":1}\nқ').slice(0, -1)));
    expect(extractFlight(`<script>self.__next_f.push([3,"${bytes}"])</script>`).broken).toBe(1);
    expect(page('5:{"data":1}\n', 'data').stats.missing).toBe(1);
  });

  it('много ссылок на строку с длинным путём', () => {
    const count = 60_000;
    const path = `$3${':a1'.repeat(count)}`;
    // Пути разные, но все приводят к одной и той же длинной ссылке.
    const direct = `0:{"data":[${'"$2",'.repeat(count)}0]}\n2:"${path}"\n3:{"a1":"$3"}\n`;
    const keys = Array.from({ length: 5000 }, (_, index) => `k${index}`);
    const indirect =
      `0:${JSON.stringify({ data: keys.map((key) => `$4:${key}:b`) })}\n` +
      `4:${JSON.stringify(Object.fromEntries(keys.map((key) => [key, '$5'])))}\n5:{"b":"${path}"}\n3:{"a1":"$3"}\n`;
    for (const flight of [direct, indirect]) {
      const started = performance.now();
      read(flightHtml([flight]));
      expect(performance.now() - started).toBeLessThan(3000);
    }
  });

  it('взрывное размножение не выдаётся наружу и отмечается', () => {
    const rows = Array.from({ length: 60 }, (_, index) => `${index.toString(16)}:{"data":["$${(index + 1).toString(16)}","$${(index + 1).toString(16)}"]}\n`);
    const opened = page(`${rows.join('')}3c:1\n`, 'data');
    expect(opened.read(opened.owners('data')[0])).toEqual({ value: undefined, lost: true });
    expect(opened.stats).toMatchObject({ limited: true, missing: 0 });
    expect(opened.read(opened.owners('data')[55]?.data).lost).toBe(false);
  });

  it('тысячи вызовов в одном скрипте с длинным хвостом', () => {
    const calls = 'self.__next_f.push([1,"a"]);'.repeat(8000);
    const started = performance.now();
    expect(extractFlight(`<script>${calls}${' '.repeat(500_000)}</script>`).flight).toHaveLength(8000);
    expect(performance.now() - started).toBeLessThan(3000);
  }, 60_000);
});
