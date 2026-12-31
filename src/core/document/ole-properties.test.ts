import { expect, test } from 'vitest';
import type { DocumentProperties } from './document.ts';
import { readMacroSignature, readOleProperties, readOleThumbnail, writeOleProperties } from './ole-properties.ts';

const full: DocumentProperties = {
  title: 'Q&A', subject: 'Größe', author: 'Ann', lastAuthor: '山田', keywords: 'a, b', description: 'd', category: 'c', status: 'Draft', language: 'en-US',
  revision: 7, created: '2020-01-02T03:04:05Z', modified: '2021-01-02T03:04:05.678Z', printed: '2019-01-01T00:00:00Z',
  application: 'Microsoft Office Word', company: 'C', manager: 'M', template: 'Normal.dot',
  custom: { text: 'a<b', whole: -3, large: 1e12, half: 0.5, yes: true, no: false, on: '2020-01-02T03:04:05Z', 'naïve': '' },
  extra: '<ep:Properties><ep:TotalTime>42</ep:TotalTime></ep:Properties>',
};
const streams = (properties: DocumentProperties) => writeOleProperties(properties).map(([, data]) => data) as [Uint8Array, Uint8Array];

test('all properties come back', () => {
  expect(readOleProperties(...streams(full))).toEqual(full);
});

test('what signs macros is beside the properties', () => {
  const signature = Uint8Array.of(1, 2, 3, 4, 5), [[, summary], [, more]] = writeOleProperties(full, signature) as [[string, Uint8Array], [string, Uint8Array]];
  expect(readMacroSignature(more)).toEqual(signature);
  expect(readOleProperties(summary, more)).toEqual(full);
  expect(readMacroSignature(streams(full)[1])).toBeUndefined();
});

test('either stream may be missing', () => {
  const [summary, more] = streams(full);
  expect(readOleProperties(undefined, undefined)).toEqual({});
  expect(readOleProperties(summary).company).toBeUndefined();
  expect(readOleProperties(undefined, more)).toEqual({ category: 'c', status: 'Draft', language: 'en-US', company: 'C', manager: 'M', custom: full.custom });
});

// A set with one property, in a stream of its own.
function stream(codepage: number, value: number[], id = 2): Uint8Array {
  const [summary] = streams({ title: 'x' });
  const set = [...new Uint8Array(new Uint32Array([0, 2, 1, 24, id, 32]).buffer), 2, 0, 0, 0, codepage & 255, codepage >> 8, 0, 0, ...value];
  return new Uint8Array([...summary.subarray(0, 48), ...set]);
}

test('the thumbnail is a counted clipboard value without the final alignment padding', () => {
  const picture = (length: number, tag: number, format: number) =>
    stream(1252, [...new Uint8Array(new Uint32Array([71, length, tag, format]).buffer), 3, 1, 4, 0], 17);
  expect(readOleThumbnail(picture(11, -1, 14))).toEqual({ format: 14, data: Uint8Array.of(3, 1, 4) });
  expect(readOleThumbnail(picture(11, -2, 3))?.format).toBe(3);
  for (const invalid of [picture(8, -1, 14), picture(13, -1, 14), picture(11, 0, 14), picture(11, -1, 4)]) {
    expect(readOleThumbnail(invalid)).toBeUndefined();
  }
});

test('text is in the code page the set names, and ends at a zero', () => {
  expect(readOleProperties(stream(1251, [30, 0, 0, 0, 4, 0, 0, 0, 0xc4, 0xe0, 0, 0x41])).title).toBe('Да');
  expect(readOleProperties(stream(1200, [30, 0, 0, 0, 4, 0, 0, 0, 0x41, 0, 0, 0])).title).toBe('A');
  expect(readOleProperties(stream(1252, [31, 0, 0, 0, 2, 0, 0, 0, 0x14, 0x04, 0, 0])).title).toBe('Д');
});

test('damage costs the value, not the rest', () => {
  expect(readOleProperties(stream(1252, [30, 0, 0, 0, 0xff, 0xff, 0xff, 0xff, 0x41]))).toEqual({});
  const [summary, more] = streams(full);
  for (const data of [summary, more]) {
    for (let end = 0; end < data.length; end++) readOleProperties(data.subarray(0, end), data.subarray(0, end));
    for (let i = 0; i < data.length; i++) {
      const damaged = data.slice();
      damaged[i]! ^= 1 << (i % 8);
      readOleProperties(damaged, damaged);
    }
  }
});
