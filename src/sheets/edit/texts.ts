// Where in a workbook references are written, apart from its cells, and how each is to be read. What else happens to
// these things when rows come and go (a merge of one cell is no merge) is for shift.ts.
import type { Path } from '../../core/document/op.ts';
import type { Kind } from './canonical.ts';

type Schema = Kind | { readonly [key: string]: Schema }; // '*': every element of a list or record

const each = (schema: Schema): Schema => ({ '*': schema });

const THRESHOLD: Schema = { value: 'relative' };
const SORT: Schema = { range: 'range', keys: each({ range: 'range' }) };
const FILTER: Schema = { range: 'range', sort: SORT };
const POINT: Schema = { cell: 'point' };
const ANCHOR: Schema = { from: POINT, to: POINT };
const DRAWING: { [key: string]: Schema } = { formula: 'formula' };
const ANYWHERE: { [key: string]: Schema } = { formula: 'formula' };    // everything in a chart that comes from cells says so in a `formula`
DRAWING['children'] = each(DRAWING);
DRAWING['chart'] = ANYWHERE;
ANYWHERE['*'] = ANYWHERE;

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
  comments: each({ cell: 'range', box: ANCHOR }),
  drawings: each({ anchor: ANCHOR, drawing: DRAWING }),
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
  readonly ranges?: string;                // what a relative formula counts from
}

const step = (schema: Schema | undefined, key: string | number): Schema | undefined =>
  (typeof schema === 'object' ? (schema[key] ?? schema['*']) : undefined);

// All references in a value that is, or is going to be, at a path of the workbook. `ranges` are those of the condition it
// is in, if it is only a part of one.
export function* textsIn(value: unknown, path: Path, ranges?: string): Generator<Text> {
  let schema: Schema | undefined = WORKBOOK;
  for (const key of path) schema = step(schema, key);
  if (schema !== undefined) yield* visit(value, schema, path, ranges);
}

function* visit(value: unknown, schema: Schema, path: Path, ranges: string | undefined): Generator<Text> {
  if (typeof schema === 'string') {
    if (typeof value === 'string') {
      yield { path, text: value, kind: schema, ...(schema === 'relative' && ranges !== undefined && { ranges }) };
    }
    return;
  }
  if (typeof value !== 'object' || value === null) return;
  const own = value as Readonly<Record<string, unknown>>;
  const inside = schema['ranges'] && typeof own['ranges'] === 'string' ? own['ranges'] : ranges;
  if (Array.isArray(value)) {
    const item = schema['*'];
    if (item !== undefined) for (let i = 0; i < value.length; i++) yield* visit(value[i], item, [...path, i], inside);
  } else if (schema['*'] === undefined) {
    for (const key in schema) if (own[key] !== undefined) yield* visit(own[key], schema[key]!, [...path, key], inside);
  } else for (const key in own) yield* visit(own[key], step(schema, key)!, [...path, key], inside);
}
