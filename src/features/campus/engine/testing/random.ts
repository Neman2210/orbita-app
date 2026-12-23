/** Случайные числа с зерном: упавший тест можно повторить. */
export type Random = () => number;

export function createRandom(seed: number): Random {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = Math.imul(state ^ (state >>> 15), state | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
}

/** Целое от `from` до `to` включительно. */
export const randomInt = (random: Random, from: number, to: number): number =>
  from + Math.floor(random() * (to - from + 1));
