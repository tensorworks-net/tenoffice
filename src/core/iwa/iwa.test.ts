import { expect, test } from 'vitest';
import { iwa, message } from '../../../test/iwa.ts';
import { DamagedError } from '../error.ts';
import { readCell } from './cell.ts';
import { shownValue } from './format.ts';
import { Message } from './message.ts';
import { unpackIwa } from './snappy.ts';
import { paragraphsOf } from './story.ts';
import { fontOf } from './style.ts';

const made = (fields: Parameters<typeof message>[0]): Message => new Message(Uint8Array.from(message(fields)));

test('blocks of new bytes and of copies are unpacked', () => {
  // 'ab', and then six letters from two back
  expect(new TextDecoder().decode(unpackIwa(Uint8Array.of(0, 6, 0, 0, 8, 1 << 2, 97, 98, (6 - 4) << 2 | 1, 2)))).toBe('abababab');
  expect(() => unpackIwa(Uint8Array.of(0, 6, 0, 0, 8, 1 << 2, 97, 98, (6 - 4) << 2 | 1, 9))).toThrow(DamagedError);
  expect(unpackIwa(iwa([{ id: 1, type: 5, fields: { 1: 'x' } }])).length).toBeGreaterThan(5);
});

test('the parts of a cell are where its flags say', () => {
  const data = new Uint8Array(24), view = new DataView(data.buffer);
  data.set([5, 2]);
  view.setUint32(8, 2 | 0x20, true);
  view.setFloat64(12, 1.5, true);
  view.setUint32(20, 7, true);
  expect(readCell(data)).toEqual({ kind: 'number', number: 1.5, cellStyle: 7 });
});

test('values are shown as their formats say', () => {
  const shown = (number: number, format: Parameters<typeof message>[0]) => shownValue({ kind: 'number', number }, { format: made(format) });
  expect(shown(1234.5, { 1: 256, 2: 2, 5: 1 })).toBe('1,234.50');
  expect(shown(0.125, { 1: 258, 2: 1 })).toBe('12.5%');
});

test('a text is taken apart where paragraphs, pages and styles end', () => {
  const run = (...entries: readonly [number, number?][]) => ({ 1: entries.map(([at, id]) => ({ 1: at, ...(id !== undefined && { 2: { 1: id } }) })) });
  const story = made({ 3: 'One\nTwo words\fThree', 5: run([0, 50], [4], [14, 51]), 8: run([0], [8, 60], [13]) });
  expect([...paragraphsOf(story)].map(({ style, end, pieces }) => ({ style, end, pieces: pieces.map((piece) => [piece.text, piece.style]) }))).toEqual([
    { style: 50, end: '\n', pieces: [['One', undefined]] },
    { style: 50, end: '\f', pieces: [['Two ', undefined], ['words', 60]] },
    { style: 51, end: '', pieces: [['Three', undefined]] },
  ]);
});

test('fonts by the names that PostScript has for them', () => {
  expect(fontOf('HelveticaNeue-Bold')).toEqual({ font: { latin: 'Helvetica Neue' }, bold: true });
  expect(fontOf('TimesNewRomanPS-ItalicMT')).toEqual({ font: { latin: 'Times New Roman' }, italic: true });
});
