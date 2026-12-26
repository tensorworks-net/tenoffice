import { expect, test } from 'vitest';
import { geometryOf } from './geometry.ts';
import { measureRows } from './heights.ts';
import { looksOf } from './look.ts';
import { textBlock } from './block.ts';
import { paintCells } from './cells.ts';
import { environment, leaves, workbookOf } from './testing.ts';

const TEXT = '東京都の人', LETTER = 11;
const xml = (type: string, alignment: string) => '<x:rPh sb="0" eb="3"><x:t>トウキョウト</x:t></x:rPh><x:rPh sb="4" eb="5"><x:t>ガ</x:t></x:rPh>'
  + `<x:phoneticPr fontId="1" type="${type}" alignment="${alignment}"/>`;
const readings = (sounds: string, width?: number) => {
  const looks = looksOf(workbookOf(), environment.fonts), { lines, height } = textBlock(TEXT, looks.of({}), looks, { sounds, ...(width && { width }) });
  return { height, of: lines.map(({ scene }) => leaves(scene).flatMap((item) => (item.type === 'text' ? [item] : []))) };
};

test('readings are in small letters above what they belong to, in the script that the file says', () => {
  const [above, text] = readings(xml('Hiragana', 'left')).of;
  expect(text!.map(({ text }) => text).join('')).toBe(TEXT);
  expect(above!.map(({ text, x, font }) => [text, x, font.size])).toEqual([['とうきょうと', 0, 6], ['が', 4 * LETTER, 6]]);
  expect(readings(xml('halfwidthKatakana', 'left')).of[0]!.map(({ text }) => text)).toEqual(['ﾄｳｷｮｳﾄ', 'ｶﾞ']);
});

test('readings are centered or spread over their text, and go with it to the next line', () => {
  const centered = readings(xml('fullwidthKatakana', 'center')).of[0]!;
  expect(centered[1]!.x + centered[1]!.width / 2).toBeCloseTo(4.5 * LETTER);
  expect(readings(xml('fullwidthKatakana', 'distributed')).of[0]!.map(({ text }) => text)).toEqual([...'トウキョウト', 'ガ']);
  expect(readings(xml('fullwidthKatakana', 'left'), 4 * LETTER + 1).of.map((items) => items.map(({ text }) => text).join(''))).toEqual(['トウキョウト', '東京都の', 'ガ', '人']);
});

test('where only one line has room, it is there with its readings', () => {
  const wrapped = { align: { wrap: true } }, cells = { A1: { value: TEXT, extra: xml('fullwidthKatakana', 'left'), phonetic: true, format: wrapped } };
  const scene = paintCells(workbookOf({ cells, columns: { A: { width: 4 } }, rows: { 1: { height: 14, custom: true } } }), 0, { top: 0, left: 0, bottom: 0, right: 0 }, environment, { gridLines: false });
  expect(leaves(scene).flatMap((item) => (item.type === 'text' ? [item.text] : [])).join('')).toMatch(/^トウキョウト東京[^人]*$/);
});

test('a row is higher only where a cell shows them', () => {
  const extra = xml('Hiragana', 'left'), workbook = workbookOf({ cells: { A1: { value: TEXT, extra, phonetic: true }, A2: { value: TEXT, extra } } });
  const geometry = geometryOf(workbook, workbook.sheets[0]!, environment.fonts);
  measureRows(workbook, 0, geometry, 0, 1, environment);
  expect(geometry.rows.size(0)).toBeGreaterThan(geometry.rows.size(1) + 4);
});

test('readings have the font that the file names for them', () => {
  const own = xml('Hiragana', 'left').replace(/fontId="1"(.*)\/>/, '$1><x:font><x:sz val="8"/><x:name val="MS Mincho"/></x:font></x:phoneticPr>');
  expect(readings(own).of[0]!.map(({ font }) => font)).toEqual([{ family: 'MS Mincho', size: 8 }, { family: 'MS Mincho', size: 8 }]);
});
