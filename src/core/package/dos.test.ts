import { expect, test } from 'vitest';
import { decodeDos } from './dos.ts';

test('the pages of DOS differ in what comes after ASCII', () => {
  const bytes = Uint8Array.of(0x41, 0x81, 0x9b, 0xe1, 0xa5, 0xff);
  expect(decodeDos(bytes, 437)).toBe('Aü¢ßÑ\xa0');
  expect(decodeDos(bytes, 850)).toBe('AüøßÑ\xa0');
  expect(decodeDos(bytes, 851)).toBe('AüάηΒ\xa0');
  expect(decodeDos(bytes, 852)).toBe('AüŤßą\xa0');
});

test('every byte is one character', () => {
  const all = Uint8Array.from({ length: 256 }, (_, byte) => byte);
  for (const page of [437, 850, 851, 852] as const) expect(decodeDos(all, page)).toHaveLength(256);
});
