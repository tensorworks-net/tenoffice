// The values of cells after a change. A value stands beside its formula, and others go by it: Visio when it opens the file,
// and this library when it draws. So whatever is changed, all that comes out differently for it is said again: in the shape
// itself, in others that ask for it, and in what they have from masters, where only the value is the shape's own.
import type { Path } from '../../core/document/op.ts';
import type { Draft } from '../../core/drawing/edit/draft.ts';
import { entryOf } from '../../core/entries.ts';
import { inlineLength, isParagraph, type RichText } from '../../core/text/text.ts';
import { placeOf, type CellPlace } from '../formula/parse.ts';
import { unitInFile } from '../formula/units.ts';
import { cellValue, isCurrency, textOf, type Value } from '../formula/value.ts';
import { INHERITED, NO_FORMULA, type Cell, type Contents, type VisioDocument, type VisioField } from '../model.ts';
import { fieldText } from '../resolve/pages.ts';
import { affectedBy, formulasOf, lookAround } from '../resolve/formulas.ts';
import { pageSheets, variableUnit, type Measure, type PageSheets, type SheetView } from '../resolve/sheets.ts';
import { cellPath, placeIn, putCell } from './context.ts';

const NEAR = 1e-9;
const isSame = (a: Value | undefined, b: Value | undefined): boolean => a === b || (typeof a === 'number' && typeof b === 'number' ? Math.abs(a - b) <= NEAR * Math.max(1, Math.abs(a)) : a !== undefined && b !== undefined && textOf(a) === textOf(b));

// Says anew what comes out differently than it did in `before`.
export function recalculate(draft: Draft<VisioDocument>, before: VisioDocument, measure?: Measure): void {
  const after = draft.document;
  if (after === before) return;
  const affected = affectedBy(before, after);
  for (const list of ['pages', 'masters'] as const) {
    const old = new Map((before[list] as readonly Contents[]).map((contents) => [contents.id, contents]));
    for (const [index, contents] of (after[list] as readonly Contents[]).entries()) {
      const was = old.get(contents.id) ?? copied(before[list], contents);
      if (was === contents && !affected(contents)) continue;
      const past = was && pageSheets(before, was, measure ?? true), now = pageSheets(after, contents, measure ?? true);
      if (past) lookAround(past);
      sayAnew(draft, [list, index], now, past);
    }
  }
}

// The page that a new one was made from.
const copied = (all: readonly Contents[], { shapes: [first], shapes }: Contents): Contents | undefined => first && all.find((one) => one.shapes[0]?.cells === first.cells && one.shapes[0].id === first.id && one.shapes.length === shapes.length);

function sayAnew(draft: Draft<VisioDocument>, page: Path, now: PageSheets, past: PageSheets | undefined): void {
  for (const view of [now.sheet, ...now.all()]) {
    const old = view.shape ? past?.get(view.id) : past?.sheet;
    if (old?.identity === view.identity) continue;
    const cells = formulasOf(view), fields = new Set<string>();
    // A user can edit the format or the value itself, removing its last formula.
    if (view.shape?.text && old && view.levels.some((level, i) => level.sections['Field'] !== old.levels[i]?.sections['Field'])) {
      for (const row of view.rows('Field')) {
        const value = placeOf('Value', 'Field', row), format = placeOf('Format', 'Field', row);
        if (!isSame(old.value(value), view.value(value)) || old.unit(value) !== view.unit(value) || old.value(format) !== view.value(format)) fields.add(row);
      }
    }
    if (!cells.length && !fields.size) continue;
    const place = view.shape ? placeIn(now.contents, view.id) : ['sheet'];
    if (!place) continue;                  // only its master has it, and there is nothing to write it to
    const path = [...page, ...place];
    for (const cell of cells) {
      const own = draft.get<Cell>(cellPath(path, cell)), value = view.value(cell);
      if (value === undefined) continue;
      // A file may have a formula without its value. What goes by it has been worked out by other fonts, and would not go along
      const isUntouched = own !== undefined && old?.find(cell)?.cell === own;
      const was = (own?.value !== undefined || isUntouched) && old ? old.value(cell) : own ? own.value : old ? old.value(cell) : inherited(view, cell);
      if (isSame(was, value) && (!variableUnit(cell) || view.unit(cell) === (old ? old.unit(cell) : view.find(cell)?.cell.unit))) continue;
      const unit = isCurrency(value) ? 'CY' : unitInFile(view.unit(cell)), type = cell.section === undefined || cell.row === undefined ? undefined : view.rowType(cell.section, cell.row);
      putCell(draft, path, cell, { value: cellValue(value, unit), ...(unit !== undefined && { unit }), formula: own ? own.formula ?? NO_FORMULA : INHERITED }, type);
      if (cell.section === 'Field' && (cell.cell === 'Value' || cell.cell === 'Format') && cell.row !== undefined) fields.add(cell.row);
    }
    if (fields.size && view.shape?.text) sayFields(draft, [...path, 'text'], view.shape.text, view, fields);
  }
}

// What the master has there.
function inherited({ levels }: SheetView, { section, row, cell }: CellPlace): Value | undefined {
  for (const { cells, sections } of levels.slice(1)) {
    const own = section === undefined ? cells : row === undefined ? entryOf(sections, section)?.cells : entryOf(entryOf(sections, section)?.rows ?? {}, row)?.cells, value = own && entryOf(own, cell)?.value;
    if (value !== undefined) return value;
  }
  return undefined;
}

// A field shows its value in the text, and that is written there as well.
function sayFields(draft: Draft<VisioDocument>, path: Path, { blocks }: RichText, view: SheetView, fields: ReadonlySet<string>): void {
  let at = 0;
  for (const block of blocks) {
    if (!isParagraph(block)) continue;
    for (const inline of block.content) {
      const field = inline.embed as VisioField | undefined;
      if (field?.type === 'field' && fields.has(field.field)) draft.set([...path, at, 'text'], fieldText(view, field, undefined, true));
      at += inlineLength(inline);
    }
    at++;
  }
}
