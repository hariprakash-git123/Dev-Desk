import { BlockList, isIP } from 'node:net';

/**
 * Addresses DevDesk never connects to. Monitoring a URL makes this server send
 * a request, so without this list a user could point it at the server's own
 * network: localhost, the private LAN, or the cloud provider's metadata
 * service (169.254.169.254), which can hand out credentials.
 *
 * IPv4: every special-purpose range from the IANA registry.
 * IPv6: anything outside global unicast (2000::/3), plus the global ranges
 * that tunnel or translate to IPv4, since those could reach a blocked IPv4
 * address indirectly.
 */
// Two lists: Node checks an IPv4 address against IPv6 rules in its ::ffff: mapped
// form, so the IPv6 rule for mapped addresses would otherwise block every IPv4 address.
const blockedV4 = new BlockList();
const blockedV6 = new BlockList();

const ipv4: Array<[string, number]> = [
  ['0.0.0.0', 8], // "this network"
  ['10.0.0.0', 8], // private
  ['100.64.0.0', 10], // carrier-grade NAT
  ['127.0.0.0', 8], // loopback
  ['169.254.0.0', 16], // link-local, including cloud metadata
  ['172.16.0.0', 12], // private
  ['192.0.0.0', 24], // IETF protocol assignments
  ['192.0.2.0', 24], // documentation
  ['192.88.99.0', 24], // 6to4 relay
  ['192.168.0.0', 16], // private
  ['198.18.0.0', 15], // benchmarking
  ['198.51.100.0', 24], // documentation
  ['203.0.113.0', 24], // documentation
  ['224.0.0.0', 4], // multicast
  ['240.0.0.0', 4], // reserved, including broadcast
];
for (const [network, prefix] of ipv4) blockedV4.addSubnet(network, prefix, 'ipv4');

const ipv6: Array<[string, number]> = [
  ['::', 96], // unspecified, loopback and IPv4-compatible
  ['::ffff:0:0', 96], // IPv4-mapped
  ['64:ff9b::', 96], // NAT64
  ['64:ff9b:1::', 48], // local NAT64
  ['100::', 64], // discard
  ['2001::', 23], // IETF protocol assignments, including Teredo
  ['2001:db8::', 32], // documentation
  ['2002::', 16], // 6to4
  ['fc00::', 7], // unique local
  ['fe80::', 10], // link-local
  ['ff00::', 8], // multicast
];
for (const [network, prefix] of ipv6) blockedV6.addSubnet(network, prefix, 'ipv6');

const globalUnicast = new BlockList();
globalUnicast.addSubnet('2000::', 3, 'ipv6');

/** True when DevDesk must not connect to this IP address. Unparseable input counts as blocked. */
export function isBlockedAddress(address: string): boolean {
  const ip = address.replace(/^\[|\]$/g, '').split('%')[0] ?? '';
  const family = isIP(ip);
  if (family === 4) return blockedV4.check(ip, 'ipv4');
  if (family === 6) return !globalUnicast.check(ip, 'ipv6') || blockedV6.check(ip, 'ipv6');
  return true;
}
