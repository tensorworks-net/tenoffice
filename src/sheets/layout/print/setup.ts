// What a sheet's page setup comes to: the size of the paper, the room inside of the margins, what is printed, and which
// rows and columns are repeated on every page.
import { POINTS_PER_INCH } from '../../../core/units.ts';
import { type CellRange, MAX_COLUMNS, MAX_ROWS } from '../../grid.ts';
import type { PageSetup, Sheet, Workbook } from '../../model.ts';
import { parseArea, rangeOf, sameName } from '../../refs.ts';

const MM = POINTS_PER_INCH / 25.4;
const inches = (width: number, height: number): readonly [number, number] => [width * POINTS_PER_INCH, height * POINTS_PER_INCH];
const millimeters = (width: number, height: number): readonly [number, number] => [width * MM, height * MM];

// By the numbers that Windows gives them, upright.
export const PAPERS: Readonly<Record<number, readonly [width: number, height: number]>> = {
  1: inches(8.5, 11), 2: inches(8.5, 11), 3: inches(11, 17), 4: inches(17, 11), 5: inches(8.5, 14), 6: inches(5.5, 8.5), 7: inches(7.25, 10.5),
  8: millimeters(297, 420), 9: millimeters(210, 297), 10: millimeters(210, 297), 11: millimeters(148, 210), 12: millimeters(257, 364), 13: millimeters(182, 257),
  14: inches(8.5, 13), 15: millimeters(215, 275), 16: inches(10, 14), 17: inches(11, 17), 18: inches(8.5, 11), 19: inches(3.875, 8.875), 20: inches(4.125, 9.5),
  21: inches(4.5, 10.375), 22: inches(4.75, 11), 23: inches(5, 11.5), 24: inches(17, 22), 25: inches(22, 34), 26: inches(34, 44), 27: millimeters(110, 220),
  28: millimeters(162, 229), 29: millimeters(324, 458), 30: millimeters(229, 324), 31: millimeters(114, 162), 32: millimeters(114, 229), 33: millimeters(250, 353),
  34: millimeters(176, 250), 35: millimeters(176, 125), 36: millimeters(110, 230), 37: inches(3.875, 7.5), 38: inches(3.625, 6.5), 39: inches(14.875, 11),
  40: inches(8.5, 12), 41: inches(8.5, 13), 42: millimeters(250, 353), 43: millimeters(100, 148), 44: inches(9, 11), 45: inches(10, 11), 46: inches(15, 11),
  47: millimeters(220, 220), 50: inches(9.275, 12), 51: inches(9.275, 15), 52: inches(11.69, 18), 53: millimeters(236, 322), 54: inches(8.275, 11), 55: millimeters(210, 297),
  56: inches(9.275, 12), 57: millimeters(227, 356), 58: millimeters(305, 487), 59: inches(8.5, 12.69), 60: millimeters(210, 330), 61: millimeters(148, 210),
  62: millimeters(182, 257), 63: millimeters(322, 445), 64: millimeters(174, 235), 65: millimeters(201, 276), 66: millimeters(420, 594), 67: millimeters(297, 420),
  68: millimeters(322, 445), 69: millimeters(200, 148), 70: millimeters(105, 148), 75: inches(11, 8.5), 76: millimeters(420, 297), 77: millimeters(297, 210), 78: millimeters(210, 148),
  79: millimeters(364, 257), 80: millimeters(257, 182), 81: millimeters(148, 100), 82: millimeters(148, 200), 83: millimeters(148, 105), 88: millimeters(128, 182), 89: millimeters(182, 128),
};
const LETTER = 1, A4 = 9;

// The paper of a sheet that names none is up to the printer. We go by the country.
const usualPaper = (locale: string | undefined): number => (/-(?:US|CA|MX|PH|CO|VE|CL)\b/i.test(locale ?? '') ? LETTER : A4);

// Those of a new sheet, which Excel 2021 takes too if a file says nothing. (Old files have others for that, and their reader says so.)
export const USUAL_MARGINS = { left: 50.4, right: 50.4, top: 54, bottom: 54, header: 21.6, footer: 21.6 };

export interface PageSize {
  readonly width: number;
  readonly height: number;
  readonly margins: NonNullable<PageSetup['margins']>;
}

export function pageSize(setup: PageSetup = {}, locale?: string, landscape = setup.landscape === true): PageSize {
  const [width, height] = setup.width && setup.height ? [setup.width, setup.height] : PAPERS[setup.paper ?? 0] ?? PAPERS[usualPaper(locale)]!;
  return { ...(landscape ? { width: height, height: width } : { width, height }), margins: setup.margins ?? USUAL_MARGINS };
}

export interface Titles {
  readonly rows?: readonly [first: number, last: number];
  readonly columns?: readonly [first: number, last: number];
  readonly afterRows?: number;
}

// Ranges in a name such as "Sheet1!$A$1:$C$9,Sheet1!$E$1".
function areasOf(workbook: Workbook, sheet: Sheet, name: string) {
  const { formula } = workbook.names.find((known) => known.sheet === sheet.id && sameName(known.name.replace(/^_xlnm\./i, ''), name)) ?? {};
  return formula === undefined ? [] : splitAreas(formula).flatMap((text) => parseArea(text) ?? []);
}

// At commas that are not in the quoted name of a sheet.
const splitAreas = (formula: string): string[] => (formula.replace(/^\((.*)\)$/s, '$1').match(/(?:'(?:[^']|'')*'|[^',])+/g) ?? []).map((part) => part.trim());

export const printAreas = (workbook: Workbook, sheet: Sheet): CellRange[] => areasOf(workbook, sheet, 'Print_Area').map(rangeOf);

// Whole columns or rows, of which no more is printed than has something in it. A:IV was the whole sheet before Excel 2007.
const OLD_COLUMNS = 256;
const isEndlessAcross = ({ left, right, bottom }: CellRange): boolean => right === MAX_COLUMNS - 1 || (left === 0 && right === OLD_COLUMNS - 1 && bottom === MAX_ROWS - 1);
export const isEndless = (area: CellRange): boolean => area.bottom === MAX_ROWS - 1 || isEndlessAcross(area);
export function withEnd(area: CellRange, contents: CellRange | undefined): CellRange[] {
  if (!isEndless(area)) return [area];
  if (!contents || area.top > contents.bottom || area.left > contents.right) return [];
  return [{
    ...area, ...(area.bottom === MAX_ROWS - 1 && { bottom: contents.bottom }), ...(isEndlessAcross(area) && { right: contents.right }),
  }];
}

export function printTitles(workbook: Workbook, sheet: Sheet, line?: number): Titles {
  const areas = areasOf(workbook, sheet, 'Print_Titles');
  const rows = areas.find(({ whole }) => whole === 'rows'), columns = areas.find(({ whole }) => whole === 'columns');
  // On pages where Excel repeats titles, a heavy bottom border takes a line of
  // its own. At 35%, 60% and 100% it is always eight printer dots.
  const last = rows && sheet.grid.row(rangeOf(rows).bottom);
  return {
    ...(rows && { rows: [rangeOf(rows).top, rangeOf(rows).bottom] as const }),
    ...(line && last?.thickBottom && !last.hidden && { afterRows: line }),
    ...(columns && { columns: [rangeOf(columns).left, rangeOf(columns).right] as const }),
  };
}
