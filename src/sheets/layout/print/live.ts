// What a reader of a PDF can do something with on the pages of a sheet: comments to open, and controls that can be set. For
// `pages`, whose caller brings it along.
import { describeDrawing } from '../../../core/access/describe.ts';
import { ENGLISH } from '../../../core/access/words.ts';
import type { Drawing } from '../../../core/drawing/model.ts';
import { transformRect } from '../../../core/paint/bounds.ts';
import { type FieldPlace, withFields } from '../../../core/paint/fields.ts';
import type { LiveParts } from '../../../core/paint/pages.ts';
import { type Field, invertMatrix, type Matrix, multiply, type Note, type Page, type Scene } from '../../../core/paint/scene.ts';
import { drawingTag } from '../../../core/paint/tags.ts';
import { parseXml, writeXml } from '../../../core/package/xml.ts';
import { plainText } from '../../../core/text/text.ts';
import type { CellRange } from '../../grid.ts';
import type { CellComment, Sheet, SheetDrawing, Workbook } from '../../model.ts';
import { cellName, parseCell } from '../../refs.ts';
import { withCells } from '../chart-data.ts';
import { controlEntries } from '../controls/press.ts';
import { optionsBeside } from '../controls/settings.ts';
import { checkedIn, controlState, isChosen } from '../controls/state.ts';
import { cellsFor, drawingsIn, formatterFor, paintDrawings, type PlacedDrawing } from '../drawings.ts';
import type { SheetEnvironment } from '../environment.ts';
import { rangeRect, type SheetGeometry } from '../geometry.ts';
import { looksOf } from '../look.ts';
import { checkboxRect, paintCheckbox } from '../marks.ts';
import { mergeAt } from '../merges.ts';
import { isWithin } from '../ranges.ts';
import { type AreaView, viewOf } from '../view.ts';

// Cells that are on a page, and how they got from the sheet to there.
export interface PagePart {
  readonly range: CellRange;
  readonly geometry: SheetGeometry;
  readonly transform: Matrix;
}
export type Live = (workbook: Workbook, index: number, parts: readonly PagePart[], page: Page, environment: SheetEnvironment) => Page;

export const livePage = ({ notes, fields, descriptions }: LiveParts): Live => (workbook, index, parts, page, environment) => {
  const sheet = workbook.sheets[index]!, remarks = notes ? parts.flatMap((part) => notesOn(sheet, part)) : [];
  const places = fields ? parts.flatMap((part) => [...boxesIn(workbook, index, part, environment), ...placesOn(workbook, index, part, environment)]) : [];
  const said = descriptions ? descriptionsIn(workbook, index, environment) : undefined, scene = said?.size ? described(page.scene, said) : page.scene;
  return { ...page, scene: withFields(scene, places), ...(remarks.length > 0 && { notes: remarks }) };
};

// ---- charts and diagrams ----

function descriptionsIn(workbook: Workbook, index: number, environment: SheetEnvironment): Map<string, string> {
  const context = cellsFor(workbook, index, undefined, environment), format = formatterFor(environment.locale), found = new Map<string, string>();
  const look = (drawing: Drawing): void => {
    if (drawing.type === 'group') return drawing.children.forEach(look);
    if (drawing.type !== 'chart' && drawing.type !== 'diagram') return;
    const { name, description } = describeDrawing(drawing.type === 'chart' ? { ...drawing, chart: withCells(drawing.chart, context) } : drawing, ENGLISH, format);
    found.set(drawingTag(drawing), [name, description].filter(Boolean).join('. '));
  };
  for (const { drawing } of workbook.sheets[index]!.drawings ?? []) look(drawing);
  return found;
}

const described = (scene: Scene, said: ReadonlyMap<string, string>): Scene => scene.map((item) => {
  if (item.type !== 'group') return item;
  const { tag, items } = item, alt = tag?.role === 'Figure' && !tag.alt ? said.get(tag.id ?? '') : undefined;
  return alt ? { ...item, tag: { ...tag!, alt } } : { ...item, items: described(items, said) };
});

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

// ---- cells with a box to tick ----

function boxesIn(workbook: Workbook, index: number, { range, geometry, transform }: PagePart, environment: SheetEnvironment): FieldPlace[] {
  const { grid, name, merges } = workbook.sheets[index]!, found: FieldPlace[] = [];
  let view: AreaView | undefined;
  for (const [row, column, { value }] of grid.cells(range)) {
    if (typeof value !== 'boolean') continue;
    const { look } = (view ??= viewOf(workbook, index, range, environment)).at(row, column);
    if (!look.format.checkbox) continue;
    const cell = rangeRect(geometry, mergeAt({ ...(merges && { merges }) }, row, column) ?? { top: row, bottom: row, left: column, right: column });
    found.push({
      field: { kind: 'checkbox', name: `${name} ${cellName(row, column)}`, label: cellName(row, column), checked: value, bounds: transformRect(transform, checkboxRect(cell, look)) },
      other: (_, matrix) => [{ type: 'group', items: paintCheckbox(cell, look, !value), transform: multiply(invertMatrix(matrix), transform) }],
    });
  }
  return found;
}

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
  const state = controlState(item, frame.height, looksOf(workbook, environment.fonts), cellsFor(workbook, index, geometry, environment)), { drawing } = item;
  const { drawings = [], name: title } = workbook.sheets[index]!, label = (drawing.type === 'shape' && drawing.text && plainText(drawing.text).trim()) || drawing.description || drawing.name;
  const said = { name: `${title} ${drawing.name || drawing.id}`, ...(label && { label }) };
  switch (state.settings['objectType']) {
    case 'CheckBox': return { ...said, kind: 'checkbox', checked: checkedIn(state) === 'Checked' };
    case 'Radio': return { ...said, name: `${title} choice ${drawings.indexOf(optionsBeside(item, drawings)[0]!) + 1}`, kind: 'radio', checked: isChosen(state) };
    case 'Drop': return { ...said, kind: 'choice', value: state.entries[0] ?? '', choices: controlEntries(workbook, index, item, environment).slice(0, MOST).map((text) => ({ text })) };
    default: return undefined;
  }
}

// The control with other settings, for a look at what it would be then.
function withSettings(item: SheetDrawing, settings: Readonly<Record<string, string>>): SheetDrawing {
  const root = parseXml(item.control!);
  return { ...item, control: writeXml({ ...root, attributes: { ...root.attributes, ...settings } }) };
}
