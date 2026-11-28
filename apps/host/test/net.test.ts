import { isLanAddress } from '../src/main/net';

test.each([
  '192.168.1.5',
  '10.0.0.1',
  '172.31.255.1',
  '172.16.0.0',
  '100.101.1.1',
  '100.64.0.1',
  '100.127.255.254',
  '169.254.3.3',
  '::ffff:192.168.0.2',
  '::FFFF:100.100.1.1',
  'fe80::1',
  'fe80::1%12',
  'fd7a:115c:a1e0::1',
  '::1',
  '127.0.0.1',
])('accepts %s', (ip) => expect(isLanAddress(ip)).toBe(true));

test.each([
  '8.8.8.8',
  '172.32.0.1',
  '172.15.255.255',
  '100.128.0.1',
  '100.63.255.255',
  '2001:db8::1',
  '::ffff:8.8.8.8',
  '::',
  'garbage',
  '',
  undefined,
])('rejects %s', (ip) => expect(isLanAddress(ip)).toBe(false));
