// Merging cells into one, and taking them apart.
import { chain, type Op } from '../../core/document/op.ts';
import type { Workbook } from '../model.ts';
import { cellName, intersection, rangeName } from '../refs.ts';
import { meets, unmerge } from './attached.ts';
import { formatCells } from './formats.ts';
import {
  putCells, wholesIn, cellWith, contentOf, heightOf, isOneCell, nothing, selected, unspill, usedPart, type CellChange,
  type SheetCommand, type SheetSelection,
} from './selection.ts';

// 'across' merges each row for itself, 'center' centers what is left as well. What stays is the first content there is; a
// merged range has one format, though each cell keeps its lines. Tables and array formulas cannot be merged.
export function mergeCells(workbook: Workbook, selection: SheetSelection, how: 'all' | 'across' | 'center' = 'all'): SheetCommand {
  const { index, sheet, ranges } = selected(workbook, selection), { tables = [] } = sheet;
  const whole = how === 'across' ? ranges.flatMap((range) => {
    const part = heightOf(range) > 10_000 ? usedPart(sheet, range) ?? { ...range, bottom: range.top } : range;
    return Array.from({ length: heightOf(part) }, (_, i) => ({ ...range, top: part.top + i, bottom: part.top + i }));
  }) : ranges;
  const targets = whole.filter((range) => !isOneCell(range));
  const arrays = wholesIn(sheet).filter((area) => !isOneCell(area));
  if (
    !targets.length ||
    targets.some((range) => tables.some((table) => meets(table.range, range)) || arrays.some((area) => intersection(area, range)))
  ) return nothing(selection);
  const several = ranges.filter((range) => !isOneCell(range));
  if (several.some((range, i) => several.slice(0, i).some((other) => intersection(range, other)))) return nothing(selection);
  const spilling = unspill(index, sheet, (area) => targets.some((range) => intersection(area, range)));
  if (spilling.length) return chain(workbook, selection, () => ({ ops: spilling, selection }), (book) => mergeCells(book, selection, how));
  const cells: CellChange[] = [];
  for (const range of targets) {
    const inside = [...sheet.grid.cells(range)], first = inside.find(([, , cell]) => Object.keys(contentOf(cell)).length);
    const { top, left } = range;
    const format = sheet.grid.cell(top, left)?.format;
    if (first) {
      const content = contentOf(first[2]), look = format ?? first[2].format;
      cells.push([top, left, { ...content, ...(content.array && { array: cellName(top, left) }), ...(look && { format: look }) }]);
    }
    for (const [row, column, { format: own }] of inside) {
      if (row === top && column === left) continue;
      const look = own?.borders ? { ...format, borders: own.borders } : format;
      cells.push([row, column, cellWith(sheet, row, column, {}, look)]);
    }
  }
  const ops: Op[] = [
    ...putCells(index, sheet, cells),
    { path: ['sheets', index, 'merges'], at: sheet.merges?.length ?? 0, remove: 0, insert: targets.map(rangeName) },
    ...unmerge(index, sheet, targets),
  ];
  return how === 'center'
    ? chain(workbook, selection, () => ({ ops, selection }), (book) => formatCells(book, selection, { align: { horizontal: 'center' } }))
    : { ops, selection };
}

export function unmergeCells(workbook: Workbook, selection: SheetSelection): SheetCommand {
  const { index, sheet, ranges } = selected(workbook, selection);
  return { ops: unmerge(index, sheet, ranges), selection };
}

export function hasMerges(workbook: Workbook, selection: SheetSelection): boolean {
  const { sheet, ranges } = selected(workbook, selection);
  return (sheet.merges ?? []).some((merge) => ranges.some((range) => meets(merge, range)));
}
