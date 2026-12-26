// Colors as numbers, of which there are 56 for a workbook. Those that the usual ones do not have take the places of some
// that are not used; when there is no room left, the nearest has to do. Excel 2007 and later read the color itself from
// additions beside the old records (XFExt).
import { INDEXED_COLORS } from '../../../core/color-names.ts';
import { resolveColor, toHex, type Color, type ColorContext, type Rgba } from '../../../core/color.ts';
import type { Workbook } from '../../model.ts';
import { BACKGROUND, FOREGROUND, rgbValue } from '../../biff/look.ts';
import { RECORD, type RecordWriter } from '../../../core/ole/biff/records.ts';

const FIRST = 8, COUNT = 56;
// what charts and tips are drawn with
const OF_WINDOWS: ReadonlySet<number> = new Set([FOREGROUND, BACKGROUND, 77, 78, 79, 80, 81]);
// In which order to give up places: those for the lines and areas of charts last.
const PLACES = [
  ...Array.from({ length: 24 }, (_, i) => 63 - i), ...Array.from({ length: 16 }, (_, i) => 23 - i),
  ...Array.from({ length: 16 }, (_, i) => 39 - i),
];

export class Palette {
  readonly context: ColorContext;
  readonly #colors: string[];
  readonly #used = new Set<number>();
  readonly #known = new Map<string, number>();
  #places: readonly number[];

  constructor(workbook: Workbook) {
    const { palette, theme } = workbook, named = numbersIn(workbook);
    this.#places = PLACES.filter((place) => !named.has(place));
    this.context = { ...(palette && { palette }), theme: theme.colors };
    this.#colors = INDEXED_COLORS.slice(0, FIRST + COUNT).map((color, i) => palette?.[i] ?? color);
  }

  // `auto` is the number for a color that is left to the application.
  number(color: Color | undefined, auto: number = FOREGROUND): number {
    if (!color || 'auto' in color) return auto;
    if ('indexed' in color && !color.changes?.length) {
      const { indexed } = color;
      if (indexed >= FIRST + COUNT) return OF_WINDOWS.has(indexed) ? indexed : auto;
      if (indexed < FIRST) return indexed;  // these are always the same
      if (this.#colors[indexed] === toHex(resolveColor({ indexed }, this.context))) {
        this.#used.add(indexed);
        return indexed;
      }
    }
    return this.#place(toHex(resolveColor(color, this.context)));
  }

  // Whether the color itself is what its number stands for.
  readonly has = (color: Color): boolean =>
    'rgb' in color && !color.changes?.length && this.#colors[this.number(color)] === color.rgb;

  // What a number stands for, as records say it.
  readonly value = (number: number): number => (number < this.#colors.length ? rgbValue(this.#colors[number]!) : 0);

  #place(rgb: string): number {
    const known = this.#known.get(rgb);
    if (known !== undefined) return known;
    let at = this.#colors.indexOf(rgb, FIRST);
    if (at < 0) {
      const free = this.#places.find((place) => !this.#used.has(place));
      if (free === undefined) at = this.#nearest(rgb);
      else this.#colors[(at = free)] = rgb;
    }
    this.#used.add(at);
    this.#known.set(rgb, at);
    return at;
  }

  #nearest(rgb: string): number {
    const wanted = resolveColor({ rgb }), far = (color: string): number => distance(resolveColor({ rgb: color }), wanted);
    let best = FIRST;
    for (let i = FIRST; i < this.#colors.length; i++) if (far(this.#colors[i]!) < far(this.#colors[best]!)) best = i;
    return best;
  }

  write(records: RecordWriter): void {
    if (this.#colors.every((color, i) => color === INDEXED_COLORS[i])) return;
    records.record(RECORD.Palette, (out) => {
      out.u16(COUNT);
      for (let i = 0; i < COUNT; i++) out.u32(rgbValue(this.#colors[FIRST + i]!));
    });
  }
}

// The numbers of the colors that anything in the workbook goes by; those have to stay what they are.
function numbersIn({ sheets, media: _, kept: __, ...rest }: Workbook): Set<number> {
  const numbers = new Set<number>(), seen = new Set<unknown>();
  const visit = (value: unknown): void => {
    if (typeof value !== 'object' || value === null || value instanceof Uint8Array || seen.has(value)) return;
    seen.add(value);
    if ('indexed' in value && typeof value.indexed === 'number') numbers.add(value.indexed);
    for (const part of Object.values(value)) visit(part);
  };
  visit(rest);
  for (const { grid, ...sheet } of sheets) {
    visit(sheet);
    for (const [, , info] of [...grid.rows(), ...grid.columns()]) visit(info);
    for (const [, , { value, format }] of grid.cells()) {
      visit(format);
      visit(value);
    }
  }
  return numbers;
}

// The eye tells greens apart best, blues worst.
const distance = (a: Rgba, b: Rgba): number => 3 * (a[0] - b[0]) ** 2 + 6 * (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2;
