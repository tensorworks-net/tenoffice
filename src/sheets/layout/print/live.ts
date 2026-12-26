// What a reader of a PDF can do something with on the pages of a sheet: comments to open, and controls that can be set. For
// `pages`, whose caller brings it along.
import { transformRect } from '../../../core/paint/bounds.ts';
import { type FieldPlace, withFields } from '../../../core/paint/fields.ts';
import type { LiveParts } from '../../../core/paint/pages.ts';
import { type Field, invertMatrix, type Matrix, multiply, type Note, type Page } from '../../../core/paint/scene.ts';
import { parseXml, writeXml } from '../../../core/package/xml.ts';
import { plainText } from '../../../core/text/text.ts';
import type { CellRange } from '../../grid.ts';
import type { CellComment, Sheet, SheetDrawing, Workbook } from '../../model.ts';
import { parseCell } from '../../refs.ts';
import { controlState } from '../controls.ts';
import { cellsFor, drawingsIn, paintDrawings, type PlacedDrawing } from '../drawings.ts';
import type { SheetEnvironment } from '../environment.ts';
import { rangeRect, type SheetGeometry } from '../geometry.ts';
import { looksOf } from '../look.ts';
import { mergeAt } from '../merges.ts';
import { isWithin } from '../ranges.ts';

// Cells that are on a page, and how they got from the sheet to there.
export interface PagePart {
  readonly range: CellRange;
  readonly geometry: SheetGeometry;
  readonly transform: Matrix;
}
export type Live = (workbook: Workbook, index: number, parts: readonly PagePart[], page: Page, environment: SheetEnvironment) => Page;

export const livePage = ({ notes, fields }: LiveParts): Live => (workbook, index, parts, page, environment) => {
  const sheet = workbook.sheets[index]!, remarks = notes ? parts.flatMap((part) => notesOn(sheet, part)) : [];
  const places = fields ? parts.flatMap((part) => placesOn(workbook, index, part, environment)) : [];
  return { ...page, scene: withFields(page.scene, places), ...(remarks.length > 0 && { notes: remarks }) };
};

// ---- comments ----

function notesOn({ comments = [], merges }: Sheet, { range, geometry, transform }: PagePart): Note[] {
  return comments.flatMap((comment): Note[] => {
    const place = comment.parent === undefined ? parseCell(comment.cell) : undefined;
    if (!place || !isWithin(range, place.row, place.column)) return [];
    const cell = mergeAt({ ...(merges && { merges }) }, place.row, place.column) ?? { top: place.row, bottom: place.row, left: place.column, right: place.column };
    const box = transformRect(transform, rangeRect(geometry, cell)), answers = comments.filter(({ parent }) => parent === comment.id);
    const said = [wordsOf(comment), ...answers.map((answer) => `${answer.author ?? ''}: ${wordsOf(answer)}`)].join('\n\n');
    return box.width > 0 && box.height > 0 ? [{ text: said, author: comment.author, date: comment.date, x: box.x, y: box.y, on: [box] }] : [];
  });
}
const wordsOf = ({ text }: CellComment): string => plainText(text).trim();

// ---- controls ----

const MOST = 1000;                         // entries of a list to choose from

function placesOn(workbook: Workbook, index: number, { range, geometry, transform }: PagePart, environment: SheetEnvironment): FieldPlace[] {
  const sheet = workbook.sheets[index]!, area = rangeRect(geometry, range);
  return drawingsIn(sheet, geometry, area).flatMap((placed): FieldPlace[] => {
    const { frame, item } = placed, field = item.control === undefined || item.printed === false ? undefined : fieldOf(workbook, index, placed, geometry, environment);
    // One that is on two pages is on the one where it begins.
    if (!field || frame.x < area.x || frame.y < area.y || frame.x >= area.x + area.width || frame.y >= area.y + area.height) return [];
    const { checked } = field, bounds = transformRect(transform, frame);
    if (checked === undefined) return [{ field: { ...field, bounds } }];
    const items = paintDrawings(workbook, index, [{ frame, item: withSettings(item, { fmlaLink: '', checked: checked ? '' : 'Checked' }) }], geometry, environment);
    return [{ field: { ...field, bounds }, other: (_, matrix) => [{ type: 'group', items, transform: multiply(invertMatrix(matrix), transform) }] }];
  });
}

function fieldOf(workbook: Workbook, index: number, { item, frame }: PlacedDrawing, geometry: SheetGeometry, environment: SheetEnvironment): Omit<Field, 'bounds'> | undefined {
  const looks = looksOf(workbook, environment.fonts), context = cellsFor(workbook, index, geometry, environment), stateOf = (one: SheetDrawing, height: number) => controlState(one, height, looks, context);
  const { settings, linked, number, entries: [value = ''] } = stateOf(item, frame.height), { drawing } = item, { drawings = [], name: title } = workbook.sheets[index]!;
  const name = `${title} ${drawing.name || drawing.id}`, label = (drawing.type === 'shape' && drawing.text && plainText(drawing.text).trim()) || drawing.description || drawing.name;
  const said = { name, ...(label && { label }) };
  switch (settings['objectType']) {
    case 'CheckBox': return { ...said, kind: 'checkbox', checked: typeof linked === 'boolean' ? linked : settings['checked'] === 'Checked' };
    case 'Radio': {
      const group = drawings.slice(0, drawings.indexOf(item) + 1).filter((one) => one.control !== undefined && stateOf(one, 0).number === 1).length;
      return { ...said, name: `${title} choice ${group}`, kind: 'radio', checked: typeof linked === 'number' ? Math.trunc(linked) === number : settings['checked'] === 'Checked' };
    }
    case 'Drop': {
      const all = stateOf(withSettings(item, { objectType: 'List', val: '0' }), 1e6);
      return { ...said, kind: 'choice', value, choices: all.entries.slice(0, MOST).map((text) => ({ text })) };
    }
    default: return undefined;
  }
}

// The control with other settings, for a look at what it would be then.
function withSettings(item: SheetDrawing, settings: Readonly<Record<string, string>>): SheetDrawing {
  const root = parseXml(item.control!);
  return { ...item, control: writeXml({ ...root, attributes: { ...root.attributes, ...settings } }) };
}
