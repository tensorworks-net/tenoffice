// Which records a part can have, by what its first one is.
import { Shapes, type Shape } from '../tree.ts';
import { METADATA_SHAPES } from './metadata.ts';
import { PIVOT_CACHE_SHAPES, PIVOT_TABLE_SHAPES } from './pivots.ts';
import { CONDITION_SHAPES, FILTER_SHAPES, VALIDATION_SHAPES } from './rules.ts';
import { SHEET } from './sheet.ts';
import { SLICER_CACHE_SHAPES, SLICER_SHAPES } from './slicers.ts';
import { COMMENT_SHAPES, STRING_SHAPES, STYLE_SHAPES } from './styles.ts';
import { QUERY_SHAPES, SPARKLINE_SHAPES, TABLE_SHAPES } from './tables.ts';
import { WORKBOOK } from './workbook.ts';

// What newer versions say for themselves, smart tags, and what was published to the web.
const SKIPPED = [[37, 38], [554, 555], [594, 595]] as const;

const PARTS: readonly (readonly Shape[])[] = [
  WORKBOOK, STYLE_SHAPES, [...SHEET, ...CONDITION_SHAPES, ...VALIDATION_SHAPES, ...FILTER_SHAPES, ...SPARKLINE_SHAPES],
  STRING_SHAPES, COMMENT_SHAPES, [...TABLE_SHAPES, ...FILTER_SHAPES], [...QUERY_SHAPES, ...FILTER_SHAPES], METADATA_SHAPES,
  [...PIVOT_TABLE_SHAPES, ...FILTER_SHAPES], PIVOT_CACHE_SHAPES,
  SLICER_CACHE_SHAPES, SLICER_SHAPES,
];
const byRecord = new Map<number, Shapes>(), byName = new Map<string, Shapes>();
for (const list of PARTS) {
  const shapes = new Shapes(list, SKIPPED), root = list[0]!;
  byRecord.set(root.front ?? root.record, shapes);
  for (const { record, name } of list) if (record === root.record) byName.set(name, shapes);
}

export const shapesOf = (part: number | string): Shapes | undefined =>
  (typeof part === 'number' ? byRecord.get(part) : byName.get(part));
