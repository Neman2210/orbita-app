import { BlockList, isIP } from 'node:net';

/** Служебные и частные диапазоны IPv4 (реестр IANA special-purpose). */
const closedV4 = new BlockList();
for (const [network, prefix] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.88.99.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
] as const) {
  closedV4.addSubnet(network, prefix, 'ipv4');
}

/** В IPv6 публичны только адреса 2000::/3, и то не все: Teredo и 6to4 прячут внутри чужой IPv4. */
const globalV6 = new BlockList();
globalV6.addSubnet('2000::', 3, 'ipv6');
const closedV6 = new BlockList();
closedV6.addSubnet('2001::', 23, 'ipv6');
closedV6.addSubnet('2001:db8::', 32, 'ipv6');
closedV6.addSubnet('2002::', 16, 'ipv6');
closedV6.addSubnet('3fff::', 20, 'ipv6');

/** `198.18.0.0/15`: сюда VPN-программы с «fake-IP» подменяют ответы DNS, чтобы забрать соединение себе. */
const substitutedV4 = new BlockList();
substitutedV4.addSubnet('198.18.0.0', 15, 'ipv4');

/** Адрес в открытом интернете: не этот компьютер, не домашняя сеть, не служебный. */
export function isPublicAddress(address: string): boolean {
  const version = isIP(address);
  if (version === 4) return !closedV4.check(address, 'ipv4');
  if (version === 6) return globalV6.check(address, 'ipv6') && !closedV6.check(address, 'ipv6');
  return false;
}

/**
 * Подменный адрес VPN. Годится только как ответ DNS и только вместе с проверкой сертификата:
 * тогда на другом конце именно тот сайт, чьё имя мы спрашивали, кто бы ни проводил соединение.
 */
export const isSubstitutedAddress = (address: string): boolean =>
  isIP(address) === 4 && substitutedV4.check(address, 'ipv4');
