import { expect, test } from 'vitest';
import { DocumentError } from '../../error.ts';
import { LIMITS, setLimits } from '../../limits.ts';
import { isEncryptedOoxml, readCfb } from '../cfb.ts';
import { readZip, writeZip } from '../zip.ts';
import { decryptWord, isEncryptedWord, newRc4, openRc4, openWorkbook, passwordVerifier, readEncryptedSummary, Rc4Cipher } from './binary.ts';
import { md5 } from './hash.ts';
import { decryptOdf, encryptOdf } from './odf.ts';
import { decryptOoxml, encryptOoxml } from './ooxml.ts';
import { concat, uint32, utf16 } from './password.ts';

const bytes = (length: number) => Uint8Array.from({ length }, (_, i) => (i * 7 + (i >> 3)) & 255);
const refused = (message: RegExp) => expect.objectContaining({ name: 'DocumentError', reason: 'password', message: expect.stringMatching(message) as string });
function failure(work: () => unknown): unknown {
  try {
    work();
  } catch (error) {
    return error;
  }
  return undefined;
}

test('OOXML packages, both ways', () => {
  for (const [way, length] of [['agile', 5000], ['standard', 0], ['standard', 5001]] as const) {
    const file = readCfb(encryptOoxml(bytes(length), 'Pässword', way));
    expect(isEncryptedOoxml(file)).toBe(true);
    expect(decryptOoxml(file, 'Pässword'), `${way} ${length}`).toEqual(bytes(length));
  }
});

test('without a password, the one that everybody knows is tried', () => {
  const file = readCfb(encryptOoxml(bytes(10), 'VelvetSweatshop', 'standard'));
  expect(decryptOoxml(file)).toEqual(bytes(10));
  expect(failure(() => decryptOoxml(file, 'x'))).toEqual(refused(/wrong/));
  expect(failure(() => decryptOoxml(readCfb(encryptOoxml(bytes(10), 'secret', 'standard'))))).toEqual(refused(/protected/));
});

test('RC4 with 128 bits, and the header it is opened by', () => {
  const { header, cipher } = newRc4('secret'), data = bytes(3000);
  expect(openRc4(header, 'secret').stream(cipher.stream(data, 512), 512)).toEqual(data);
  expect(openRc4(header, 'secret').block(cipher.block(data, 7), 7)).toEqual(data);
  expect(failure(() => openRc4(header, 'Secret'))).toEqual(refused(/wrong/));
  expect(() => openRc4(header.subarray(0, 30), 'secret')).toThrow(DocumentError);
});

// As Office 97 did it: the key is a hash of a hash, cut down to 40 bits.
function office97(password: string): { header: Uint8Array; cipher: Rc4Cipher } {
  const salt = bytes(16), verifier = bytes(16).reverse(), start = concat(md5(utf16(password)).subarray(0, 5), salt);
  const key = md5(concat(...Array.from({ length: 16 }, () => start))).subarray(0, 5);
  const cipher = new Rc4Cipher((block) => md5(concat(key, uint32(block))));
  return { cipher, header: concat(Uint8Array.of(1, 0, 1, 0), salt, cipher.block(concat(verifier, md5(verifier)))) };
}

const record = (type: number, data: Uint8Array) => concat(new Uint8Array(new Uint16Array([type, data.length]).buffer), data);

test('a workbook: records are decrypted, but for some and for the place of a sheet', () => {
  const { header, cipher } = office97('secret');
  const records = [record(0x809, bytes(16)), record(0x2f, concat(Uint8Array.of(1, 0), header)), record(0x85, bytes(20)), record(0x5, bytes(3000))];
  const plain = concat(...records), encrypted = plain.slice(), opened = cipher.stream(plain, 1024);
  const sheet = records[0]!.length + records[1]!.length, last = sheet + records[2]!.length;
  encrypted.set(opened.subarray(sheet + 8, last), sheet + 8);
  encrypted.set(opened.subarray(last + 4), last + 4);
  expect(openWorkbook(encrypted, 'secret')!(encrypted)).toEqual(plain);
  expect(openWorkbook(plain.subarray(0, 20))).toBeUndefined();
  expect(failure(() => openWorkbook(encrypted))).toEqual(refused(/protected/));
});

test('a Word document: three streams, the first with a header in the clear', () => {
  const { header, cipher } = office97('secret');
  const main = bytes(2000), table = concat(header, bytes(700)), data = bytes(600);
  main.set([0xec, 0xa5, 0xc1, 0], 0);
  main.set([0, 1, 0, 0, header.length, 0, 0, 0], 10);
  const locked = cipher.stream(main, 512), lockedTable = cipher.stream(table, 512);
  locked.set(main.subarray(0, 68));
  lockedTable.set(header);
  expect(isEncryptedWord(locked)).toBe(true);
  const opened = decryptWord({ main: locked, table: lockedTable, data: cipher.stream(data, 512) }, 'secret');
  expect([opened.main, opened.table, opened.data]).toEqual([main, table, data]);
});

test('the 16-bit verifier of a password', () => {
  expect(passwordVerifier('password')).toBe(0x83af);
  expect(passwordVerifier('test')).toBe(0xcbeb);
});

test('hidden properties: a list of streams, each a block of its own', () => {
  const { cipher } = office97('secret'), first = bytes(30), second = bytes(50);
  const describe = (start: number, length: number, block: number, name: string) => concat(uint32(start), uint32(length), Uint8Array.of(block, 0, name.length, 1), uint32(0), utf16(`${name}\0`));
  const list = concat(uint32(2), describe(8, 30, 0, 'a'), describe(38, 50, 1, 'bc'));
  const found = readEncryptedSummary(concat(cipher.block(concat(uint32(88), uint32(list.length))), cipher.block(first, 0), cipher.block(second, 1), cipher.block(list)), cipher);
  expect([...found]).toEqual([['a', first], ['bc', second]]);
});

test('an OpenDocument package', async () => {
  const text = (value: string) => new TextEncoder().encode(value);
  const manifest = '<manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0"><manifest:file-entry manifest:full-path="content.xml" manifest:media-type="text/xml"/></manifest:manifest>';
  const files = [{ name: 'mimetype', data: text('x'), store: true }, { name: 'content.xml', data: text('<x/>'.repeat(3000)) }, { name: 'META-INF/manifest.xml', data: text(manifest) }];
  const plain = readZip(writeZip(files)), locked = readZip(writeZip(await encryptOdf(files, 'Pässword')));
  expect(await decryptOdf(plain)).toBe(plain);
  expect((await decryptOdf(locked, 'Pässword')).get('content.xml')!.read()).toEqual(files[1]!.data);
  await expect(decryptOdf(locked)).rejects.toEqual(refused(/protected/));
  await expect(decryptOdf(locked, 'x')).rejects.toEqual(refused(/wrong/));
});

test('an OpenDocument package whose password would take hours to try, or whose parts come to too much', async () => {
  const names = Array.from({ length: 11 }, (_, i) => `${i}.xml`), text = (value: string) => new TextEncoder().encode(value);
  const manifest = `<manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0">${names.map((name) => `<manifest:file-entry manifest:full-path="${name}"/>`).join('')}</manifest:manifest>`;
  const locked = await encryptOdf([...names.map((name) => ({ name, data: new Uint8Array(1e5) })), { name: 'META-INF/manifest.xml', data: text(manifest) }], 'x');
  let salt = 0;
  const slow = locked.map((file) => (file.name.startsWith('META') ? { ...file, data: text(new TextDecoder().decode(file.data).replaceAll('"100000"', '"10000000"').replace(/(manifest:salt=")../g, (_, begin: string) => `${begin}${String.fromCharCode(65 + salt++)}A`)) } : file));
  await expect(decryptOdf(readZip(writeZip(slow)), 'x')).rejects.toMatchObject({ reason: 'unsupported' });

  setLimits({ unpacked: 1e6 });
  try {
    const entries = await decryptOdf(readZip(writeZip(locked)), 'x'), read = (count: number): number[] => names.slice(0, count).map((name) => entries.get(name)!.read().length);
    expect(read(10)).toEqual(Array.from({ length: 10 }, () => 1e5));
    read(10); // each counts once
    expect(failure(() => read(11))).toMatchObject({ reason: 'damaged' });
  } finally { setLimits(LIMITS); }
});
