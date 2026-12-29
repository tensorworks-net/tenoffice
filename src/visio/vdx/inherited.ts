// Before 2013 a shape says the value of every cell that it has from its master or its styles once more, with `Inh` for the
// formula. The model as the files of today say only what is different, so that a change of the master or the style is seen
// in all that comes from it. This leaves out what is the same.
import { entryOf, setEntry } from '../../core/entries.ts';
import { placeOf, type CellPlace } from '../formula/parse.ts';
import { INHERITED, type Cell, type Cells, type Contents, type Row, type Section, type Sheet, type StyleSheet, type VisioDocument, type VisioShape } from '../model.ts';
import { findCell, hasRow, rowType, type Levels, type Styles } from '../resolve/cascade.ts';
import { pageSheets, type SheetView } from '../resolve/sheets.ts';

// These formats have values with 15 digits.
const isSame = (a: Cell['value'], b: Cell['value']): boolean =>
  a === b || (typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) <= 1e-9 * Math.max(Math.abs(a), Math.abs(b), 1e-3)) || (!a && !b);

function leaner<S extends Sheet>(sheet: S, below: Levels, styles: Styles): S {
  const bare: Sheet = { ...sheet, cells: {}, sections: {} }, levels = [bare, ...below];
  const own = (cells: Cells, place: (name: string) => CellPlace): Cells => {
    const kept: Record<string, Cell> = {};
    let dropped = false;
    for (const [name, cell] of Object.entries(cells)) {
      const found = cell.formula === INHERITED && cell.error === undefined ? findCell(levels, styles, place(name)) : undefined;
      if (found && isSame(found.cell.value, cell.value)) dropped = true; else setEntry(kept, name, cell);
    }
    return dropped ? kept : cells;
  };
  const sections: Record<string, Section> = {};
  for (const [name, section] of Object.entries(sheet.sections)) {
    const rows: Record<string, Row> = {};
    for (const [key, row] of Object.entries(section.rows)) {
      const cells = own(row.cells, (cell) => placeOf(cell, name, key)), isBelow = !row.deleted && !Object.keys(cells).length && hasRow(below, name, key);
      if (!isBelow || (row.type !== undefined && rowType(below, name, key) !== row.type)) setEntry(rows, key, cells === row.cells ? row : { ...row, cells });
    }
    const cells = section.cells && own(section.cells, (cell) => placeOf(cell, name)), { cells: _, ...rest } = section;
    const isThere = below.some((level) => entryOf(level.sections, name) !== undefined);
    if (section.deleted || !isThere || Object.keys(rows).length || (cells && Object.keys(cells).length)) setEntry(sections, name, { ...rest, rows, ...(cells && Object.keys(cells).length > 0 && { cells }) });
  }
  return { ...sheet, cells: own(sheet.cells, (name) => placeOf(name)), sections };
}

export function withoutInherited(drawing: VisioDocument): VisioDocument {
  const styles: Styles = new Map(drawing.styles.map((style) => [style.id, style]));
  const lean = <C extends Contents>(contents: C): C => {
    const views = pageSheets(drawing, contents), shapeOf = (shape: VisioShape): VisioShape => {
      const view: SheetView | undefined = views.get(shape.id), own = view ? leaner(shape, view.levels.slice(1), styles) : shape;
      return shape.shapes ? { ...own, shapes: shape.shapes.map(shapeOf) } : own;
    };
    return { ...contents, sheet: leaner(contents.sheet, [], styles), shapes: contents.shapes.map(shapeOf) };
  };
  return {
    ...drawing, pages: drawing.pages.map(lean), masters: drawing.masters.map(lean), styles: drawing.styles.map((style): StyleSheet => leaner(style, [], styles)),
    ...(drawing.sheet && { sheet: leaner(drawing.sheet, [], styles) }),
  };
}
