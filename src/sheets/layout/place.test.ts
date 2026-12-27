import { expect, test } from 'vitest';
import { transformPoint } from '../../core/paint/scene.ts';
import type { CellAlign, CellFormat, CellValue, Workbook } from '../model.ts';
import { paintCells } from './cells.ts';
import { COLUMN, environment, leaves, round, type SheetInput, textsIn, wordsIn, workbookOf } from './testing.ts';

const LETTER = 5.5;

const paint = (value: CellValue, format: CellFormat, input: SheetInput = {}) =>
  paintCells(workbookOf({ ...input, cells: { ...input.cells, A1: { value, format } } }), 0, { top: 0, left: 0, bottom: 0, right: 0 }, environment, { gridLines: false });
const aligned = (value: CellValue, align: CellAlign, input?: SheetInput) => textsIn(paint(value, { align }, input));

test('simple lines in a missing symbol font use the same symbols as wrapped cells', () => {
  const shown = (latin: string, value: string, wrap: boolean, present: boolean, number = 'General') => {
    const font = { font: { latin }, size: 10 }, format = { font, align: { wrap }, number };
    const workbook = workbookOf({ cells: { A1: { value, format } } });
    const fonts = present ? environment.fonts : { ...environment.fonts, resolve: () => 'OpenSymbol' };
    const scene = paintCells(workbook, 0, { top: 0, left: 0, bottom: 0, right: 0 }, { ...environment, fonts }, { gridLines: false });
    expect(workbook.sheets[0]!.grid.cell(0, 0)?.value).toBe(value);
    return textsIn(scene).map((part) => part.text).join('');
  };
  for (const wrap of [false, true]) {
    expect(shown('Symbol', 'abgh', wrap, false)).toBe('αβγη');
    expect(shown('Wingdings', 'J', wrap, false)).toBe('☺');
    expect(shown('Symbol', 'abgh', wrap, true)).toBe('abgh');
    expect(shown('Arial', 'abgh', wrap, false)).toBe('abgh');
  }
  expect(shown('Symbol', 'ab', false, false, ';;;_g@*d')).toBe('αβδδδδδδ');
});

test('sides, and indents from them', () => {
  const x = (value: CellValue, align: CellAlign): number => aligned(value, align)[0]!.x, width = 2 * LETTER;
  const left = x('ab', {}), right = x(12, {});
  expect(left).toBeLessThan(3);
  expect(right + width).toBeGreaterThan(COLUMN - 4);
  expect(x(12, { horizontal: 'left' })).toBe(left);
  expect(x('ab', { horizontal: 'right' })).toBe(right);
  expect(x('ab', { horizontal: 'center' })).toBeCloseTo((left + right) / 2, 0);
  expect(x('ab', { horizontal: 'left', indent: 2 }) - left).toBeCloseTo(right - x('ab', { horizontal: 'right', indent: 2 }));
  expect(x('ab', { horizontal: 'left', indent: 2 })).toBeGreaterThan(left + 10);
  expect(x(true, {})).toBeCloseTo((COLUMN - 4 * LETTER) / 2, 0);
  expect(textsIn(paint(12, { number: '@' }))[0]!.x).toBe(left);
});

test('a step of an indent in an OpenDocument is 10 points', () => {
  const ARIAL: CellFormat = { font: { font: { latin: 'Arial' }, size: 10 } };
  const x = (indent: number): number => {
    const workbook = { ...workbookOf({ cells: { A1: { value: 'ab', format: { align: { horizontal: 'left', indent } } } } }), dialect: 'opendocument', styles: { Normal: { format: ARIAL } } } as const;
    return textsIn(paintCells(workbook, 0, { top: 0, left: 0, bottom: 0, right: 0 }, environment, { gridLines: false }))[0]!.x;
  };
  expect(x(2) - x(0)).toBeCloseTo(20);
});

test('top, center and bottom', () => {
  const y = (vertical: CellAlign['vertical']): number => aligned('a', { ...(vertical && { vertical }) }, { rows: { 1: { height: 60 } } })[0]!.y;
  expect(y(undefined)).toBe(y('bottom'));
  expect(y('center')).toBeCloseTo((y('top') + y('bottom')) / 2, 0);
  expect(y('bottom') - y('top')).toBeCloseTo(60 - 12.75, 0);
});

test('vertical distribution centers one line and separates two lines', () => {
  const positions = (value: CellValue, vertical: 'center' | 'distributed' | 'justify' | 'top') =>
    aligned(value, { vertical }, { rows: { 1: { height: 60 } } }).map(({ y }) => y);
  for (const value of [123, 'X', 'abc DEF']) {
    expect(positions(value, 'distributed')).toEqual(positions(value, 'center'));
    expect(positions(value, 'justify')).toEqual(positions(value, 'top'));
  }
  const [first, last] = positions('ab\ncd', 'distributed');
  expect(last! - first!).toBeCloseTo(60 - 12.75);
});

test('of text that is higher than its cell as many lines are shown as have room, and those are aligned', () => {
  const shown = (height: number, vertical: CellAlign['vertical'], dialect?: 'opendocument') => {
    const workbook = { ...workbookOf({ cells: { A1: { value: 'one\ntwo\nthree', format: { align: { wrap: true, ...(vertical && { vertical }) } } } }, rows: { 1: { height } } }), ...(dialect && { dialect }) };
    return textsIn(paintCells(workbook, 0, { top: 0, left: 0, bottom: 0, right: 0 }, environment, { gridLines: false }));
  };
  const single = (height: number, vertical: CellAlign['vertical']): number => aligned('one', { ...(vertical && { vertical }) }, { rows: { 1: { height } } })[0]!.y;
  for (const vertical of ['bottom', 'center'] as const) expect(shown(18, vertical), vertical).toMatchObject([{ text: 'one', y: single(18, vertical) }]);
  expect(shown(28, 'bottom').map(({ text }) => text)).toEqual(['one', 'two']);
  expect(shown(18, 'top').map(({ text }) => text)).toEqual(['one', 'two', 'three']); // the rest is cut off
  expect(shown(18, 'bottom', 'opendocument').map(({ text }) => text)).toEqual(['one', 'two']);
});

test('shrunk to fit: smaller, and no wider than the cell', () => {
  const [text] = leaves(paint('x'.repeat(20), { align: { shrink: true } }));
  const { matrix: [scale] } = text!, size = text!.type === 'text' ? text!.font.size * scale : 0;
  expect(20 * size / 2).toBeLessThanOrEqual(COLUMN);
  expect(20 * size / 2).toBeGreaterThan(COLUMN - 8);
});

test('repeated as often as it fits', () => {
  expect(wordsIn(paint('ab', { align: { horizontal: 'fill' } })).join('')).toBe('abababab');
});

test('what a format repeats fills the cell, and stays apart from the rest', () => {
  const texts = textsIn(paint(5, { number: '"$"* 0' }));
  expect(texts[0]).toMatchObject({ text: '$' });
  expect(texts[0]!.x).toBeLessThan(3);
  expect(texts.at(-1)!.text).toMatch(/5$/);
  expect(textsIn(paint(5, { number: '0*-' })).map(({ text }) => text).join('')).toMatch(/^5-+$/);
});

test('text turned upwards runs up the cell', () => {
  const [item] = leaves(paint('abc', { align: { rotation: 90 } }, { rows: { 1: { height: 60 } } }));
  expect(item!.matrix.slice(0, 4).map(round)).toEqual([0, -1, 1, 0]);
});

test('letters one below the other', () => {
  const texts = aligned('abc', { rotation: 'stacked' }, { rows: { 1: { height: 60 } } });
  expect(texts.map(({ text }) => text)).toEqual(['a', 'b', 'c']);
  expect(texts[1]!.y - texts[0]!.y).toBeGreaterThan(10);
  expect(texts[1]!.x).toBe(texts[0]!.x);
});

test('columns of upright letters', () => {
  const columnsOf = (text: string, align: CellAlign) => aligned(text, { rotation: 'stacked', wrap: true, ...align }, { rows: { 1: { height: 40 } } });
  const places = (text: string, align: CellAlign = {}) => columnsOf(text, align).map(({ text, x, y }) => [text, Math.round(x), Math.round(y)]);
  const [a, b, c] = places('ab\nc', { vertical: 'top' }) as [string, number, number][];
  expect([a![0], b![0], c![0]]).toEqual(['a', 'b', 'c']);
  expect(c![1]! - a![1]!).toBeCloseTo(12.75, 0);
  expect(c![2]).toBe(a![2]);
  const bottom = columnsOf('ab\nc', { vertical: 'bottom' }), spread = columnsOf('ab', { vertical: 'distributed' });
  expect(bottom[2]!.y).toBe(bottom[1]!.y);
  expect(spread[1]!.y - spread[0]!.y).toBeCloseTo(12.75);
  expect(spread[0]!.y).toBeCloseTo(columnsOf('ab', { vertical: 'center' })[0]!.y, 0);
  const full = columnsOf('abcde', { horizontal: 'distributed' }); // three letters fill the cell
  expect(full.map(({ text }) => text).join('')).toBe('abcde');
  expect(full[3]!.x - full[0]!.x).toBeCloseTo(Math.round(COLUMN / 0.75) * 0.75 - 3.75 - 12.75);
  const chinese = columnsOf('\u4e00\u4e8c\u4e09\u56db', {}), xOf = (letter: string) => chinese.find(({ text }) => text === letter)!.x;
  expect(xOf('\u56db')).toBeLessThan(xOf('\u4e00'));
});

test('stacked words move to the next column together', () => {
  const texts = aligned('abc DEF', { rotation: 'stacked', wrap: true, vertical: 'distributed' }, { rows: { 1: { height: 66 } } });
  expect(texts.map(({ text }) => text).join('')).toBe('abcDEF');
  expect(texts[3]!.x - texts[0]!.x).toBeCloseTo(12.75);
  expect(texts[3]!.y).toBe(texts[0]!.y);
});

test('Excel prints distributed Japanese columns left from the unexpanded right edge', () => {
  const text = '東西南北', area = { top: 0, left: 0, bottom: 0, right: 0 };
  const book = workbookOf({
    cells: { A1: { value: text, format: { align: { rotation: 'stacked', horizontal: 'distributed', vertical: 'top', wrap: true } } } },
    rows: { 1: { height: 40 } }, columns: { A: { width: 14 } },
  });
  const screen = textsIn(paintCells(book, 0, area, environment));
  const paper = textsIn(paintCells(book, 0, area, { ...environment, paper: { rows: 1, columns: 1, printer: 1 } }, { pixel: 0 }));
  expect(screen.every(({ x }) => x >= 0)).toBe(true);
  // The right column begins one line height after the left margin. Each letter is centered in the column.
  expect(paper.find(({ text }) => text === '東')!.x).toBeCloseTo(1.92 + 12.75 + (12.75 - 11) / 2, 1);
  const last = paper.find(({ text }) => text === '北')!;
  expect(last.x).toBeLessThan(0);
  expect(last.clip?.x).toBe(0);
  expect(book.sheets[0]!.grid.cell(0, 0)?.value).toBe(text);
});

test('a line may start with Japanese punctuation or end with an opening bracket in Excel', () => {
  const lines = (text: string) => Array.from(Map.groupBy(aligned(text, { wrap: true }, {
    columns: { A: { width: 5 } }, rows: { 1: { height: 60 } },
  }), (item) => item.y).values(), (line) => line.map(({ text }) => text).join(''));
  expect(lines('東「西」')).toEqual(['東「', '西」']);
  expect(lines('東西。南')).toEqual(['東西', '。南']);
});

test('text that is read from right to left begins on the right', () => {
  expect(aligned('\u05d0\u05d1', {})[0]!.x).toBeGreaterThan(COLUMN / 2);
  expect(aligned('\u05d0\u05d1', { readingOrder: 'ltr' })[0]!.x).toBeLessThan(5);
});

test('rich text keeps its parts, wrapped or not', () => {
  const rich = { blocks: [{ type: 'paragraph' as const, props: {}, content: [{ text: 'one ', props: {} }, { text: 'two', props: { bold: true } }] }] };
  expect(wordsIn(paint(rich, {})).join('')).toBe('one two');
  const words = [{ text: 'one two ', props: {} }, { text: 'three', props: { bold: true } }];
  const wrapped = textsIn(paint({ blocks: [{ ...rich.blocks[0]!, content: words }] }, { align: { wrap: true } }, { rows: { 1: { height: 40 } } }));
  expect(new Set(wrapped.map(({ y }) => y)).size).toBe(2);
});

test('lines of turned text are aligned along it by the vertical alignment, whatever the horizontal one', () => {
  const startsOf = (rotation: number, vertical: 'top' | 'center' | 'bottom', horizontal: 'left' | 'center' | 'right') =>
    textsIn(paint('aaaa\nbb', { align: { wrap: true, rotation, vertical, horizontal } }, { rows: { 1: { height: 99 } } })).map(({ y }) => y); // 22 and 11 long
  for (const horizontal of ['left', 'center', 'right'] as const) {
    const cases = [
      [90, 'bottom', [98.25, 98.25]], [90, 'center', [60.5, 55]], [90, 'top', [22.75, 11.75]],
      [-90, 'top', [0.75, 0.75]], [-90, 'center', [38.5, 44]], [-90, 'bottom', [76.25, 87.25]],
    ] as const;
    for (const [rotation, vertical, starts] of cases) startsOf(rotation, vertical, horizontal).forEach((y, i) => expect(y).toBeCloseTo(starts[i]!, 1));
  }
});

test('turned text stays in a row that has room for it, however it is aligned', () => {
  const all = { top: 0, left: 0, bottom: 0, right: 7 }, heights = { rows: { 1: { height: 99 } } };
  for (const rotation of [30, 45, 60, 90, -30, -45, -60, -90])
    for (const vertical of ['top', 'center', 'bottom', 'justify', 'distributed'] as const)
      for (const horizontal of ['general', 'left', 'center', 'right', 'justify', 'distributed'] as const)
        for (const wrap of [true, false]) {
          const format = { align: { wrap, rotation, vertical, horizontal } };
          const scene = paintCells(workbookOf({ ...heights, cells: { D1: { value: 'aaaa\nbb', format } } }), 0, all, environment, { gridLines: false });
          const ends = leaves(scene).flatMap((item) => (item.type !== 'text' ? [] : [0, item.width].map((along) => transformPoint(item.matrix, item.x + along, item.y)[1])));
          expect(ends.length).toBeGreaterThan(0);
          for (const y of ends) expect(y >= -0.01 && y <= 99.01, `${rotation} ${vertical} ${horizontal} ${wrap}: ${y}`).toBe(true);
        }
});

test('words on their side are on the other one than slanted words, unless told otherwise', () => {
  const placeOf = (rotation: number, horizontal: CellAlign['horizontal'] = 'general') => {
    const [item] = leaves(paint('abc', { align: { rotation, horizontal } }, { rows: { 1: { height: 60 } } }));
    return item?.type === 'text' && transformPoint(item.matrix, item.x + item.width / 2, item.y)[0] < COLUMN / 2 ? 'left' : 'right';
  };
  expect([30, 90, -30, -90].map((rotation) => placeOf(rotation))).toEqual(['left', 'right', 'right', 'left']);
  expect([placeOf(90, 'left'), placeOf(-90, 'right')]).toEqual(['left', 'right']);
});

test('text that is turned a little stays in a cell without borders, and is far away in a slanted one', () => {
  const startOf = (rotation: number, borders: CellFormat['borders'] = {}) => {
    const all = { top: 0, left: 0, bottom: 0, right: 9 }, input = { rows: { 1: { height: 40 } } };
    const scene = paintCells(workbookOf({ ...input, cells: { E1: { value: 'abc', format: { align: { rotation }, borders } } } }), 0, all, environment, { gridLines: false });
    return leaves(scene).flatMap((item) => (item.type === 'text' ? [transformPoint(item.matrix, item.x, item.y)[0] - 4 * COLUMN] : []))[0]!;
  };
  const bottom = { bottom: { style: 'thin' as const } };
  expect(startOf(10)).toBeGreaterThan(0);
  expect(startOf(10)).toBeLessThan(5);
  expect(startOf(-10)).toBeGreaterThan(COLUMN / 2);
  expect(startOf(-10)).toBeLessThan(COLUMN);
  expect(startOf(10, bottom)).toBeGreaterThan(COLUMN);
  expect(startOf(-10, bottom)).toBeLessThan(0);
});

test('upright text is spread along itself by its vertical alignment, and over the width by its horizontal one', () => {
  const input = { rows: { 1: { height: 99 } } };
  const endsOf = (align: CellAlign) => leaves(paint('aa bb\ncc dd', { align: { rotation: 90, ...align } }, input)).flatMap((item) =>
    (item.type === 'text' && item.text.trim() ? [0, item.width].map((along) => transformPoint(item.matrix, item.x + along, item.y)) : []));
  const along = endsOf({ vertical: 'distributed' }).map(([, y]) => y), across = endsOf({ wrap: true, horizontal: 'justify' }).map(([x]) => x);
  expect(Math.max(...along)).toBeCloseTo(98.25, 0);
  expect(Math.min(...along)).toBeCloseTo(0.75, 0);
  expect(Math.max(...across) - Math.min(...across)).toBeGreaterThan(30);
  expect(Math.max(...across)).toBeLessThan(COLUMN);
});

test('line breaks show without wrapping only where the file is one that keeps them', () => {
  const cell = { A1: { value: 'ab\nabcd', format: { align: { horizontal: 'right' as const } } } }, area = { top: 0, left: 0, bottom: 0, right: 0 };
  const texts = (dialect: Pick<Workbook, 'dialect'>) =>
    textsIn(paintCells({ ...workbookOf({ cells: cell, rows: { 1: { height: 40 } } }), ...dialect }, 0, area, environment, { gridLines: false }));
  expect(texts({})).toHaveLength(1);
  const [first, second] = texts({ dialect: 'opendocument' });
  expect(second!.y).toBeGreaterThan(first!.y + 10);
  expect(first!.x - second!.x).toBeCloseTo(2 * LETTER);
});
