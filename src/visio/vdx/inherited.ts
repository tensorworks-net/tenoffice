// Before 2013 a shape says the value of every cell that it has from its master or its styles once more, with `Inh` for the
// formula. The model as the files of today say only what is different, so that a change of the master or the style is seen
// in all that comes from it. This leaves out what is the same.
import { entryOf, setEntry } from '../../core/entries.ts';
import { placeOf } from '../formula/parse.ts';
import { INHERITED, type Cell, type Cells, type Contents, type Master, type Row, type Section, type Sheet, type StyleSheet, type VisioDocument, type VisioShape } from '../model.ts';
import { findCell, hasRow, rowType, type Levels, type Styles } from '../resolve/cascade.ts';
import { shapeLevels } from '../resolve/masters.ts';

// These formats have values with 15 digits.
const isSame = (a: Cell['value'], b: Cell['value']): boolean =>
  a === b || (typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) <= 1e-9 * Math.max(Math.abs(a), Math.abs(b), 1e-3)) || (!a && !b);

function leaner<S extends Sheet>(sheet: S, below: Levels, styles: Styles): S {
  const bare: Sheet = { ...sheet, cells: {}, sections: {} }, levels = [bare, ...below];
  // The many geometry rows in a stencil are usually all the shape's own. Copy a row or a section only on a change.
  const own = (cells: Cells, section?: string, row?: string): Cells => {
    let kept: Record<string, Cell> | undefined;
    for (const key of Object.keys(cells)) {
      const cell = entryOf(cells, key)!;
      if (cell.formula !== INHERITED || cell.error !== undefined) continue;
      const found = findCell(levels, styles, placeOf(key, section, row));
      // A master can use a zero in feet to select the unit for a dimension. A copy's
      // zero in millimeters gives the same measurement but a different label.
      if (found && (cell.unit === undefined || cell.unit === found.cell.unit) && isSame(found.cell.value, cell.value)) delete (kept ??= { ...cells })[key];
    }
    return kept ?? cells;
  };
  const sections: Record<string, Section> = {};
  for (const [name, section] of Object.entries(sheet.sections)) {
    const isThere = below.some((level) => entryOf(level.sections, name) !== undefined);
    let rows: Record<string, Row> | undefined;
    for (const key of Object.keys(section.rows)) {
      const row = entryOf(section.rows, key)!, cells = own(row.cells, name, key);
      const isBelow = isThere && !row.deleted && !Object.keys(cells).length && hasRow(below, name, key);
      if (isBelow && (row.type === undefined || rowType(below, name, key) === row.type)) delete (rows ??= { ...section.rows })[key];
      else if (cells !== row.cells) setEntry(rows ??= { ...section.rows }, key, { ...row, cells });
    }
    const cells = section.cells && own(section.cells, name), any = cells && Object.keys(cells).length > 0;
    if (!section.deleted && isThere && !Object.keys(rows ?? section.rows).length && !any) continue;
    if (!rows && cells === section.cells && (!cells || any)) setEntry(sections, name, section);
    else {
      const { cells: _, ...rest } = section;
      setEntry(sections, name, { ...rest, rows: rows ?? section.rows, ...(any && { cells }) });
    }
  }
  return { ...sheet, cells: own(sheet.cells), sections };
}

export function withoutInherited(drawing: VisioDocument): VisioDocument {
  const styles: Styles = new Map(drawing.styles.map((style) => [style.id, style])), masters = new Map(drawing.masters.map((one) => [one.id, one]));
  const shapeOf = (shape: VisioShape, parentMaster?: Master): VisioShape => {
    if (shape.deleted) return shape;
    const { chain, master } = shapeLevels(shape, masters, parentMaster), own = leaner(shape, chain.slice(1), styles);
    return shape.shapes ? { ...own, shapes: shape.shapes.map((one) => shapeOf(one, master ?? parentMaster)) } : own;
  };
  const lean = <C extends Contents>(contents: C): C => ({ ...contents, sheet: leaner(contents.sheet, [], styles), shapes: contents.shapes.map((one) => shapeOf(one)) });
  return {
    ...drawing, pages: drawing.pages.map(lean), masters: drawing.masters.map(lean), styles: drawing.styles.map((style): StyleSheet => leaner(style, [], styles)),
    ...(drawing.sheet && { sheet: leaner(drawing.sheet, [], styles) }),
  };
}
