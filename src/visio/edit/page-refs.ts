// References use a page's universal name. A hyperlink into the same drawing
// instead names the local page and may have a shape name after a slash.
import type { Path } from '../../core/document/op.ts';
import type { Draft } from '../../core/drawing/edit/draft.ts';
import { entryOf } from '../../core/entries.ts';
import { changePageNames, placeOf, type CellPlace } from '../formula/parse.ts';
import { cellValue } from '../formula/value.ts';
import { NO_FORMULA, type Cell, type Cells, type Sheet, type VisioDocument, type VisioPage } from '../model.ts';
import { readsPage } from '../resolve/formulas.ts';
import { placeIn, putCell, viewAt } from './context.ts';
import { everyShape } from './refs.ts';

interface Reference { readonly place: CellPlace; readonly cell: Cell; readonly link?: string }

const uses = new WeakMap<Sheet, readonly Reference[]>(), none: readonly Reference[] = [];
function references(sheet: Sheet): readonly Reference[] {
  const known = uses.get(sheet);
  if (known) return known;
  if (!sheet.sections['Hyperlink'] && !readsPage(sheet)) return none;
  let found: Reference[] | undefined;
  const look = (cells: Cells, section?: string, row?: string): void => {
    for (const name of Object.keys(cells)) {
      const cell = entryOf(cells, name)!;
      if (cell.formula && /\bPages\s*\[/i.test(cell.formula)) (found ??= []).push({ place: placeOf(name, section, row), cell });
      else if (section === 'Hyperlink' && name === 'SubAddress' && typeof cell.value === 'string' && cell.value
        && (!cell.formula || cell.formula === NO_FORMULA) && !cells['Address']?.value && (!cells['Address']?.formula || cells['Address'].formula === NO_FORMULA)) {
        (found ??= []).push({ place: placeOf(name, section, row), cell, link: cell.value });
      }
    }
  };
  look(sheet.cells);
  for (const section of Object.keys(sheet.sections)) {
    const { rows, cells } = entryOf(sheet.sections, section)!;
    if (cells) look(cells, section);
    for (const row of Object.keys(rows)) look(entryOf(rows, row)!.cells, section, row);
  }
  uses.set(sheet, found ?? none);
  return found ?? none;
}

// On deletion a formula keeps its last result. A link retains the old text,
// just as a link to another drawing does when that drawing disappears.
export function pageReferences(draft: Draft<VisioDocument>, before: VisioDocument, affected: ReadonlySet<VisioPage>, rename?: { readonly name: string; readonly universal: string }): void {
  const targets = new Map<string, VisioPage>();
  for (const page of before.pages) targets.set((page.universalName ?? page.name).toLowerCase(), page);
  for (const page of before.pages) if (!targets.has(page.name.toLowerCase())) targets.set(page.name.toLowerCase(), page);
  const replace = (name: string): string | undefined => {
    const target = targets.get(name.toLowerCase());
    return target && affected.has(target) ? rename?.universal : name;
  };
  const update = (sheet: Sheet, path: () => Path): void => {
    for (const { place, cell, link } of references(sheet)) {
      if (link !== undefined) {
        if (!rename) continue;
        const slash = link.indexOf('/'), name = slash === -1 ? link : link.slice(0, slash), target = targets.get(name.toLowerCase());
        if (!target || !affected.has(target)) continue;
        const at = path();
        if (viewAt(before, at)?.string(placeOf('Address', 'Hyperlink', place.row))) continue;
        putCell(draft, at, place, { ...cell, value: rename.name + link.slice(name.length) });
      } else {
        const { formula, ...saved } = cell, next = changePageNames(formula!, replace);
        if (next === formula) continue;
        const at = path();
        const value = next === undefined && saved.value === undefined ? viewAt(before, at.at(-1) === 'sheet' ? at.slice(0, -1) : at)?.value(place) : undefined;
        putCell(draft, at, place, next !== undefined ? { ...saved, formula: next } : value === undefined ? saved : { ...saved, value: cellValue(value, saved.unit) });
      }
    }
  };
  const drawing = draft.document;
  if (drawing.sheet) update(drawing.sheet, () => ['sheet']);
  for (const [i, style] of drawing.styles.entries()) update(style, () => ['styles', i]);
  for (const kind of ['pages', 'masters'] as const) for (const [index, contents] of drawing[kind].entries()) {
    if (!rename && kind === 'pages' && affected.has(contents)) continue;
    update(contents.sheet, () => [kind, index, 'sheet']);
    for (const shape of everyShape(contents.shapes)) update(shape, () => [kind, index, ...placeIn(contents, shape.id)!]);
  }
}
