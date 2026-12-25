import { expect, test } from 'vitest';
import { isZip, readZip, writeZip, ZipError } from './zip.ts';

const bytes = (text: string) => new TextEncoder().encode(text);
const text = (data: Uint8Array) => new TextDecoder().decode(data);
const XML = '<x/>'.repeat(500);
const archive = () => writeZip([{ name: 'mimetype', data: bytes('a/b'), store: true }, { name: 'dir/ü.xml', data: bytes(XML) }]);
const contents = (data: Uint8Array) => Object.fromEntries([...readZip(data)].map(([name, entry]) => {
  const whole = text(entry.read());
  expect(Array.from(entry.pieces!(), text).join('')).toBe(whole);
  return [name, whole];
}));
const WHOLE = { mimetype: 'a/b', 'dir/ü.xml': XML };

// Where a header with this signature is.
function find(data: Uint8Array, signature: string, from = 0): number {
  return text(data.map((byte) => byte & 127)).indexOf(signature, from);
}
function patched(data: Uint8Array, at: number, ...values: number[]): Uint8Array {
  const result = data.slice();
  result.set(values, at);
  return result;
}
const concat = (...parts: Uint8Array[]) => new Uint8Array(parts.flatMap((part) => [...part]));

test('files come back in order, and the same files give the same bytes', () => {
  const data = archive();
  expect(isZip(data)).toBe(true);
  expect([...readZip(data).keys()]).toEqual(['mimetype', 'dir/ü.xml']);
  expect(contents(data)).toEqual(WHOLE);
  expect(archive()).toEqual(data);
});

test('a stored entry is not compressed, and neither is what cannot be', () => {
  expect(text(archive())).toContain('mimetypea/b');
  const png = concat(new Uint8Array([0x89, 0x50, 0x4e, 0x47]), bytes(XML));
  expect(writeZip([{ name: 'a.png', data: png }]).length).toBeGreaterThan(XML.length);
});

test('what is read shares no memory with the archive', () => {
  const data = archive();
  expect(readZip(data).get('mimetype')!.read().buffer.byteLength).toBe(3);
});

test('an archive without its directory gives the entries that are whole', () => {
  const data = archive(), directory = find(data, 'PK\x01\x02');
  expect(contents(data.subarray(0, data.length - 60))).toEqual(WHOLE);
  expect(contents(data.subarray(0, directory))).toEqual(WHOLE);
  expect(contents(data.subarray(0, directory - 1))).toEqual({ mimetype: 'a/b' });
});

test('junk before and after the archive', () => {
  expect(contents(concat(bytes('HTTP/1.1 200 OK\n\n'), archive()))).toEqual(WHOLE);
  expect(contents(concat(archive(), bytes('\r\n\r\n')))).toEqual(WHOLE);
  expect(contents(concat(archive(), new Uint8Array(100_000)))).toEqual(WHOLE);
});

test('wrong checksums and sizes', () => {
  const data = archive(), second = find(data, 'PK\x01\x02', find(data, 'PK\x01\x02') + 1);
  expect(contents(patched(data, second + 16, 1, 2, 3, 4))).toEqual(WHOLE);
  for (const field of [20, 24]) for (const value of [[0, 0, 0, 0], [5, 0, 0, 0], [0, 0, 0, 0x70]]) expect(contents(patched(data, second + field, ...value))).toEqual(WHOLE);
});

test('a size that is wrong is noticed after much has been read', () => {
  const large = Array.from({ length: 50_000 }, (_, i) => `<c>${(i * 7919) % 100_003}</c>`).join(''), data = writeZip([{ name: 'a', data: bytes(large) }]);
  expect(contents(patched(data, find(data, 'PK\x01\x02') + 20, 0, 0, 2, 0))).toEqual({ a: large });
});

test('sizes that follow the data', () => {
  // As a writer that streams has it: no sizes in the local header, and the directory cut off.
  const [first, second] = [bytes('one'), bytes('two')].map((data, i) => {
    const local = writeZip([{ name: `${i}`, data: data }]).subarray(0, 30 + 1 + 3);
    return concat(patched(patched(local, 6, 8), 14, ...new Array<number>(12).fill(0)), bytes('PK\x07\x08'), new Uint8Array(12));
  }) as [Uint8Array, Uint8Array];
  expect(contents(concat(first, second, bytes('PK\x03\x04')))).toMatchObject({ 0: 'one' });
  const packed = archive(), at = find(packed, 'PK\x03\x04', 1);
  const streamed = patched(patched(packed.subarray(0, find(packed, 'PK\x01\x02')), at + 6, 8), at + 14, ...new Array<number>(12).fill(0));
  expect(contents(concat(streamed, bytes('PK\x07\x08'), new Uint8Array(12)))).toEqual(WHOLE);
});

test('of two entries with one name the first counts', () => {
  expect(contents(writeZip([{ name: 'a', data: bytes('1') }, { name: 'a', data: bytes('2') }]))).toEqual({ a: '1' });
});

test('more entries than zip had room for', () => {
  const files = Array.from({ length: 70_000 }, (_, i) => ({ name: `${i}`, data: bytes(`${i}`), store: true }));
  const data = writeZip(files), entries = readZip(data);
  expect(find(data, 'PK\x06\x06')).toBeGreaterThan(0);
  expect(entries.size).toBe(70_000);
  expect(text(entries.get('69999')!.read())).toBe('69999');
});

test('a damaged entry only costs itself', () => {
  const data = archive(), local = find(data, 'PK\x03\x04', 1);
  const entries = readZip(patched(data, local + 40, 0xff, 0xff, 0xff, 0xff));
  expect(text(entries.get('mimetype')!.read())).toBe('a/b');
  expect(() => entries.get('dir/ü.xml')!.read()).toThrow(ZipError);
});

test('anything else is refused', () => {
  for (const data of [bytes('hello, this is not a zip archive at all'), new Uint8Array(), bytes('PK\x03\x04'), bytes('PK\x05\x06')]) {
    expect(() => readZip(data)).toThrow(ZipError);
  }
});

test('what was read is written in the compressed form it had, unless it was changed', () => {
  const data = bytes(Array.from({ length: 900 }, (_, i) => `one${i * i} two `).join('')), quick = writeZip([{ name: 'a', data }], 'fast'), usual = writeZip([{ name: 'a', data }]);
  const read = readZip(quick).get('a')!.read();
  expect(quick).not.toEqual(usual);
  expect(writeZip([{ name: 'a', data: read }])).toEqual(quick);
  read[0] = 0x4f;
  expect(contents(writeZip([{ name: 'a', data: read }])).a).toMatch(/^One two/);
  const wrong = patched(quick, find(quick, 'PK\x01\x02') + 16, 1, 2, 3, 4);
  expect(contents(writeZip([{ name: 'a', data: readZip(wrong).get('a')!.read() }])).a).toMatch(/^one two/);
});

test('an archive with nothing in it is one', () => {
  expect(readZip(writeZip([])).size).toBe(0);
});
