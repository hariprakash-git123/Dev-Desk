import { describe, expect, it } from 'vitest';
import { isBlockedAddress } from '../src/address';

describe('isBlockedAddress', () => {
  it.each([
    '0.0.0.0',
    '10.0.0.1',
    '10.255.255.255',
    '100.64.0.1',
    '127.0.0.1',
    '127.255.255.254',
    '169.254.169.254', // cloud metadata
    '172.16.0.1',
    '172.31.255.255',
    '192.0.0.1',
    '192.0.2.10',
    '192.168.1.1',
    '198.18.0.1',
    '198.51.100.7',
    '203.0.113.9',
    '224.0.0.1',
    '255.255.255.255',
  ])('blocks the IPv4 address %s', (address) => {
    expect(isBlockedAddress(address)).toBe(true);
  });

  it.each([
    '::',
    '::1',
    '[::1]',
    '::ffff:127.0.0.1', // IPv4-mapped loopback
    '::ffff:7f00:1', // the same, written in hex
    '::ffff:169.254.169.254',
    '::ffff:8.8.8.8', // mapped addresses are refused outright, public or not
    '64:ff9b::a00:1', // NAT64 to 10.0.0.1
    '2002:a00:1::1', // 6to4 wrapping 10.0.0.1
    '2001:0:4136:e378::1', // Teredo
    '2001:db8::1',
    'fc00::1',
    'fd00:ec2::254', // AWS metadata over IPv6
    'fe80::1',
    'fe80::1%eth0',
    'ff02::1',
  ])('blocks the IPv6 address %s', (address) => {
    expect(isBlockedAddress(address)).toBe(true);
  });

  it.each([
    '8.8.8.8',
    '1.1.1.1',
    '93.184.216.34',
    '172.32.0.1',
    '100.128.0.1',
    '2606:4700::1111',
    '2a00:1450:4001::200e',
  ])('allows the public address %s', (address) => {
    expect(isBlockedAddress(address)).toBe(false);
  });

  it.each(['', 'localhost', 'example.com', '999.1.1.1', '1.2.3', 'not an ip'])(
    'treats %j, which is not an IP address, as blocked',
    (value) => {
      expect(isBlockedAddress(value)).toBe(true);
    },
  );
});
