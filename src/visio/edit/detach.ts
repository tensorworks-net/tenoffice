// A shape with everything that it has from its master said by itself: what is left when a copy of a master is taken apart.
import { INHERITED, type Cell, type Row, type Section, type VisioShape } from '../model.ts';
import { placeOf } from '../formula/parse.ts';
import type { SheetView } from '../resolve/sheets.ts';

// `idOf` gives the number that a shape has from now on: those that only the master had have none on the page yet.
export function standalone(view: SheetView, idOf: (view: SheetView) => string): VisioShape {
  const own = view.shape!, nearest = <K extends 'lineStyle' | 'fillStyle' | 'textStyle'>(key: K): string | undefined => view.levels.find((level) => level[key] !== undefined)?.[key], text = view.text, image = view.image;
  const cellAt = (cell: string, section?: string, row?: string): Cell | undefined => {
    const found = view.find(placeOf(cell, section, row));
    if (!found) return undefined;
    const { formula: _, ...rest } = found.cell, { formula, level } = found;
    // In the master, formulas are about the shapes there
    const here = formula !== undefined && level > 0 ? formula.replace(/\bSheet\.(\d+)!/gi, (all, id: string) => { const copy = view.copyOf(id); return copy ? `Sheet.${idOf(copy)}!` : all; }) : formula;
    return { ...rest, ...(here !== undefined && here !== INHERITED && { formula: here }) };
  };
  const all = (names: Iterable<string>, section?: string, row?: string): Record<string, Cell> => Object.fromEntries([...new Set(names)].flatMap((name) => { const cell = cellAt(name, section, row); return cell ? [[name, cell]] : []; }));
  const sections = Object.fromEntries(view.sections().map((name): [string, Section] => {
    const levels = view.levels.flatMap(({ sections: { [name]: section } }) => section ?? []), cells = all(levels.flatMap((section) => Object.keys(section.cells ?? {})), name);
    const rows = Object.fromEntries(view.rows(name).map((key): [string, Row] => {
      const type = view.rowType(name, key), same = levels.flatMap(({ rows: { [key]: row } }) => row ?? []), called = same.find((row) => row.name !== undefined)?.name, local = same.find((row) => row.localName !== undefined)?.localName;
      return [key, { cells: all(same.flatMap((row) => Object.keys(row.cells)), name, key), ...(type !== undefined && { type }), ...(called !== undefined && { name: called }), ...(local !== undefined && { localName: local }) }];
    }));
    return [name, { rows, ...(Object.keys(cells).length && { cells }) }];
  }));
  const styles = { lineStyle: nearest('lineStyle'), fillStyle: nearest('fillStyle'), textStyle: nearest('textStyle') }, { name, universalName, uniqueId, attributes, extra } = own;
  return {
    id: idOf(view), type: own.type, ...(name !== undefined && { name }), ...(universalName !== undefined && { universalName }), ...(uniqueId !== undefined && { uniqueId }), ...(attributes && { attributes }), ...(extra !== undefined && { extra }),
    ...Object.fromEntries(Object.entries(styles).filter(([, id]) => id !== undefined)), cells: all(view.levels.flatMap(({ cells }) => Object.keys(cells))), sections, ...(text && { text }), ...(image && { image }),
    ...(view.shapes.length && { shapes: view.shapes.map((one) => standalone(one, idOf)) }),
  };
}
