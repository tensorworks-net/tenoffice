import { expect, test } from 'vitest';
import { checkCfb } from '../../../test/strict/cfb.ts';
import { CfbError, findStorage, hasStream, isCfb, readCfb, readStream, writeCfb, type CfbSource } from './cfb.ts';

const fill = (length: number, seed = 1) => Uint8Array.from({ length }, (_, i) => (i * seed + (i >> 8)) & 255);
const CLASS = '00020906-0000-0000-c000-000000000046';
const sample: CfbSource = {
  clsid: CLASS,
  entries: [
    ['WordDocument', fill(10_000)], ['1Table', fill(4096, 3)], ['small', fill(100, 5)], ['empty', new Uint8Array()],
    ['Macros', { entries: [['VBA', { entries: [['dir', fill(700, 7)]] }], ['PROJECT', fill(65, 9)]] }],
  ],
};

test('storages and streams come back', () => {
  const data = writeCfb(sample), root = readCfb(data);
  expect(isCfb(data)).toBe(true);
  expect(root.clsid).toBe(CLASS);
  expect([...root.entries.keys()].sort()).toEqual(['1Table', 'Macros', 'WordDocument', 'empty', 'small']);
  for (const [path, content] of [['WordDocument', fill(10_000)], ['1Table', fill(4096, 3)], ['small', fill(100, 5)], ['empty', new Uint8Array()], ['Macros/VBA/dir', fill(700, 7)], ['Macros/PROJECT', fill(65, 9)]] as const) {
    expect(readStream(root, path), path).toEqual(content);
  }
});

test('the same content gives the same bytes, also when it was read', () => {
  expect(writeCfb(sample)).toEqual(writeCfb(sample));
  const sorted = writeCfb(readCfb(writeCfb(sample)));
  expect(writeCfb(readCfb(sorted))).toEqual(sorted);
});

test('entries are in the order of their letters, of which ß stays one', () => {
  const names = ['ß1', 'T1', 'ss', 'SÀ'], tell = (what: string): void => { throw new Error(what); };
  const data = writeCfb({ entries: names.map((name) => [name, fill(9)]) });
  checkCfb(data, tell);
  expect([...readCfb(data).entries.keys()].sort()).toEqual(names.sort());
});

test('the start of a stream', () => {
  const root = readCfb(writeCfb(sample));
  for (const length of [0, 10, 512, 600, 99_999]) for (const name of ['WordDocument', 'small']) expect(readStream(root, name, length)).toEqual(readStream(root, name)!.slice(0, length));
});

test('names are matched without case', () => {
  const root = readCfb(writeCfb(sample));
  expect(hasStream(root, 'WORDDOCUMENT')).toBe(true);
  expect(hasStream(root, 'macros/vba/DIR')).toBe(true);
  expect(hasStream(root, 'Macros')).toBe(false);
  expect(findStorage(root, 'macros/vba')?.entries.size).toBe(1);
  expect(findStorage(root, 'small/x')).toBeUndefined();
});

test('many entries, and more sectors than the header lists', () => {
  const entries = Array.from({ length: 1000 }, (_, i) => [`stream ${i}`, fill(i, i)] as const);
  const root = readCfb(writeCfb({ entries: [...entries, ['large', fill(9_000_000, 3)]] }));
  expect(root.entries.size).toBe(1001);
  for (const [name, content] of entries) expect(Buffer.compare(readStream(root, name)!, content)).toBe(0);
  expect(Buffer.compare(readStream(root, 'large')!, fill(9_000_000, 3))).toBe(0);
});

test('a file that is cut short gives what there is', () => {
  const data = writeCfb({ entries: [['a', fill(5000)]] });
  for (let end = 0; end < data.length; end += 100) {
    try {
      const found = readStream(readCfb(data.subarray(0, end)), 'a');
      if (found) expect(found.length).toBeLessThanOrEqual(5000);
    } catch (error) {
      expect(error).toBeInstanceOf(CfbError);
    }
  }
});

test('chains and trees that go in circles end', () => {
  const data = writeCfb(sample), view = new DataView(data.buffer);
  const fat = (view.getUint32(76, true) + 1) * 512, directory = (view.getUint32(48, true) + 1) * 512;
  const circle = data.slice(), circles = new DataView(circle.buffer);
  for (let i = 0; i < 128; i++) circles.setUint32(fat + i * 4, 0, true);
  expect(() => readCfb(circle)).not.toThrow();
  const tree = data.slice(), trees = new DataView(tree.buffer);
  for (let i = 0; i < 4; i++) for (const field of [68, 72, 76]) trees.setUint32(directory + i * 128 + field, 1, true);
  expect(readCfb(tree).entries.size).toBeGreaterThan(0);
});

test('a stream the damaged tree has lost is found', () => {
  const data = writeCfb({ entries: [['a', fill(10)], ['bb', fill(20)], ['ccc', fill(30)]] }), view = new DataView(data.buffer);
  const directory = (view.getUint32(48, true) + 1) * 512;
  for (let i = 1; i < 4; i++) for (const field of [68, 72]) view.setUint32(directory + i * 128 + field, 999, true);
  expect([...readCfb(data).entries.keys()].sort()).toEqual(['a', 'bb', 'ccc']);
});

test('what a damaged directory has no name for is left out, so that what was read can be written', () => {
  const data = writeCfb({ entries: [['a', fill(10)], ['bb', fill(20)]] }), view = new DataView(data.buffer);
  view.setUint16((view.getUint32(48, true) + 1) * 512 + 128 + 64, 2, true);
  const root = readCfb(data);
  expect([...root.entries.keys()]).toEqual(['bb']);
  expect(readCfb(writeCfb(root)).entries.size).toBe(1);
});

test('streams that lie in one place are not gigabytes, also when their beginning was looked at before', () => {
  const NAME = 'x', data = writeCfb({ entries: Array.from({ length: 100 }, (_, i) => [`${NAME}${i}`, new Uint8Array(i ? 5000 : 2e6)] as const) }), view = new DataView(data.buffer);
  const entries = Array.from({ length: data.length >> 7 }, (_, i) => i * 128).filter((at) => at >= 512 && view.getUint16(at, true) === NAME.charCodeAt(0) && view.getUint16(at + 64, true) >= 6 && data[at + 66] === 2);
  const large = entries.find((at) => view.getUint32(at + 120, true) === 2e6)!;
  expect(entries).toHaveLength(100);
  for (const at of entries) data.copyWithin(at + 116, large + 116, large + 124);
  const all = [...readCfb(data).entries.values()].flatMap((entry) => ('read' in entry ? [entry] : []));
  for (const stream of all) expect(stream.read(8)).toHaveLength(8);
  let sum = 0;
  expect(() => { for (const stream of all) sum += stream.read().length; }).toThrow(CfbError);
  expect(sum).toBeLessThan(90e6);
  const honest = readCfb(writeCfb({ entries: [['a', new Uint8Array(70e6)]] })).entries.get('a');
  for (let i = 0; i < 5; i++) expect(honest && 'read' in honest && honest.read().length).toBe(70e6);
});

test('anything else is refused', () => {
  expect(() => readCfb(new Uint8Array(1000))).toThrow(CfbError);
  expect(() => readCfb(writeCfb(sample).subarray(0, 500))).toThrow(CfbError);
  expect(() => writeCfb({ entries: [['x'.repeat(32), new Uint8Array()]] })).toThrow(RangeError);
});
