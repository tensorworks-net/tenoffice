import { expect, test, vi } from 'vitest';
import { dice } from '../../../../test/dice.ts';
import { gridOf, MAX_ROWS } from '../../grid.ts';
import { internFormat } from '../../format.ts';
import { axisOf } from '../axis.ts';
import { anchorRect } from '../anchors.ts';
import { COLUMN, environment, fillsIn, leaves, type SheetInput, textsIn, wordsIn, workbookOf } from '../testing.ts';
import { geometryOf } from '../geometry.ts';
import { breakAxis } from './breaks.ts';
import { parseHeader } from './header-footer.ts';
import { livePage } from './live.ts';
import { pages } from './pages.ts';
import { layoutOf, PrintedRows } from './plan.ts';
import { type Paper, SCREEN } from '../sizes.ts';
import type { Fonts } from '../../../core/fonts/fonts.ts';
import type { Field, Scene, Tag } from '../../../core/paint/scene.ts';
import { richText } from '../../../core/text/text.ts';
import type { CellFormat, Workbook } from '../../model.ts';

const MARGINS = { left: 10, right: 10, top: 10, bottom: 10, header: 0, footer: 0 };
const PAPER = { width: 220, height: 120, margins: MARGINS };
const print = (sheet: SheetInput, rest: Partial<Omit<Workbook, 'sheets'>> = {}, paper: Paper | undefined = SCREEN) =>
  [...pages(workbookOf({ ...sheet, page: { ...PAPER, ...sheet.page } }, rest), { ...environment, ...(paper && { paper }), now: new Date(2026, 0, 2) })];
const rowsOf = (count: number) => Object.fromEntries(Array.from({ length: count }, (_, i) => [`A${i + 1}`, i + 1]));

test('a substitute for Symbol keeps the narrow spaces in the Excel printout', () => {
  const font = { font: { latin: 'Symbol' }, size: 10 }, fonts = { ...environment.fonts, resolve: () => 'OpenSymbol' };
  const cells = { A1: { value: 'z       b-        g          h', format: { font } } };
  for (const scale of [1, 0.99]) {
    const book = workbookOf({ cells, columns: { A: { width: 40 } }, page: { scale } });
    const [page] = pages(book, { ...environment, fonts, paper: { ...SCREEN, printer: 1 } });
    const words = textsIn(page!.scene).filter(({ text }) => text.trim());
    expect(words.map(({ text }) => text)).toEqual(['ζ', 'β−', 'γ', 'η']);
    // Measured in Excel 2021 PDFs at both print scales.
    const positions = [74.52, 97.119, 128.453, 157.646];
    for (const [i, { x }] of words.entries()) expect(Math.abs(x - words[0]!.x - (positions[i]! - positions[0]!))).toBeLessThan(0.25);
  }
});

test('lines are filled into pages', () => {
  const axis = axisOf(100, 10, [[3, 1, 50], [5, 2, 0]]);
  expect([...breakAxis(axis, 0, 9, 50)].map(({ from, to }) => [from, to])).toEqual([[0, 2], [3, 3], [4, 9]]);
  expect([...breakAxis(axis, 0, 9, 1000, [2, 4])].map(({ from, to }) => [from, to])).toEqual([[0, 1], [2, 3], [4, 9]]);
});

test('repeated lines take their room on the pages after them', () => {
  expect([...breakAxis(axisOf(100, 10, []), 0, 9, 50, [], [0, 0])]).toEqual([{ from: 0, to: 4 }, { from: 5, to: 8, titles: [0, 0] }, { from: 9, to: 9, titles: [0, 0] }]);
});

test('pages without anything are passed over, and the others begin where they did', () => {
  for (let seed = 1; seed <= 400; seed++) {
    const roll = dice(seed), count = 50 + roll(3000), usual = 5 + roll(40) / 3, room = usual * (1 + roll(12)) + roll(3) * 2.5;
    const stretches = roll(3) ? [] : [[roll(count), 1 + roll(9), roll(2) ? 0 : 1 + roll(60)] as const];
    const breaks = roll(4) ? [] : [1 + roll(count), 1 + roll(count)], titles = roll(4) ? undefined : [0, roll(2)] as const;
    const filled = new Uint8Array(count), taller = new Map<number, number>();
    for (let i = roll(6); i >= 0; i--) filled[roll(count)] = 1;
    if (!roll(3)) for (let i = roll(4); i >= 0; i--) taller.set(roll(count), usual + 1 + roll(50));
    const pagesBy = (passing: boolean) => {
      // The height of a row is known only once somebody has asked for its place.
      const axis = axisOf(count, usual, stretches);
      let measured = 0;
      const reach = (place: number): void => {
        for (; measured < count && axis.start(measured) <= place; measured++) if (taller.has(measured) && axis.size(measured)) axis.resize(measured, taller.get(measured)!);
      };
      return [...breakAxis(axis, 0, count - 1, room, breaks, titles, reach, 0, passing ? (from) => filled.indexOf(1, from) : undefined)];
    };
    expect(pagesBy(true), `seed ${seed}`).toEqual(pagesBy(false).filter(({ from, to }) => filled.subarray(from, to + 1).includes(1)));
  }
});

test('the way to the last row of a sheet is not gone page by page', () => {
  const reach = vi.fn(), last = MAX_ROWS - 1, axis = axisOf(MAX_ROWS, 15);
  const found = [...breakAxis(axis, 0, last, 100, [], undefined, reach, 0, (from) => (from ? last : 0))];
  expect(found.map(({ from }) => from)).toEqual([0, last - last % 6]);
  expect(reach.mock.calls.length).toBeLessThan(10);
});

test('Excel scales cell text about an origin eight printer dots below the top margin', () => {
  // In Excel 2021 the top-aligned baseline in Calibri 11 is at dot 96 at 100% and dot 17 at 10%.
  const line = (scale: number, printer: boolean) => {
    const cells = { A1: { value: 'Ink', format: { align: { vertical: 'top' as const } } }, B1: 'Ink' };
    const rows = { 1: { height: 24, custom: true } };
    const [page] = print({ cells, rows, page: { scale } }, {}, printer ? { ...SCREEN, printer: 1 } : SCREEN);
    return textsIn(page!.scene).map(({ y }) => y - MARGINS.top);
  };
  for (const printer of [true, false]) {
    const full = line(1, printer), origin = printer ? 8 * (72 / 600) : 0;
    expect(full).toHaveLength(2);
    for (const scale of [0.1, 0.25, 0.5, 1.25]) {
      const scaled = line(scale, printer);
      for (const [i, height] of full.entries()) expect(scaled[i]).toBeCloseTo(origin + (height - origin) * scale, 1);
    }
  }
});

test('Excel reserves eight dots below a heavy bottom border on repeated titles only', () => {
  const names = [{ name: '_xlnm.Print_Titles', formula: 'Sheet1!$1:$2', sheet: 'sheet1' }];
  const dot = 72 / 600, height = 24, paper = { ...SCREEN, printer: 1 };
  const at = (scale: number, thickBottom: boolean, extra: number) => {
    const rows = Object.fromEntries(Array.from({ length: 45 }, (_, i) => [i + 1, { height, custom: true, thickBottom: i === 1 && thickBottom }]));
    const page = { height: 20 + 20 * height * scale + (10 + extra) * dot, scale };
    return print({ cells: rowsOf(45), rows, page }, { names }, paper).map(({ scene }) => textsIn(scene));
  };
  for (const scale of [1, 0.6, 0.35]) {
    const [first, again] = at(scale, true, 3);
    expect(first!.at(-1)?.text).toBe('20');
    expect(again!.at(-1)?.text).toBe('37');
    expect(again![2]!.y - first![2]!.y).toBeCloseTo(8 * dot);
    expect(at(scale, true, 9)[1]!.at(-1)?.text).toBe('38');
    const thin = at(scale, false, 3);
    expect(thin[1]!.at(-1)?.text).toBe('38');
    expect(thin[1]![2]!.y).toBeCloseTo(thin[0]![2]!.y);
  }
});

test('a line larger than a page has one of its own', () => {
  expect([...breakAxis(axisOf(3, 100, []), 0, 2, 50)]).toHaveLength(3);
});

test('rows go on to the next page', () => {
  const [first, second] = print({ cells: rowsOf(10) }).map(({ scene }) => wordsIn(scene)); // 100 points high, rows of 12.75
  expect(first).toEqual(['1', '2', '3', '4', '5', '6', '7']);
  expect(second).toEqual(['8', '9', '10']);
});

test('what is printed is stretched with the paper: cells, lines of text, drawings', () => {
  const shape = { type: 'shape', id: '1', name: 'one', geometry: { preset: 'rect' }, fill: { type: 'solid', color: { rgb: 'FF0000' } }, line: { fill: { type: 'none' } } } as const;
  const sheet: SheetInput = { cells: { A1: 'a', A2: { value: 'b\nc', format: { align: { wrap: true } } } }, rows: { 1: { height: 20 }, 2: { height: 30 } }, drawings: [{ anchor: { x: 4, y: 10, width: 10, height: 20 }, drawing: shape }] };
  const [one, two] = [SCREEN, { rows: 0.5, columns: 2 }].map((paper) => print(sheet, {}, paper)[0]!.scene);
  const heights = (scene: typeof one) => textsIn(scene!).map(({ y }) => y - MARGINS.top);
  expect(heights(two)).toEqual(heights(one).map((y) => expect.closeTo(y / 2, 1)));
  expect(fillsIn(two!)[0]!.box).toMatchObject({ width: expect.closeTo(20 * (5.52 / 7 / 0.75)), height: 10 });
});

test('Excel begins a little beside the margins, and what is beside text does not grow with the sheet', () => {
  const at = (scale: number) => {
    const xs: number[] = [], [page] = print({ cells: { A1: 'a' }, page: { scale } }, {}, { ...SCREEN, printer: 1 });
    const walk = (scene: Scene, [a, , , , x]: readonly number[]): void => { for (const item of scene) {
      if (item.type === 'group') { const [b = 1, , , , more = 0] = item.transform ?? []; walk(item.items, [a! * b, 0, 0, 0, x! + a! * more]); } else if (item.type === 'text') xs.push(x! + a! * item.x);
    } };
    walk(page!.scene, [1, 0, 0, 0, 0]);
    return xs[0]!;
  };
  const beside = (scale: number): number => (at(scale) - MARGINS.left) / (72 / 600);
  expect(beside(1)).toBeCloseTo(Math.round(beside(1))); // 5.5 dots to the line, 3.5 to the room, and whole ones
  expect(beside(1) - beside(0.5)).toBeGreaterThan(3);
  expect(beside(1) - beside(0.5)).toBeLessThan(beside(1) / 2);
});

test('Excel fits a sheet to its page in whole dots, and keeps ten of them for the lines at the edges', () => {
  const dot = 72 / 600, page = (width: number) => ({ width: width + 20, height: 1000, fitWidth: 1, fitHeight: 1, margins: MARGINS });
  const at = (width: number, paper: Paper): number => layoutOf(workbookOf({ cells: { A1: 1, D1: 1 }, page: page(width) }), 0, { ...environment, paper }).scale;
  const book = workbookOf({ cells: { A1: 1 } }), whole = 4 * Math.round(geometryOf(book, book.sheets[0]!, environment.fonts).columns.end(0) / dot) * dot;
  expect(at(whole + 10 * dot, { ...SCREEN, printer: 1 })).toBe(1);
  expect(at(whole + 8 * dot, { ...SCREEN, printer: 1 })).toBe(0.99);
  expect(at(whole / 2 + 12 * dot, { ...SCREEN, printer: 1 })).toBe(0.5); // each column is half a dot longer than half of it
});

test('fitting needs a dot below the last row even when fixed zoom fits exactly', () => {
  // Excel 2021, 490 rows of 12.75 points on Letter, printed as 490 times 11 dots at 11%.
  const cells = { A1: 1, A490: 2 }, paper = { ...SCREEN, rows: 0.96, printer: 1 };
  const at = (bottom: number, settings: object) => {
    const page = { width: 612, height: 792, margins: { ...MARGINS, top: 72, bottom }, ...settings };
    return layoutOf(workbookOf({ cells, page }), 0, { ...environment, paper });
  };
  expect(at(72, { fitHeight: 1 }).scale).toBe(0.1);
  expect(at(71.88, { fitHeight: 1 }).scale).toBe(0.11);
  expect([...at(72, { scale: 0.11 }).cells]).toHaveLength(1);
  expect([...at(72.12, { scale: 0.11 }).cells]).toHaveLength(2);
});

test('Excel breaks A4 pages before scaling rows to Letter on the printer', () => {
  // Excel 2021, 20.1 pt rows in PMingLiU 12. At 99% the 40th row would fit on Letter at
  // the reduced scale, but it was already moved to the next A4 page.
  const paper = { ...SCREEN, rows: 0.88, printer: 1 }, dot = 72 / 600;
  const defaults = { rowHeight: 20.1, custom: true };
  const margins = { ...MARGINS, top: 72, bottom: 792 - 72 - 0.91 * (841.9 - 144) };
  for (const [zoom, scale, count, dots] of [
    [0.98, 0.89, 40, 131], [0.99, 0.90, 39, 132], [1, 0.91, 39, 134], [1.01, 0.91, 39, 134], [1.02, 0.92, 38, 135],
  ] as const) {
    const page = { paper: 1, margins, scale };
    const book = workbookOf({ cells: rowsOf(82), page, defaults });
    const paginateFor = new Map([[book.sheets[0]!.id, { width: 4946 * dot - 108, height: 7008 * dot - 144, scale: zoom }]]);
    const print = layoutOf(book, 0, { ...environment, paper, paginateFor });
    const [first, second] = print.cells;
    expect(first!.rows.to + 1).toBe(count);
    expect(second!.rows.from).toBe(count);
    expect(print.geometry.rows.size(0) * print.scale).toBeCloseTo(dots * dot);
    expect(print.size.height).toBe(792);
  }
});

test('automatic rows measured for pagination also grow on the substituted paper', () => {
  const book = workbookOf({ cells: { A1: { value: 'a\nb', format: { align: { wrap: true } } } }, page: { scale: 0.9 } });
  const paginateFor = new Map([[book.sheets[0]!.id, { width: 500, height: 650, scale: 1 }]]);
  const print = layoutOf(book, 0, { ...environment, paper: { ...SCREEN, printer: 1 }, paginateFor });
  expect([...print.cells]).toHaveLength(1);
  expect(print.geometry.rows.size(0)).toBeCloseTo(25.5, 0);
});

test('Excel keeps room for repeated rows on the page they are from too, to fit a sheet', () => {
  const names = [{ name: '_xlnm.Print_Titles', formula: 'One!$1:$2', sheet: '1' }], page = { ...PAPER, height: 1020, fitWidth: 1, fitHeight: 1 };
  const at = (rest: object, paper: Paper) => { const book = workbookOf({ cells: rowsOf(80), page }, rest); return layoutOf({ ...book, names: book.names.map((name) => ({ ...name, sheet: book.sheets[0]!.id })) }, 0, { ...environment, paper }).scale; };
  const excels = { ...SCREEN, printer: 1 }, plain = at({}, excels);
  expect(at({ names }, excels) / plain).toBeCloseTo(80 / 82, 1);
  expect(at({ names }, excels)).toBeLessThan(plain);
  expect(at({ names }, SCREEN)).toBe(at({}, SCREEN));
});

test('Excel prints a thick line around the grid and between headings, as thick in every size, and a box where they meet', () => {
  const widths = (page: object): number[] => {
    const found: number[] = [], walk = (scene: Scene, scale: number): void => {
      for (const item of scene) if (item.type === 'group') walk(item.items, scale * (item.transform?.[0] ?? 1)); else if (item.type === 'path' && item.stroke) found.push(Math.round((item.stroke.width * scale) / (72 / 600)));
    };
    walk(print({ cells: { A1: 'a', B2: 'b' }, page }, {}, { ...SCREEN, printer: 1 })[0]!.scene, 1);
    return found;
  };
  expect([widths({ gridLines: true, scale: 0.5 }).at(-1), widths({ gridLines: true }).at(-1)]).toEqual([8, 8]);
  expect(widths({ headings: true })).toEqual([8]);
  expect(widths({})).toEqual([]);
});

test('Excel prints empty pages between others, and none after the last with something on it', () => { // as asked with eight workbooks
  const cells = { A1: 'A1', C12: 'C12', A22: 'A22', E1: 'E1' }, columns = Object.fromEntries('ABCDE'.split('').map((name) => [name, { width: 14 }]));
  const on = (page: object, more: SheetInput['cells'] = {}): string[] => print({ cells: { ...cells, ...more }, columns, page: { ...PAPER, ...page } }).map(({ scene }) => wordsIn(scene).join('+'));
  expect(on({})).toEqual(['A1', '', '', 'A22', '', 'C12', '', '', 'E1']);
  expect(on({ order: 'overThenDown' })).toEqual(['A1', '', 'E1', '', 'C12', '', '', '', '', 'A22']);
  expect(on({}, { E22: ' ' })).toHaveLength(12);
});

test('a row fill or line prints through the cells of its block of 16 rows, except where overridden', () => {
  const plain = { format: { font: { italic: true } } };
  const through = (row: number, cells: SheetInput['cells'], format: CellFormat, hidden = false) =>
    print({ cells: { A1: 1, A40: 2, ...cells }, rows: { [row]: { format: internFormat(format), hidden } } }).length;
  const yellow = { fill: { type: 'pattern', pattern: 'solid', color: { rgb: 'FFFF00' } } } as const;
  for (const format of [yellow, { borders: { bottom: { style: 'thin' } } } as const]) {
    expect(through(20, { E32: plain }, format)).toBe(9); // six down to A40 and three down to E20
    expect(through(20, { E33: plain }, format)).toBe(6);
    expect(through(20, { E32: plain, D20: plain, E20: plain }, format)).toBe(6);
    expect(through(20, { E32: plain }, format, true)).toBe(6);
    expect(through(32, { E17: plain }, format)).toBe(11);
  }
  expect(through(20, { E32: plain }, { font: { bold: true } })).toBe(6);
});

test('a column fill extends through stored rows in the same block unless the cells override it', () => {
  const plain = { format: { font: { italic: true } } };
  const format = internFormat({ fill: { type: 'pattern', pattern: 'solid', color: { rgb: 'FFFFFF' } } });
  const paper = { ...SCREEN, rows: 0.968, printer: 1 };
  const page = { width: 792, height: 612, margins: { ...MARGINS, top: 54, bottom: 54 }, fitWidth: 1, fitHeight: 1 };
  const data = Object.fromEntries(Array.from({ length: 6 }, (_, i) => [i + 1, { height: 150, custom: true }]));
  const tail = { height: 15.75, custom: true };
  const at = (extra: SheetInput['cells'], rows: SheetInput['rows'] = {}, hidden = false) => {
    const book = workbookOf({ cells: { A1: 1, E6: 1, ...extra }, rows: { ...data, ...rows }, columns: { D: { format, hidden } }, page });
    const plan = layoutOf(book, 0, { ...environment, paper });
    return { scale: plan.scale, last: [...plan.cells][0]!.rows.to + 1 };
  };
  // In Excel 2021 the same six rows printed at 57%, 56% and 55%.
  const rows = { 7: tail, 8: tail };
  expect(at({ E8: plain }, rows)).toEqual({ scale: 0.55, last: 8 });
  expect(at({ D8: plain }, rows)).toEqual({ scale: 0.56, last: 7 });
  expect(at({ D7: plain, D8: plain }, rows)).toEqual({ scale: 0.57, last: 6 });
  expect(at({ E8: plain }, rows, true).last).toBe(6);
  expect(at({ E16: plain }).last).toBe(16);
  expect(at({ E17: plain }).last).toBe(6);
  expect(at({ A25: plain, E25: plain }).last).toBe(25);
});

test('parts of a footer end together on paper, and a single line keeps a little more room than several', () => { // as asked of Excel 2021 with 20 workbooks
  const dot = 72 / 600, headerFooter = { oddHeader: '&Lone\ntwo&Rend', oddFooter: '&Lfirst\nlast&Rend' }, at: Record<string, [number, number][]> = {};
  const [page] = print({ cells: { A1: 'a' }, page: { headerFooter } }, {}, { ...SCREEN, printer: 1 });
  const walk = (scene: Scene, x: number, y: number): void => {
    for (const item of scene) {
      if (item.type === 'text') (at[item.text] ??= []).push([x + item.x, y + item.y]);
      else if (item.type === 'group') walk(item.items, x + (item.transform?.[4] ?? 0), y + (item.transform?.[5] ?? 0));
    }
  };
  walk(page!.scene, 0, 0);
  const [[left, top], [, second], [, below], [, above]] = [at['one']![0]!, at['two']![0]!, at['last']![0]!, at['end']![0]!];
  expect(left).toBeCloseTo(MARGINS.left + dot);
  expect(above - top).toBeCloseTo(8 * dot);
  expect(below - at['end']![1]![1]).toBeCloseTo(8 * dot);
  expect(second - top).toBeGreaterThanOrEqual(12);
});

test('a column wider than a page is as wide as that, and only text with nothing beside it goes on', () => { // as asked with 19 workbooks
  const long = Array.from({ length: 40 }, (_, i) => `w${i}`).join(' '), columns = { A: { width: 100 } };
  const on = (cells: SheetInput['cells'], page: object = {}) => print({ cells, columns, page }, {}, { ...SCREEN, printer: 1 }).map(({ scene }) => wordsIn(scene));
  expect(on({ A1: long })).toHaveLength(6);
  expect(on({ A1: long, B1: 'b' }).map((words) => words.at(-1))).toEqual([long, 'b']);
  expect(on({ A1: { value: 'right', format: { align: { horizontal: 'right' } } } })).toHaveLength(1);
  expect(on({ A1: 'a', B1: '' })).toHaveLength(2); // an empty text is something
  expect([on({ A1: 'a', A12: 'b' }), on({ A1: 'a', A12: 'b' }, { fitWidth: 1, fitHeight: 0 })].map(({ length }) => length)).toEqual([2, 1]); // for it to have room, all are smaller
});

test('all columns on one page', () => {
  const wide = { cells: { A1: 1, H1: 8 } };
  expect(print(wide)).toHaveLength(3);
  const [page, ...others] = print({ ...wide, page: { fitWidth: 1, fitHeight: 0 } });
  expect(others).toEqual([]);
  expect(wordsIn(page!.scene)).toEqual(['1', '8']);
});

test('fitted to a page, the header of an OpenDocument shrinks too', () => {
  const page = { fitWidth: 1, fitHeight: 1, margins: { ...MARGINS, top: 50, header: 10 }, headerFooter: { oddHeader: 'x' } }, cells = rowsOf(12);
  const firstCell = (dialect: Pick<Workbook, 'dialect'>, setup = page) => textsIn(print({ cells, page: setup }, dialect)[0]!.scene).find(({ text }) => text === '1')!;
  const [excel, open] = [firstCell({}), firstCell({ dialect: 'opendocument' })];
  expect(open.y).toBeLessThan(excel.y - 10);
  const { headerFooter: _, ...bare } = page;
  expect(firstCell({ dialect: 'opendocument' }, bare as typeof page).y).toBe(firstCell({}, bare as typeof page).y);
});

test('a scale of nothing is none', () => {
  const at = (scale: number) => textsIn(print({ cells: { B1: 1 }, page: { scale } })[0]!.scene)[0]!.x - MARGINS.left;
  expect(at(0)).toBe(at(1));
  expect(at(0.5)).toBeCloseTo(at(1) / 2);
});

test('only the print area, with titles from outside of it', () => {
  const names = (name: string, formula: string) => ({ name, formula, sheet: 'sheet1' });
  const [page] = print({ cells: { A1: 'head', A5: 'in', A6: 'out' } }, { names: [names('_xlnm.Print_Area', 'Sheet1!$A$5:$A$5'), names('_xlnm.Print_Titles', 'Sheet1!$1:$1')] });
  expect(textsIn(page!.scene)).toMatchObject([{ text: 'head', y: 19.75 }, { text: 'in', y: 32.5 }]);
});

test('codes in headers', () => {
  expect(parseHeader('&L&"Arial,Bold"&12Budget && more&RPage &P of &N')).toEqual({
    left: [{ text: 'Budget & more', font: { font: { latin: 'Arial' }, bold: true, italic: false, size: 12 } }], center: [],
    right: [{ text: 'Page ', font: {} }, { field: 'page', font: {} }, { text: ' of ', font: {} }, { field: 'pages', font: {} }],
  });
  expect(parseHeader('plain').center).toEqual([{ text: 'plain', font: {} }]);
  expect(parseHeader('&P+2').center).toEqual([{ field: 'page', add: 2, font: {} }]);
  expect(parseHeader('&Kff0000red').center).toEqual([{ text: 'red', font: { color: { rgb: 'FF0000' } } }]);
});

test('pages are numbered through all sheets', () => {
  const sheet: SheetInput = { cells: { A1: 'x' }, page: { width: 220, height: 120, margins: { ...MARGINS, top: 30 }, headerFooter: { oddHeader: '&P/&N &A' } } };
  const all = [...pages(workbookOf([sheet, { ...sheet, state: 'hidden' }, sheet]), environment)];
  expect(all.map(({ scene }) => wordsIn(scene).join(''))).toEqual(['1/2 Sheet1x', '2/2 Sheet3x']);
});

test('nothing of the next page is on this one but what leans into it, and a line at the edge is whole', () => {
  const filled: CellFormat = { fill: { type: 'pattern', pattern: 'solid', color: { rgb: '00FF00' } } }, lined: CellFormat = { borders: { left: { style: 'thick', color: { rgb: 'FF0000' } } } };
  const [page] = print({ cells: { D1: { value: 'leans', format: { align: { rotation: 45 } } }, A2: { value: 'x', format: lined }, D2: { value: 'y', format: filled } }, rows: { 1: { height: 60 } } });
  const [fill, line] = leaves(page!.scene).filter(({ type }) => type === 'path');
  expect(fillsIn(page!.scene)[0]!.box.x).toBeGreaterThan(150);
  expect(fill!.clip!.x + fill!.clip!.width).toBeCloseTo(3 * COLUMN); // the columns that the page has
  expect(line!.clip!.x).toBeLessThan(0);
});

test('Excel prints a border on its own side of a page break', () => {
  // At the C/D and 4/5 breaks Excel 2021 prints red and green on page one, then
  // magenta on page two and blue on page three. No line appears twice.
  const lined = (side: string, rgb: string) => ({ format: { borders: { [side]: { style: 'thick' as const, color: { rgb } } } } });
  const cells = { A1: 'start', C1: lined('right', 'FF0000'), D2: lined('left', '0000FF'), A4: lined('bottom', '00FF00'), B5: lined('top', 'FF00FF'), F6: 'end' };
  const rows = Object.fromEntries(Array.from({ length: 6 }, (_, i) => [i + 1, { height: 24, custom: true }]));
  for (const page of [{}, { columnBreaks: [3], rowBreaks: [4] }]) {
    const printed = print({ cells, rows, page }, {}, { ...SCREEN, printer: 1 });
    const borders = printed.map(({ scene }) => leaves(scene).filter((item) => item.type === 'path' && item.stroke).length);
    expect(borders).toEqual([2, 1, 1, 0]);
  }
});

test('Excel packs cell patterns into eight printer dots at every scale', () => {
  // Foreground dots per 8 × 8 tile, measured in Excel 2021 PDFs at 50% and 100%.
  const patterns = ['gray0625', 'gray125', 'lightGray', 'mediumGray', 'darkGray', 'darkDown', 'lightHorizontal'] as const;
  const cells = Object.fromEntries(patterns.map((pattern, i) => [`A${i + 1}`, {
    format: { fill: { type: 'pattern' as const, pattern, color: { rgb: 'FF0000' }, background: { rgb: '0000FF' } } },
  }]));
  const patternsOn = (scale: number, paper: Paper) => {
    const [page] = print({ cells, page: { scale, height: 300 } }, {}, paper);
    return leaves(page!.scene).flatMap((item) => item.type === 'path' && item.fill?.type === 'pattern' ? [item.fill] : []);
  };
  for (const scale of [0.5, 1]) {
    const fills = patternsOn(scale, { ...SCREEN, printer: 1 });
    expect(fills.map(({ width, height }) => [width * scale, height * scale])).toEqual(patterns.map(() => [0.96, 0.96]));
    expect(fills.map(({ bitmap }) => bitmap!.data.filter((red, i) => i % 4 === 0 && red === 255).length)).toEqual([2, 4, 8, 16, 32, 32, 16]);
    expect([...fills[3]!.bitmap!.data.slice(0, 8)]).toEqual([255, 0, 0, 255, 0, 0, 255, 255]);
  }
  const gray = patternsOn(1, SCREEN)[3]!;
  expect([gray.width, gray.height, gray.bitmap]).toEqual([6, 6, undefined]);
  const dots = gray.tile[1]!;
  expect(dots.type === 'path' && dots.path.filter(([op]) => op === 'M').length).toBe(32);
});

test('a macro sheet is printed as a worksheet is, with its formulas', () => {
  expect(print({ type: 'macro', cells: { A1: { value: 3, formula: '1+2' } }, view: { formulas: true } }).map(({ scene }) => wordsIn(scene).join())).toEqual(['=1+2']);
});

test('a sheet that is not to be printed is left out, unless it is asked for or there is no other', () => {
  const [first] = workbookOf({ cells: { A1: 'one' } }).sheets, book = workbookOf({ cells: { A1: 'two' } });
  const both = { ...book, sheets: [{ ...first!, page: { skip: true } }, ...book.sheets] };
  const wordsOf = (only?: readonly number[]) => [...pages(both, environment, only)].map(({ scene }) => wordsIn(scene).join());
  expect(wordsOf()).toEqual(['two']);
  expect(wordsOf([0])).toEqual(['one']);
  expect([...pages({ ...both, sheets: [both.sheets[0]!] }, environment)].map(({ scene }) => wordsIn(scene).join())).toEqual(['one']);
});

test('if no page has more than fills, the first is printed with them, at the scale of the sheet', () => {
  const red: { format: CellFormat } = { format: { fill: { type: 'pattern', pattern: 'solid', color: { rgb: 'FF0000' } } } }, book = { dialect: 'opendocument' } as const;
  const filled = print({ cells: { A1: red, A30: red } }, book);
  expect(filled.map(({ scene }) => fillsIn(scene).length)).toEqual([1]);
  const [footer] = print({ cells: {}, page: { scale: 0.5, headerFooter: { oddFooter: '&Clow' } } }, book);
  expect(leaves(footer!.scene).find(({ type }) => type === 'text')?.matrix[0]).toBe(0.5);
});

test('there is a page even if there is nothing to print', () => {
  expect(print({})).toHaveLength(1);
});

test('there is a page even without a sheet', () => {
  const all = [...pages({ ...workbookOf({}), sheets: [] }, environment)];
  expect(all).toHaveLength(1);
});

test('printing a sheet with one visible row sizes just that row', () => {
  const grid = gridOf({ rows: [[0, MAX_ROWS - 1, { hidden: true }]], cells: [[MAX_ROWS - 1, 0, { value: 'shown' }]] });
  const book = workbookOf(), sheet = { ...book.sheets[0]!, grid };
  const plan = new PrintedRows({ ...book, sheets: [sheet] }, 0, { ...environment, paper: { ...SCREEN, printer: 1 } });
  const sized = vi.spyOn(plan.geometry.rows, 'resize');
  plan.measure(0, MAX_ROWS - 1);
  expect(sized).toHaveBeenCalledOnce();
  expect(sized.mock.calls[0]![0]).toBe(MAX_ROWS - 1);
});

test('on paper only the points held by cells move with the rows and columns', () => {
  const book = workbookOf({ cells: { A1: 1 } }), paper = { rows: 0.96, columns: 1.1, printer: 1 };
  const { geometry } = layoutOf(book, 0, { ...environment, paper });
  const fixed = { x: 72, y: 180, width: 216, height: 80 }, from = { cell: 'B2', dx: 24, dy: 10 };
  expect(anchorRect(fixed, geometry)).toEqual(fixed);
  const one = anchorRect({ from, width: 216, height: 80 }, geometry);
  expect(one.x).toBeCloseTo(geometry.columns.start(1) + 24 * geometry.paper!.columns);
  expect(one.y).toBeCloseTo(geometry.rows.start(1) + 10 * paper.rows);
  expect([one.width, one.height]).toEqual([216, 80]);
  const two = anchorRect({ from, to: { cell: 'F8', dx: 2, dy: 1 } }, geometry);
  expect(two.x + two.width).toBeCloseTo(geometry.columns.start(5) + 2 * geometry.paper!.columns);
  expect(two.y + two.height).toBeCloseTo(geometry.rows.start(7) + paper.rows);
});

test('drawings are printed wherever they are, also where there are no cells', () => {
  const drawing = { id: '1', type: 'shape', geometry: { preset: 'rect' }, fill: { type: 'solid', color: { rgb: 'FF0000' } } } as const;
  const at = (x: number, y: number) => ({ drawings: [{ anchor: { x, y, width: 50, height: 50 }, drawing }] });
  expect(print(at(20, 20))).toHaveLength(1);
  expect(print({ ...at(20, 120), cells: { A1: 1 } }).map(({ scene }) => scene.length > 0)).toEqual([true, true]);
  expect(print({ ...at(20, 20), view: { rtl: true } })[0]!.scene).not.toEqual([]);
});

test('Excel clips a drawing across pages at the outside of the grid lines', () => {
  // A rectangle from A1 across four pages of Letter, with breaks at D and row 7.
  // Positions and clip sizes from the paths of three PDFs produced by Excel 2021.
  const drawing = { id: '1', type: 'shape', geometry: { preset: 'rect' }, fill: { type: 'solid', color: { rgb: 'FF0000' } } } as const;
  const anchor = { from: { cell: 'A1', dx: 0, dy: 0 }, to: { cell: 'G13', dx: 0, dy: 0 } };
  const defaults = { rowHeight: 24, columnWidth: 117 / 7, custom: true };
  const margins = { ...MARGINS, left: 72, top: 72, right: 72, bottom: 72 };
  const paper = { rows: 103 * (72 / 600) / 12.75, columns: 1, printer: 1 };
  for (const [scale, width, height] of [[1, 277.8, 140.64], [0.9, 250.08, 126.96], [0.5, 139.56, 70.8]] as const) {
    const page = { width: 612, height: 792, margins, scale, columnBreaks: [3], rowBreaks: [6] };
    const all = print({ defaults, page, drawings: [{ anchor, drawing }] }, {}, paper);
    expect(all).toHaveLength(4);
    const shape = leaves(all[0]!.scene).find((item) => item.type === 'path' && item.fill)!;
    expect(shape.matrix[4]).toBeCloseTo(72.24);
    expect(shape.matrix[5]).toBeCloseTo(72.12);
    expect(shape.clip!.x).toBe(0);
    expect(shape.clip!.y).toBe(0);
    expect(shape.clip!.width * scale).toBeCloseTo(width);
    expect(shape.clip!.height * scale).toBeCloseTo(height);
  }
});

test('a vertical line reaches the next printed page only when its outline does', () => {
  // Excel 2021, 0.75 screen points short of D1. The 1.5 pt line ends just short of
  // the break when printed, while 4.5 pt is thick enough to cross it.
  const anchor = { from: { cell: 'C1', dx: 87, dy: 4 }, to: { cell: 'C2', dx: 87, dy: 4 } };
  const defaults = { columnWidth: 117 / 7 }, page = { width: 612, height: 792, columnBreaks: [3] };
  const at = (width: number) => {
    const line = { fill: { type: 'solid', color: { rgb: 'FF0000' } }, width } as const;
    const drawing = { id: '1', type: 'shape', geometry: { preset: 'line' }, line } as const;
    const printed = print({ cells: { A1: 'A', D1: 'D' }, defaults, page, drawings: [{ anchor, drawing }] }, {}, { ...SCREEN, printer: 1 });
    return printed.map(({ scene }) => leaves(scene).some((item) => item.type === 'path' && item.stroke));
  };
  expect(at(1.5)).toEqual([true, false]);
  expect(at(4.5)).toEqual([true, true]);
});

test('the first page is there before the rows of the others are measured, and without the number of pages if that may come later', () => {
  const rows = 3000, wrap = internFormat({ align: { wrap: true } }), cells = Object.fromEntries(Array.from({ length: rows }, (_, i) => [`A${i + 1}`, { value: `row ${i}`, format: wrap }]));
  const book = workbookOf({ cells, page: { ...PAPER, margins: { ...MARGINS, bottom: 30 }, headerFooter: { oddFooter: '&P of &N' } } }), measured = new Set<string>();
  const fonts: Fonts = { ...environment.fonts, width: (text, ...rest) => { measured.add(text); return environment.fonts.width(text, ...rest); } };
  const first = (more: object) => { measured.clear(); return wordsIn(pages(book, { ...environment, fonts, paper: SCREEN, ...more }).next().value!.scene).join(' '); };
  expect(first({ pageCount: '?' })).toMatch(/^1  of  \?/);
  expect(measured.size).toBeLessThan(100);
  expect(first({})).toMatch(/^1  of  500 /);
});

test('rows above what is printed count for where a drawing lies that is not held by cells', () => {
  const drawing = { id: '1', type: 'shape', geometry: { preset: 'rect' }, fill: { type: 'solid', color: { rgb: '123456' } }, line: { fill: { type: 'none' } } } as const;
  const book = workbookOf({
    cells: { A1: { value: 'one\ntwo\nthree\nfour', format: { align: { wrap: true } } }, A2: 'printed' }, page: PAPER, drawings: [{ anchor: { x: 0, y: 100, width: 10, height: 10 }, drawing }],
  }, { names: [{ name: '_xlnm.Print_Area', formula: 'Sheet1!$A$2:$A$9', sheet: 'sheet1' }] });
  const [page] = pages(book, { ...environment, paper: SCREEN }), { rows } = geometryOf(book, book.sheets[0]!, environment.fonts);
  const at = leaves(page!.scene).flatMap((item) => (item.type === 'path' && item.fill ? [item.matrix[5]] : []));
  expect(rows.size(0)).toBeGreaterThan(40);
  expect(at).toEqual([expect.closeTo(MARGINS.top + 100 - rows.size(0))]);
});

test('a drawing that goes on over many pages has its height on the first of them', () => {
  const drawing = { id: '1', type: 'shape', geometry: { preset: 'rect' }, fill: { type: 'solid', color: { rgb: '123456' } }, line: { fill: { type: 'none' } } } as const;
  const cells = Object.fromEntries(Array.from({ length: 200 }, (_, i) => [`A${i + 1}`, { value: 'one\ntwo', format: { align: { wrap: true } } }]));
  const heights = print({ cells, drawings: [{ anchor: { from: { cell: 'A1', dx: 0, dy: 0 }, to: { cell: 'B200', dx: 0, dy: 0 } }, drawing }] }).flatMap(({ scene }) => fillsIn(scene).map(({ box }) => box.height));
  expect(heights.length).toBeGreaterThan(20);
  expect(new Set(heights).size).toBe(1);
});

test('Excel prints up to the cell that a drawing touches with its end, its outline or its shadow', () => {
  const look = { id: '1', type: 'shape', geometry: { preset: 'rect' }, fill: { type: 'solid', color: { rgb: '123456' } }, line: { fill: { type: 'none' } } } as const;
  const thick = { line: { fill: { type: 'solid', color: { rgb: '000000' } }, width: 9 } } as const, shadow = { effects: { outerShadow: { color: { rgb: '000000' }, distance: 30, direction: 90, blur: 0 } } } as const;
  const last = (to: { readonly cell: string; readonly dx: number; readonly dy: number }, more: object = {}, paper: Paper = { ...SCREEN, printer: 1 }) => {
    const words = print({ cells: { A1: 'a' }, page: { headings: true, width: 600, height: 400 }, drawings: [{ anchor: { from: { cell: 'B2', dx: 0, dy: 0 }, to }, drawing: { ...look, ...more } }] }, {}, paper).flatMap(({ scene }) => wordsIn(scene));
    return [words.filter((word) => /^[A-Z]$/.test(word)).at(-1), words.filter((word) => /^\d+$/.test(word)).at(-1)].join('');
  };
  const inside = { cell: 'C4', dx: 10, dy: 10 }, atEnd = { cell: 'D5', dx: 0, dy: 0 };
  expect([last(inside), last(atEnd), last(inside, thick), last(inside, shadow)]).toEqual(['C4', 'D5', 'C5', 'C7']);
  const sideways = { cell: 'F4', dx: 10, dy: 0 };
  for (const rotation of [90, 270]) {
    expect(last(sideways, { frame: { x: 0, y: 0, width: 24, height: 200, rotation } })).toBe('F4');
  }
  expect([last(atEnd, {}, SCREEN), last(inside, thick, SCREEN)]).toEqual(['C4', 'C4']);
});

test('a drawing that is not printed asks for no page, nor makes the sheet smaller', () => {
  const drawing = { id: '1', type: 'shape', geometry: { preset: 'rect' } } as const, far = (printed: boolean): SheetInput =>
    ({ cells: { A1: 1 }, drawings: [{ anchor: { x: 500, y: 300, width: 50, height: 50 }, drawing, printed }], page: { fitWidth: 1, fitHeight: 0 } });
  const [scaled, whole] = [true, false].map((printed) => print(far(printed)));
  expect([scaled!.length, whole!.length]).toEqual([2, 1]);
  expect(scaled![0]!.scene).not.toEqual(whole![0]!.scene);
});

test('dialog sheets are printed like others', () => {
  expect(print({ type: 'dialog', cells: { A1: 'first' } }).map(({ scene }) => wordsIn(scene))).toEqual([['first']]);
});

test('a sheet from right to left begins at the right margin', () => {
  const [page] = print({ cells: { A1: 'a', B1: 'b' }, view: { rtl: true } });
  const columnFromRight = Object.fromEntries(textsIn(page!.scene).map(({ text, x }) => [text, Math.floor((210 - x) / COLUMN)]));
  expect(columnFromRight).toEqual({ a: 0, b: 1 });
});

test('lines that a column has by its format make no pages where it has cells without them', () => {
  const format = internFormat({ borders: { left: { style: 'thin' } } }), columns = { B: { format } }, cells = Object.fromEntries(Array.from({ length: 20 }, (_, i) => [`B${i + 1}`, { value: i < 5 ? i : '', format: internFormat({}) }]));
  const count = (left: SheetInput['cells']) => print({ columns, cells: { ...left, A20: { formula: '""', value: '' } } }, { dialect: 'opendocument' }).length;
  expect(count(cells)).toBe(1);
  expect(count(Object.fromEntries(Object.entries(cells).filter(([name]) => name !== 'B12')))).toBe(2);
});

test('empty pages are printed before others with something on them, unless there are thousands, and not in an OpenDocument', () => {
  const cells = { A1: 'first', D10: 'last' }, wordsOf = (...given: Parameters<typeof print>) => print(...given).map(({ scene }) => wordsIn(scene).join());
  expect(wordsOf({ cells })).toEqual(['first', '', '', 'last']);
  expect(wordsOf({ cells }, { dialect: 'opendocument' })).toEqual(['first', 'last']);
  expect(wordsOf({ cells: { A1: 'first', XFD1048576: 'last' } })).toEqual(['first', 'last']);
});

test('of an empty print area an OpenDocument prints nothing', () => {
  const area = (dialect?: 'opendocument') => print({ cells: { A1: 'first' } }, { names: [{ name: '_xlnm.Print_Area', formula: 'Sheet1!$A$1:$A$30', sheet: 'sheet1' }], ...(dialect && { dialect }) });
  expect(area()).toHaveLength(5);
  expect(area('opendocument')).toHaveLength(1);
});

test('text that goes on beyond the last cell is printed, on the next page too', () => {
  const long = { A1: 'word '.repeat(20).trim() };
  expect(print({ cells: long })).toHaveLength(4);      // 544 points, and three columns to a page
  expect(print({ cells: { ...long, B1: 1 } })).toHaveLength(1);
  expect(print({ cells: long, page: { fitWidth: 1, fitHeight: 0 } })).toHaveLength(1);
  expect(print({ cells: { A1: richText(long.A1) } })).toHaveLength(4);
});

test('empty cells with lines around them make a page in an OpenDocument, those with no more than a fill do not', () => {
  const yellow = { fill: { type: 'pattern', pattern: 'solid', color: { rgb: 'FFFF00' } } } as const, boxed = { borders: { top: { style: 'thin' } } } as const;
  const cells = { A1: 1, A30: 30 }, count = (given: Parameters<typeof print>[0]) => print({ cells, ...given }, { dialect: 'opendocument' }).length;
  expect(count({})).toBe(2);
  expect(count({ rows: { 12: { format: internFormat(yellow) } } })).toBe(2);
  expect(count({ rows: { 12: { format: internFormat(boxed) } } })).toBe(3);
  expect(count({ conditions: [{ ranges: 'A12', priority: 1, format: yellow, rule: { type: 'blanks' } }] })).toBe(2);
  // The line below row 7 is at the edge of the next page too, over which a title could go.
  expect(count({ cells: { ...cells, A7: { format: { borders: { bottom: { style: 'thin' } } } }, B8: { value: 'x', format: { align: { horizontal: 'centerContinuous' } } }, C8: { format: { align: { horizontal: 'centerContinuous' } } } } })).toBe(3);
});

test('a column with lines makes no pages in an OpenDocument, but as many as it is long in Excel', () => {
  const format = { borders: { left: { style: 'thin' as const } } };
  const filled = (count: number) => ({ cells: { A1: 'x', ...Object.fromEntries(Array.from({ length: count }, (_, i) => [`B${i + 1}`, { format }])) } });
  const [few, many] = [print(filled(50)).length, print(filled(400)).length];
  expect(many).toBeGreaterThan(few);
  expect(print(filled(50), { dialect: 'opendocument' })).toHaveLength(few);
  expect(print(filled(400), { dialect: 'opendocument' })).toHaveLength(1);
});

test('Excel prints through the far end of even an empty merge outside the cells', () => {
  for (const gridLines of [false, true]) {
    const page = { gridLines }, cells = { A1: 'one' };
    expect(print({ cells, page, merges: ['E2:F3'] })).toHaveLength(2);
    expect(print({ cells, page, merges: ['B2:E9'] })).toHaveLength(4);
    expect(print({ page, merges: ['B2:E3'] })).toHaveLength(2);
    expect(print({ cells, page, merges: ['B2:E9'] }, { dialect: 'opendocument' })).toHaveLength(1);
  }
});

test('merged whole columns do not make a million rows of pages', () => {
  const merged = (vertical?: 'top') => print({ cells: { A1: { value: 'word', ...(vertical && { format: { align: { vertical } } }) } }, merges: ['A:B'] });
  expect(merged('top').map(({ scene }) => wordsIn(scene))).toEqual([['word']]);
  expect(merged().map(({ scene }) => wordsIn(scene))).toEqual([['word']]); // at the bottom, as text is unless one says otherwise
});

test('a print area of whole columns ends where the cells do', () => {
  const pagesOf = (formula: string) =>
    print({ cells: rowsOf(30) }, { names: [{ name: '_xlnm.Print_Area', formula, sheet: 'sheet1' }] }).map(({ scene }) => wordsIn(scene));
  expect(pagesOf('Sheet1!$A$1:$A$8').flat().at(-1)).toBe('8');
  expect(pagesOf('Sheet1!$A:$A')).toEqual(pagesOf('Sheet1!$A$1:$A$30'));
  expect(pagesOf('Sheet1!$2:$30')).toEqual(pagesOf('Sheet1!$A$2:$A$30'));
  expect(pagesOf('Sheet1!$A:$IV')).toEqual(pagesOf('Sheet1!$A$1:$A$30')); // all columns of an .xls: FoodStorage.xls
  expect(pagesOf('Sheet1!$C:$D').flat()).toEqual([]);
});

test('cells are a table that goes on from page to page', () => {
  const names = [{ name: '_xlnm.Print_Titles', formula: 'Sheet1!$A:$A,Sheet1!$1:$1', sheet: 'sheet1' }];
  const printed = print({ cells: { A1: 'name', B1: 'sum', ...Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`B${i + 2}`, i])), A2: 'both' }, merges: ['A2:A3'] }, { names });
  const tags = (scene: Scene): unknown[] => scene.flatMap((item) => (item.type !== 'group' ? [] : !item.tag ? tags(item.items) : [[item.tag, item.tag.role === 'TR' || item.tag.role === 'Table' ? tags(item.items) : []]]));
  const [first, second] = printed.map(({ scene }) => tags(scene));
  expect(first).toEqual([[{ role: 'Table', id: 'sheet sheet1', continued: true }, expect.arrayContaining([
    [{ role: 'TR', id: 'sheet sheet1 row 1', continued: true }, [[{ role: 'TH' }, []], [{ role: 'TH' }, []]]],
    [{ role: 'TR', id: 'sheet sheet1 row 2', continued: true }, [[{ role: 'TH', scope: 'Row', rows: 2 }, []], [{ role: 'TD' }, []]]],
    [{ role: 'TR', id: 'sheet sheet1 row 3', continued: true }, [[{ role: 'TD' }, []]]],
  ]) as unknown]]);
  expect(second!.map((entry) => (entry as [Tag])[0].role)).toEqual(['Artifact', 'Table']);
});

test('on a page for a PDF, cells to tick can be ticked and comments are notes', () => {
  const sheet: SheetInput = { cells: { A1: { value: true, format: { checkbox: true } }, B2: 'x' }, page: PAPER, comments: [{ id: '1', cell: 'B2', author: 'Ann', text: richText('Why?') }, { id: '2', cell: 'B2', author: 'Bob', text: richText('So'), parent: '1' }] };
  const [page] = [...pages(workbookOf(sheet), { ...environment, live: livePage({ fields: true, notes: true }) })];
  const field = page!.scene.flatMap(function find(item): Field[] { return item.type === 'group' ? [...(item.field ? [item.field] : []), ...item.items.flatMap(find)] : []; });
  expect(field).toMatchObject([{ kind: 'checkbox', name: 'Sheet1 A1', checked: true, other: [{ type: 'group' }] }]);
  expect(page!.notes).toMatchObject([{ author: 'Ann', text: 'Why?\n\nBob: So' }]);
});

test('Excel counts overflowing text before mirroring a right-to-left sheet', () => {
  const view = { rtl: true }, value = 'A title in column C', cells = { C1: value };
  expect(print({ cells, view }).map(({ scene }) => wordsIn(scene))).toEqual([[value], []]);
  expect(print({ cells: { C1: { value, format: { align: { horizontal: 'right' } } } }, view })).toHaveLength(1);
  expect(print({ cells: { C1: 'א'.repeat(20) } })).toHaveLength(2);
  expect(print({ cells, view }, { dialect: 'opendocument' })).toHaveLength(1);
});
