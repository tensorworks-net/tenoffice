// Records that came after Excel 2003 stand in blocks that say what they belong to (StartBlock and EndBlock, MS-XLS 2.4.266), so
// that a program which does not know them can keep them with their part of the chart. Whoever writes a chart need not care:
// they are put into its records when these are done.
import { Writer } from '../biff/bytes.ts';
import { Records } from '../biff/records.ts';
import { C, SERIES_AXIS, TITLE, CATEGORY_AXIS, VALUE_AXIS } from './records.ts';

interface Item {
  readonly number: number;
  readonly whole: Uint8Array;              // with its header
  readonly inside?: readonly Item[];
}
type Place = readonly [kind: number, context?: number, first?: number, second?: number];
interface Block { readonly place: Place; isOpen: boolean }

const START_OBJECT = 0x854, END_OBJECT = 0x855, FIRST_LATER = 0x800, LAST_LATER = 0x8ff;
const AXIS_TITLES = [CATEGORY_AXIS, VALUE_AXIS, SERIES_AXIS];
const EVERYTHING = 0xffff;

function* itemsOf(all: Records): Generator<Item> {
  while (all.move() && all.number !== C.End) {
    const { number } = all, whole = all.data.subarray(all.at - 4, all.end);
    const isOpen = all.following === C.Begin && all.move();
    yield { number, whole, ...(isOpen && { inside: [...itemsOf(all)] }) };
  }
}

const fieldOf = ({ whole }: Item, at: number): number => (whole.length >= at + 6 ? whole[at + 4]! | (whole[at + 5]! << 8) : 0);

// What an attached label belongs to, by its link or by the DefaultText before it.
function placeOfText({ inside = [] }: Item, before: Item | undefined): Place {
  const link = inside.find(({ number }) => number === C.ObjectLink);
  if (before?.number === C.DefaultText) {
    const id = fieldOf(before, 0);
    return [2, 2, id >= 2 ? EVERYTHING : id];
  }
  const what = link ? fieldOf(link, 0) : TITLE, axis = AXIS_TITLES.indexOf(what);
  return axis >= 0 ? [2, 4, axis] : what === TITLE ? [2] : [2, 5, link ? fieldOf(link, 4) : 0, link ? fieldOf(link, 2) : 0];
}

// `before` are the ones beside it that came earlier, `above` those that it is in.
type Placing = (item: Item, before: readonly Item[], above: readonly Item[]) => Place;
const countOf = (items: readonly Item[], number: number): number => items.filter((one) => one.number === number).length;
const isIn = (above: readonly Item[], ...numbers: readonly number[]): boolean => above.some(({ number }) => numbers.includes(number));
const PLACES: Readonly<Record<number, Placing>> = {
  [C.Chart]: () => [0x0d],
  [C.AxisParent]: (item) => [0, 0, fieldOf(item, 0)],
  [C.Text]: (item, before) => placeOfText(item, before.at(-1)),
  [C.Axis]: (item) => [4, 0, fieldOf(item, 0)],
  [C.ChartFormat]: (_, __, above) => [5, 0, above.length ? fieldOf(above.at(-1)!, 0) : 0],
  [C.Dat]: () => [6],
  [C.Frame]: (_, __, above) => [7, isIn(above, C.Text, C.Legend) ? 0 : isIn(above, C.AxisParent) ? 1 : 2],
  [C.Legend]: (_, __, above) => [9, isIn(above, C.Dat) ? 0 : 1],
  [C.LegendException]: (item) => [0x0a, 0, fieldOf(item, 0)],
  [C.Series]: (_, before) => [0x0c, 0, countOf(before, C.Series)],
  [C.DataFormat]: (item) => [0x0e, fieldOf(item, 2), fieldOf(item, 0)],
  [C.DropBar]: (_, before) => [0x0f, 0, countOf(before, C.DropBar)],
};

// Takes the records of a chart, from Chart to its End, and gives them with the blocks.
export function withBlocks(chart: Uint8Array): Uint8Array {
  const out = new Writer(chart.length * 2);
  const record = (number: number, ...values: readonly number[]): void => {
    out.u16(number).u16(values.length * 2);
    for (const value of values) out.u16(value);
  };
  const put = (items: readonly Item[], blocks: readonly Block[], above: readonly Item[]): void => {
    let isObject = false;
    items.forEach((item, i) => {
      const { number, whole, inside } = item;
      if (number >= FIRST_LATER && number <= LAST_LATER && !isObject) {
        for (const block of blocks) {
          if (block.isOpen) continue;
          const [kind, context = 0, first = 0, second = 0] = block.place;
          record(C.StartBlock, C.StartBlock, 0, kind, context, first, second);
          block.isOpen = true;
        }
      }
      if (number === START_OBJECT || number === END_OBJECT) isObject = number === START_OBJECT;
      out.bytes(whole);
      if (!inside) return;
      const place = PLACES[number]?.(item, items.slice(0, i), above), block = place && { place, isOpen: false };
      record(C.Begin);
      put(inside, block ? [...blocks, block] : blocks, [...above, item]);
      if (block?.isOpen) record(C.EndBlock, C.EndBlock, 0, block.place[0], 0, 0, 0);
      record(C.End);
    });
  };
  put([...itemsOf(new Records(chart))], [], []);
  return out.copy();
}
