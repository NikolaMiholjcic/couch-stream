import { base64ToHex, shortCode } from '../src/index';

test('shortCode from colon hex', () => expect(shortCode('ab:cd:12:34:ef:00')).toBe('ABCD-1234'));
test('shortCode from plain hex', () => expect(shortCode('ABCD1234EF')).toBe('ABCD-1234'));
test('base64ToHex', () => expect(base64ToHex('q80SNA==')).toBe('abcd1234'));
