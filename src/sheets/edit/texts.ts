// Where in a workbook references are written, apart from its cells, and how each is to be read. What else happens to
// these things when rows come and go (a merge of one cell is no merge) is for shift.ts.
import { get, type Path } from '../../core/document/op.ts';
import { entryOf } from '../../core/entries.ts';
import { withControlFormulas } from '../control-formulas.ts';
import type { SheetDrawing, Workbook } from '../model.ts';
import type { Kind } from './canonical.ts';

// '*' is every element of a list or record. Where it depends on the thing itself, it is a function.
type Schema = Kind | { readonly [key: string]: Schema } | ((item: unknown) => Schema);

const each = (schema: Schema): Schema => ({ '*': schema });

const THRESHOLD: Schema = { value: 'relative' };
const SORT: Schema = { range: 'range', keys: each({ range: 'range' }) };
const FILTER: Schema = { range: 'range', sort: SORT };
const DRAWING: { [key: string]: Schema } = { formula: 'formula' };
const ANYWHERE: { [key: string]: Schema } = { formula: 'formula' };    // everything in a chart that comes from cells says so in a `formula`
DRAWING['children'] = each(DRAWING);
DRAWING['chart'] = ANYWHERE;
ANYWHERE['*'] = ANYWHERE;

// Pictures that move with their cells and are sized with them, only move, or neither.
const POINT: Schema = { cell: 'point' }, FAR: Schema = { cell: 'corner' }, PLACE: Schema = { cell: 'place' };
const ON_SHEET: { readonly [key: string]: Schema } = { drawing: DRAWING, control: 'control' };
const SIZED: Schema = { anchor: { from: POINT, to: POINT }, ...ON_SHEET };
const MOVED: Schema = { anchor: { from: POINT, to: FAR }, ...ON_SHEET };
const FIXED: Schema = { anchor: { from: PLACE, to: PLACE }, ...ON_SHEET };
const placed = (item: unknown): Schema => {
  const { move } = (item ?? {}) as Partial<SheetDrawing>;
  return move === 'oneCell' ? MOVED : move === 'absolute' ? FIXED : SIZED;
};

const SHEET: Schema = {
  name: 'title',
  merges: each('range'),
  conditions: each({
    ranges: 'ranges',
    rule: { formulas: each('relative'), stops: each({ at: THRESHOLD }), min: THRESHOLD, max: THRESHOLD, thresholds: each(THRESHOLD) },
  }),
  validations: each({ ranges: 'ranges', formulas: each('relative') }),
  filter: FILTER,
  sort: SORT,
  tables: each({ range: 'range', columns: each({ formula: 'formula', totalsFormula: 'formula' }), filter: FILTER, sort: SORT }),
  links: each({ range: 'range', link: { anchor: 'formula' } }),
  comments: each({ cell: 'range', box: { from: POINT, to: FAR } }),
  drawings: each(placed),
  sparklines: each({ lines: each({ source: 'formula', cell: 'range' }), dates: 'formula' }),
  pivots: each({ range: 'range' }),
  protectedRanges: each({ ranges: 'ranges' }),
  ignoredErrors: each({ ranges: 'ranges' }),
};
const WORKBOOK: Schema = {
  names: each({ formula: 'name' }),
  pivotCaches: each({ source: 'formula' }),
  sheets: each(SHEET),
};

export interface Text {
  readonly path: Path;                     // from the workbook
  readonly text: string;
  readonly kind: Kind;
}

// A text with each formula in it changed: most are one themselves.
export const withFormulas = (text: string, kind: Kind, change: (formula: string) => string): string =>
  (kind === 'control' ? withControlFormulas(text, change) : change(text));

// Some things count from another place in the same thing: the formulas of a condition from its ranges, and the end of a
// picture that keeps its size from its beginning. This is where that is said for something at a path; undefined if there
// is no such place, or if the path is not inside of the thing.
export function originAt(workbook: Workbook, path: Path): Text | undefined {
  const origin = path.length > 4 ? ORIGINS.get(path[2]!) : undefined;
  if (!origin) return undefined;
  const at = [...path.slice(0, 4), ...origin.path], text = get(workbook, at);
  return typeof text === 'string' ? { path: at, text, kind: origin.kind } : undefined;
}
const ORIGINS: ReadonlyMap<string | number, Pick<Text, 'path' | 'kind'>> = new Map([
  ['conditions', { path: ['ranges'], kind: 'ranges' }],
  ['validations', { path: ['ranges'], kind: 'ranges' }],
  ['drawings', { path: ['anchor', 'from', 'cell'], kind: 'point' }],
  ['comments', { path: ['box', 'from', 'cell'], kind: 'point' }],
]);
// The thing that a path leads into, if something in it counts from another place in it.
export const countingAt = (path: Path): Path | undefined => (path.length > 4 && ORIGINS.has(path[2]!) ? path.slice(0, 4) : undefined);

// All references in a value that is, or is going to be, at a path of the workbook. How some are read depends on what is
// around them, which is looked up in `within`.
export function* textsIn(value: unknown, path: Path, within?: Workbook): Generator<Text> {
  let schema: Schema | undefined = WORKBOOK;
  for (const [i, key] of path.entries()) {
    schema = step(schema, key);
    if (typeof schema === 'function') schema = schema(i === path.length - 1 ? value : within && get(within, path.slice(0, i + 1)));
  }
  if (schema !== undefined) yield* visit(value, schema, path);
}

const step = (schema: Schema | undefined, key: string | number): Schema | undefined =>
  (typeof schema === 'object' ? (Object.hasOwn(schema, key) ? schema[key] : schema['*']) : undefined);

function* visit(value: unknown, schema: Schema, path: Path): Generator<Text> {
  if (typeof schema === 'string') {
    if (typeof value === 'string') yield { path, text: value, kind: schema };
    return;
  }
  if (typeof schema === 'function') {
    yield* visit(value, schema(value), path);
    return;
  }
  if (typeof value !== 'object' || value === null) return;
  const own = value as Readonly<Record<string, unknown>>;
  if (Array.isArray(value)) {
    const item = schema['*'];
    if (item !== undefined) for (let i = 0; i < value.length; i++) yield* visit(value[i], item, [...path, i]);
  } else if (schema['*'] === undefined) {
    for (const key in schema) if (entryOf(own, key) !== undefined) yield* visit(entryOf(own, key), entryOf(schema, key)!, [...path, key]);
  } else for (const key in own) yield* visit(entryOf(own, key), step(schema, key)!, [...path, key]);
}
