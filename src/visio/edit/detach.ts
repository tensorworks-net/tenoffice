// A shape with everything that it has from its master said by itself: what is left when a copy of a master is taken apart.
import { changeEmbeds, embeds, type Embed, type RichText } from '../../core/text/text.ts';
import { placeOf } from '../formula/parse.ts';
import { cellValue } from '../formula/value.ts';
import { INHERITED, type Cell, type Row, type Section, type VisioField, type VisioShape } from '../model.ts';
import { fieldText } from '../resolve/pages.ts';
import type { SheetView } from '../resolve/sheets.ts';
import { mentions, SHEET } from './refs.ts';

// Its fields show what they show in the copy.
const shown = (view: SheetView, text: RichText): RichText => changeEmbeds(text, [...embeds(text)].flatMap(({ offset, embed }) => (embed.type === 'field' ? [[offset, () => ({ ...embed, text: fieldText(view, embed as VisioField) } as Embed)] as const] : [])));

// `idOf` gives the number that a shape has from now on: those that only the master had have none on the page yet.
export function standalone(view: SheetView, idOf: (view: SheetView) => string): VisioShape {
  const own = view.shape!, nearest = <K extends 'lineStyle' | 'fillStyle' | 'textStyle'>(key: K): string | undefined => view.levels.find((level) => level[key] !== undefined)?.[key], text = view.text && shown(view, view.text), image = view.image;
  const cellAt = (cell: string, section?: string, row?: string): Cell | undefined => {
    const place = placeOf(cell, section, row), found = view.find(place);
    if (!found) return undefined;
    const { formula: _, ...rest } = found.cell, { formula, level } = found;
    // In the master, formulas are about the shapes there. One that has no copy here leaves its value: its number is another shape's
    const isMasters = formula !== undefined && level > 0, here = isMasters && mentions(formula).some((id) => !view.copyOf(id)) ? undefined : isMasters ? formula.replace(SHEET, (_, id: string) => `Sheet.${idOf(view.copyOf(id)!)}!`) : formula;
    // What the master's cell came to there may be something else here, where the shape is larger
    const value = isMasters ? view.value(place) : undefined;
    return { ...rest, ...(value !== undefined && { value: cellValue(value, rest.unit) }), ...(here !== undefined && here !== INHERITED && { formula: here }) };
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
