import { expect, test } from 'vitest';
import { isZip, readZip, writeZip, ZipError } from './zip.ts';

const bytes = (text: string) => new TextEncoder().encode(text);
const text = (data: Uint8Array) => new TextDecoder().decode(data);
const archive = () => writeZip([{ name: 'mimetype', data: bytes('a/b'), store: true }, { name: 'dir/ü.xml', data: bytes('<x/>'.repeat(500)) }]);

test('files come back in order, and the same files give the same bytes', () => {
  const data = archive();
  const entries = readZip(data);
  expect(isZip(data)).toBe(true);
  expect([...entries.keys()]).toEqual(['mimetype', 'dir/ü.xml']);
  expect(text(entries.get('dir/ü.xml')!.read())).toBe('<x/>'.repeat(500));
  expect(archive()).toEqual(data);
});

test('a stored entry is not compressed', () => {
  expect(text(archive())).toContain('mimetypea/b');
});

test('an archive without its directory gives the entries that are whole', () => {
  const data = archive();
  expect([...readZip(data.subarray(0, data.length - 60)).keys()]).toEqual(['mimetype', 'dir/ü.xml']);
});

test('anything else is refused', () => {
  expect(() => readZip(bytes('hello, this is not a zip archive at all'))).toThrow(ZipError);
  expect(() => readZip(new Uint8Array())).toThrow(ZipError);
});
