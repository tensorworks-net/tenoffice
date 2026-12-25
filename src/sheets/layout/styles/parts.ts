// A table style is a list of parts, "header row", "every other row", each with a format. What a cell gets is what the parts
// it lies in say, one over the other. A border on a part's side is for the cells at that side; between cells inside of it
// the inner lines count.
import { entryOf } from '../../../core/entries.ts';
import { internFormat, mergeFormat } from '../../format.ts';
import type { CellBorders, CellFormat, TableStyle } from '../../model.ts';

// Where in a part a cell is.
export interface Edges {
  readonly top: boolean;
  readonly bottom: boolean;
  readonly left: boolean;
  readonly right: boolean;
}

export interface PartPlace extends Edges {
  readonly part: string;
}

// Parts further down win.
const ORDER = [
  'pageFieldLabels', 'pageFieldValues', 'wholeTable', 'firstColumnStripe', 'secondColumnStripe', 'firstRowStripe', 'secondRowStripe', 'lastColumn', 'firstColumn',
  'headerRow', 'totalRow', 'firstHeaderCell', 'lastHeaderCell', 'firstTotalCell', 'lastTotalCell',
  'firstSubtotalColumn', 'secondSubtotalColumn', 'thirdSubtotalColumn', 'blankRow', 'firstSubtotalRow', 'secondSubtotalRow', 'thirdSubtotalRow',
  'firstColumnSubheading', 'secondColumnSubheading', 'thirdColumnSubheading', 'firstRowSubheading', 'secondRowSubheading', 'thirdRowSubheading',
];
const RANK = new Map(ORDER.map((part, i) => [part, i]));

export function formatOfParts(style: TableStyle, places: readonly PartPlace[]): CellFormat | undefined {
  let result: CellFormat | undefined;
  for (const place of places.toSorted((a, b) => RANK.get(a.part)! - RANK.get(b.part)!)) {
    const format = entryOf(style.parts, place.part)?.format;
    if (!format) continue;
    const here = format.borders ? { ...format, borders: bordersAt(format.borders, place) } : format;
    result = result ? mergeFormat(result, here) : here;
  }
  return result && internFormat(result);
}

function bordersAt({ left, right, top, bottom, insideHorizontal, insideVertical, ...diagonals }: CellBorders, at: Edges): CellBorders {
  const borders = {
    ...diagonals, left: at.left ? left : insideVertical, right: at.right ? right : insideVertical,
    top: at.top ? top : insideHorizontal, bottom: at.bottom ? bottom : insideHorizontal,
  };
  return Object.fromEntries(Object.entries(borders).filter(([, border]) => border)) as CellBorders;
}

// How many lines each of two alternating stripes takes.
export const stripeSizes = (style: TableStyle, first: string, second: string): readonly [number, number] =>
  [entryOf(style.parts, first)?.size ?? 1, entryOf(style.parts, second)?.size ?? 1];

// Which stripe the `index`th line is in, and whether it is the first or the last of it.
export function stripeAt(
  index: number, [first, second]: readonly [number, number],
): { readonly second: boolean; readonly starts: boolean; readonly ends: boolean } {
  const at = index % (first + second), inSecond = at >= first;
  return { second: inSecond, starts: at === (inSecond ? first : 0), ends: at === (inSecond ? first + second : first) - 1 };
}
