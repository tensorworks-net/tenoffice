// Where in a workbook references are written, apart from its cells, and how each is to be read. What else happens to
// these things when rows come and go (a merge of one cell is no merge) is for shift.ts.
import { get, type Path } from '../../core/document/op.ts';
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
const ANCHORED = {
  twoCell: { anchor: { from: POINT, to: POINT }, drawing: DRAWING },
  oneCell: { anchor: { from: POINT, to: FAR }, drawing: DRAWING },
  absolute: { anchor: { from: PLACE, to: PLACE }, drawing: DRAWING },
} satisfies Record<string, Schema>;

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
  drawings: each((item) => ANCHORED[(item as SheetDrawing | undefined)?.move ?? 'twoCell']),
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

// Some things count from another place in the same thing: the formulas of a condition from its ranges, and the end of a
// picture that keeps its size from its beginning. This is where that is said for something at a path; undefined if there
// is no such place, or if the path is not inside of the thing.
export function originAt(workbook: Workbook, path: Path): Text | undefined {
  const own = path[2] === 'conditions' || path[2] === 'validations' ? ['ranges'] : ORIGINS[path[2] as string];
  if (!own || path.length < 5) return undefined;
  const at = [...path.slice(0, 4), ...own], text = get(workbook, at);
  return typeof text === 'string' ? { path: at, text, kind: own[0] === 'ranges' ? 'ranges' : 'point' } : undefined;
}
const ORIGINS: Readonly<Record<string, Path>> = { drawings: ['anchor', 'from', 'cell'], comments: ['box', 'from', 'cell'] };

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
  (typeof schema === 'object' ? (schema[key] ?? schema['*']) : undefined);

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
    for (const key in schema) if (own[key] !== undefined) yield* visit(own[key], schema[key]!, [...path, key]);
  } else for (const key in own) yield* visit(own[key], step(schema, key)!, [...path, key]);
}
