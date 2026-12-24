import { expect, it } from 'vitest';
import cases from '../../../ios/App/Rules/Tests/RulesTests/cases.json';
import { isPublicAddress, isSubstitutedAddress } from '../../../electron/http/address.ts';
import { createHttpClient } from '../../../electron/http/client.ts';
import { isCampusUrl, isPastSignIn, isReadablePath, isSignInUrl } from '../../../electron/ipc/campusAddress.ts';
import { failureOf, type ProblemCode } from './messages';

/**
 * Те же примеры в Actions проходят через Swift (`swift test` в ios/App/Rules). Здесь они проходят через код
 * Electron: так видно, что запреты двух платформ не разошлись, хотя Swift на этом ПК не собирается.
 */
it.each([
  ['читаемые адреса кампуса', cases.readablePaths.allowed, isReadablePath, true],
  ['закрытые адреса кампуса', cases.readablePaths.denied, isReadablePath, false],
  ['страницы кампуса', cases.campusUrls.own, isCampusUrl, true],
  ['чужие страницы', cases.campusUrls.foreign, isCampusUrl, false],
  ['страницы входа', cases.signInUrls.signIn, isSignInUrl, true],
  ['очередь это не вход', cases.signInUrls.queue, isSignInUrl, false],
  ['очередь ничего не доказывает', cases.signInUrls.queue, isPastSignIn, false],
  ['страницы после входа', cases.signInUrls.past, isPastSignIn, true],
  ['открытые адреса', cases.addresses.public, isPublicAddress, true],
  ['закрытые адреса', cases.addresses.closed, isPublicAddress, false],
  ['подменные адреса VPN', cases.addresses.substituted, isSubstitutedAddress, true],
] as const)('%s', (_title, examples, check, expected) => {
  expect(examples.filter((example) => check(example) !== expected)).toEqual([]);
});

it('имя сайта не латиницей превращается в то же punycode', () => {
  for (const { url, host } of cases.hostNames) expect(new URL(url).hostname.replace(/\.$/, ''), url).toBe(host);
});

it('адреса для запросов: те же запреты с теми же словами', async () => {
  // Имя «не находится», поэтому разрешённый адрес доходит до DNS и дальше не идёт.
  const request = createHttpClient({ resolve: () => Promise.resolve([]) });
  const ask = (url: string) => request({ url, method: 'GET', timeoutMs: 5_000 });
  for (const url of cases.httpTargets.allowed) expect(await ask(url), url).toMatchObject({ reason: 'not-found' });
  for (const { url, code } of cases.httpTargets.denied) expect(await ask(url), url).toEqual(failureOf({ code: code as ProblemCode }));
});
