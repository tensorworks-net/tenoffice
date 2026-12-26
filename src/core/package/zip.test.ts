import { expect, test, vi } from 'vitest';
import { LIMITS, setLimits } from '../limits.ts';
import { isZip, packAside, packText, readZip, writeZip, ZipError, type PackedFile, type ZipFile } from './zip.ts';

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
  const png = [0x89, 0x50, 0x4e, 0x47], mp4 = [0, 0, 0, 24, ...bytes('ftypmp42')], mp3 = [...bytes('ID3'), 4];
  for (const start of [png, mp4, mp3]) expect(writeZip([{ name: 'a', data: concat(new Uint8Array(start), bytes(XML)) }]).length).toBeGreaterThan(XML.length);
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

// Which entries can be read one after the other, with these limits.
function readable(data: Uint8Array, limits: Parameters<typeof setLimits>[0]): string[] {
  setLimits(limits);
  try {
    return [...readZip(data).values()].flatMap(({ name, read }) => { try { read(); return [name]; } catch (error) { expect(error).toBeInstanceOf(ZipError); return []; } });
  } finally { setLimits(LIMITS); }
}

test('all entries together may only come to so much', () => {
  const data = writeZip(['a', 'b', 'c'].map((name) => ({ name, data: new Uint8Array(40_000) })));
  expect(readable(data, {})).toEqual(['a', 'b', 'c']);
  expect(readable(data, { unpacked: 90_000 })).toEqual(['a', 'b']);
  expect(readable(writeZip([{ name: 'a', data: new Uint8Array(100) }, { name: 'b', data: new Uint8Array(1e6) }, { name: 'c', data: bytes('c') }]), { unpacked: 5000 })).toEqual(['a']); // the largest ends it
  setLimits({ unpacked: 50_000 });
  try {
    const entry = readZip(data).get('a')!;
    for (let i = 0; i < 3; i++) expect(entry.read()).toHaveLength(40_000); // the same again is not more
    expect(Array.from(entry.pieces!(), ({ length }) => length).reduce((a, b) => a + b)).toBe(40_000);
  } finally { setLimits(LIMITS); }
});

test('an entry that says itself that it is too much is not begun, and one that says less than it is ends where it is too much', () => {
  const data = writeZip([{ name: 'a', data: bytes('<row/>'.repeat(200_000)) }]), at = find(data, 'PK\x01\x02') + 24;
  const read = (file: Uint8Array): number => {
    let length = 0;
    expect(() => { for (const piece of readZip(file).get('a')!.pieces!()) length += piece.length; }).toThrow('a is too large');
    return length;
  };
  setLimits({ unpacked: 300_000 });
  try {
    expect(read(data)).toBe(0);
    const found = read(patched(data, at, 9, 0, 0, 0));
    expect(found).toBeGreaterThan(200_000);
    expect(found).toBeLessThan(500_000);
  } finally { setLimits(LIMITS); }
  expect(readZip(patched(data, at, 0, 0, 0, 0xf0)).get('a')!.read()).toHaveLength(1_200_000); // which cannot be
});

test('entries that lie over each other are not gigabytes', () => {
  const one = writeZip([{ name: '0', data: new Uint8Array(2 ** 25) }]), at = find(one, 'PK\x01\x02'), end = find(one, 'PK\x05\x06'), header = one.subarray(at, end);
  const many = concat(one.subarray(0, at), ...Array.from({ length: 40 }, (_, i) => patched(header, 46, 0x30 + i)), one.subarray(end));
  expect(many.length).toBeLessThan(40_000);
  expect(readZip(many).size).toBe(40);
  expect(readable(many, {})).toEqual(['0', '1']); // 64 MB
});

test('stored entries that lie over each other are not either', () => {
  const data = writeZip(Array.from({ length: 50 }, (_, i) => ({ name: `${String(i).padStart(2, '0')}.txt`, data: new Uint8Array(i ? 1 : 100_000).fill(65), store: true })));
  const heads = Array.from({ length: 50 }, (_, i) => i).reduce<number[]>((found) => [...found, find(data, 'PK\x01\x02', (found.at(-1) ?? -1) + 1)], []);
  for (const head of heads) { data.copyWithin(head + 16, heads[0]! + 16, heads[0]! + 28); data.copyWithin(head + 42, heads[0]! + 42, heads[0]! + 46); }
  let sum = 0;
  expect(() => { for (const entry of readZip(data).values()) sum += entry.read().length; }).toThrow(ZipError);
  expect(sum).toBeGreaterThanOrEqual(100_000);
  expect(sum).toBeLessThan(600_000);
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
  expect(contents(writeZip([{ name: 'a', data: read }])).a).toMatch(/^One0 two/);
  const wrong = patched(quick, find(quick, 'PK\x01\x02') + 16, 1, 2, 3, 4);
  expect(contents(writeZip([{ name: 'a', data: readZip(wrong).get('a')!.read() }])).a).toMatch(/^one0 two/);
});

test('what is long is packed by the browser, and by us if that cannot', async () => {
  const pieces = (count: number): string[] => Array.from({ length: count }, (_, i) => `é${i * i};`), read = (file: PackedFile | ZipFile): string => new TextDecoder().decode(readZip(writeZip([file])).get('a')!.read()), Native = globalThis.CompressionStream;
  for (const count of [0, 10, 700_000]) {
    const texts = pieces(count), aside = await packText('a', texts), data = bytes(texts.join('')), whole = await packAside({ name: 'a', data });
    vi.stubGlobal('CompressionStream', class { constructor() { throw new TypeError('deflate-raw'); } });
    const without = await packText('a', texts), again = { name: 'a', data: data.slice() };
    expect(await packAside(again)).toBe(again);
    vi.stubGlobal('CompressionStream', Native);
    for (const file of [aside, without, whole]) expect(read(file) === texts.join('')).toBe(true);
    if (count < 1000) expect([aside, whole]).toEqual([without, { name: 'a', data }]); else expect(aside.body.length).toBeLessThan(without.body.length);
  }
});

test('an archive with nothing in it is one', () => {
  expect(readZip(writeZip([])).size).toBe(0);
});
