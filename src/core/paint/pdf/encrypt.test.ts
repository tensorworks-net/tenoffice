import { expect, test } from 'vitest';
import { Aes } from '../../package/crypto/aes.ts';
import { unzlib } from '../../package/inflate.ts';
import { toPdf } from '../pdf.ts';
import type { Page } from '../scene.ts';
import { type Permissions, stirred } from './encrypt.ts';
import { latin } from './testing.ts';

const page: Page = { width: 100, height: 200, scene: [{ type: 'text', x: 5, y: 50, text: 'Hush', width: 20, font: { family: 'Arial', size: 10 }, fill: { type: 'solid', color: [0, 0, 0, 1] } }] };
const locked = (password: string, permissions?: Permissions): string => latin(toPdf([page], { password, permissions, properties: { title: 'Quiet' } }));
const NOTHING = new Uint8Array(), ZERO = new Uint8Array(16), bytes = (text: string): Uint8Array => new TextEncoder().encode(text);

// What a reader does with a password (7.6.4.3.3): the key of the file, or nothing if it is a wrong one.
function keyOf(file: string, password: string, who: 'U' | 'O' = 'U'): Uint8Array | undefined {
  const value = (key: string): Uint8Array => Uint8Array.from(Buffer.from(new RegExp(`/${key} <([0-9a-f]+)>`).exec(file)![1]!, 'hex'));
  const said = value(who), more = who === 'O' ? value('U') : NOTHING, isRight = Buffer.compare(stirred(bytes(password), said.subarray(32, 40), more), said.subarray(0, 32)) === 0;
  return isRight ? new Aes(stirred(bytes(password), said.subarray(40, 48), more)).decryptChain(value(`${who}E`), ZERO) : undefined;
}
function unlocked(file: string, key: Uint8Array): string {
  return [...file.matchAll(/<<([^\n]*)>>\nstream\n([^]*?)\nendstream/g)].filter(([, dictionary]) => !dictionary!.includes('/XRef')).map(([, dictionary, body]) => {
    const data = Uint8Array.from(Buffer.from(body!, 'latin1')), plain = new Aes(key).decryptChain(data.subarray(16), data.subarray(0, 16)), content = plain.subarray(0, plain.length - plain.at(-1)!);
    return latin(dictionary!.includes('FlateDecode') ? unzlib(content) : content);
  }).join('\n');
}

test('a file with a password opens with it, or with the one of who may do everything', () => {
  const file = locked('secret', { password: 'boss' });
  expect(file).not.toMatch(/Quiet|Hush|<48757368>/);
  expect(keyOf(file, 'wrong')).toBeUndefined();
  const key = keyOf(file, 'secret')!;
  expect(keyOf(file, 'boss', 'O')).toEqual(key);
  expect(unlocked(file, key)).toMatch(/<48757368> Tj[^]*\/Title \(Quiet\)/);
});

test('letters of a password count however they are composed, up to 127 bytes', () => {
  expect(keyOf(locked('Su\u0308\u00df'), 'S\u00fc\u00df')).toBeDefined();
  expect(keyOf(locked('x'.repeat(200)), 'x'.repeat(127))).toBeDefined();
});

test('without a password to open it, it says what may be done all the same', () => {
  const rights = (permissions: Permissions): number => Number(/\/P (-?\d+)/.exec(locked('', permissions))![1]), has = (permissions: Permissions, ...bits: number[]): boolean[] => bits.map((bit) => Boolean(rights(permissions) & (1 << (bit - 1))));
  expect(keyOf(locked('', { copy: false }), '')).toBeDefined();
  expect(has({ print: 'draft', copy: false }, 3, 12, 5, 4)).toEqual([true, false, false, true]);
  expect(has({ print: false, change: 'fields' }, 3, 12, 5, 4, 6, 9, 11)).toEqual([false, false, true, false, false, true, false]);
  expect(rights({}) & 3).toBe(0);
});

test('an archive can have no password', () => {
  expect(() => toPdf([page], { password: 'x', archive: 'b' })).toThrow('PDF/A can have no password');
});
