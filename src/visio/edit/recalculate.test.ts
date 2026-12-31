import { expect, it } from 'vitest';
import { applyAll, type Edit } from '../../core/document/op.ts';
import { fixedFonts } from '../../core/fonts/fixed-fonts.ts';
import { embedded, embedAt, paragraph, richText } from '../../core/text/text.ts';
import { newPage } from '../blank.ts';
import { read, write } from '../files.ts';
import { accessPage } from '../layout/access.ts';
import { paintPage } from '../layout/paint.ts';
import type { VisioDocument, VisioField, VisioShape } from '../model.ts';
import { fieldText } from '../resolve/pages.ts';
import { pageSheets } from '../resolve/sheets.ts';
import { cellsOf, drawingOf, PLACED, shapeOf } from '../testing.ts';
import { addPage, movePage, renamePage } from './pages.ts';
import { settled } from './settle.ts';

const done = (drawing: VisioDocument, edit: Edit<unknown>): VisioDocument => applyAll(drawing, settled(drawing, edit).ops);
const sheets = (drawing: VisioDocument, index = 0, anew = true) => pageSheets(drawing, drawing.pages[index]!, anew);
const field: VisioField = { type: 'field', field: '0', text: 'old' };
const label = (formula: string, value: string | number, format = '@'): VisioShape => shapeOf('1', PLACED, {
  text: richText([paragraph([embedded(field)])]), sections: { Field: { rows: { 0: { cells: cellsOf({ Value: [value, formula], Format: format }) } } } },
});
const shown = (drawing: VisioDocument, index: number) => (embedAt(drawing.pages[index]!.shapes[0]!.text!, 0) as VisioField).text;

it('updates values saved on other pages, including indirect readers, while leaving the old document intact', async () => {
  const start = drawingOf([], { pages: [
    { ...newPage('0', 'Source'), shapes: [shapeOf('1')] },
    { ...newPage('1', 'Step'), shapes: [shapeOf('1', { Width: [4, 'Pages[Source]!Sheet.1!Width*2'] }), shapeOf('2', { Width: [5, 'Sheet.1!Width+1'] })] },
    { ...newPage('2', 'Output'), shapes: [shapeOf('1', { Width: [10, 'Pages[Step]!Sheet.2!Width*2'] })] },
  ] });
  const after = done(start, { selection: undefined, ops: [{ path: ['pages', 0, 'shapes', 0, 'cells', 'Width'], set: { value: 3 } }] });
  const widths = (drawing: VisioDocument) => drawing.pages.flatMap((page) => page.shapes.map((shape) => shape.cells['Width']?.value));
  expect(widths(after)).toEqual([3, 6, 7, 14]);
  expect(widths(await read(await write(after)))).toEqual(widths(after));
  expect(sheets(start, 2).get('1')!.number('Width')).toBe(10);
});

it('recalculates page names, positions and counts in labels, with their saved format', () => {
  const start = drawingOf([], { pages: [
    { ...newPage('0', 'First'), shapes: [label('PAGENAME()', 'First')] },
    { ...newPage('1', 'Next'), shapes: [label('PAGENUMBER()', 2, '000')] },
    { ...newPage('2', 'End'), shapes: [label('PAGECOUNT()', 3, '000')] },
  ] });
  const renamed = done(start, renamePage(start, undefined, 0, 'Renamed')), moved = done(renamed, movePage(renamed, undefined, 1, 0));
  const added = done(moved, addPage(moved, undefined)), background = done(added, addPage(added, undefined, { background: true }));
  expect([shown(renamed, 0), shown(moved, 0), shown(added, 2), shown(background, 2)]).toEqual(['Renamed', '001', '004', '004']);
});

it('shows the foreground page in a background label, including universal names and compound fields', () => {
  const front = { ...newPage('0', 'Carte'), universalName: 'Map', behind: '1' };
  const back = { ...newPage('1', 'Back'), background: true as const, shapes: [
    label('PAGENAME(750)', 'Back'), { ...label('PAGENUMBER()&" of "&PAGECOUNT()', '0 of 2'), id: '2' },
    { ...label('PAGENUMBER()', 0, '000'), id: '3' },
  ] };
  const doc = drawingOf([], { pages: [front, back, newPage('2', 'Later')] });
  expect(sheets(doc, 1, false).shapes.map((view) => fieldText(view, field, front))).toEqual(['Map', '1 of 2', '001']);
});

it('keeps visible and accessible page counts current when a page was added by another editor', () => {
  const page = { ...newPage('0', 'First'), shapes: [label('PAGECOUNT()', 1)] }, doc = drawingOf([], { pages: [page] });
  const after = { ...doc, pages: [page, newPage('1', 'Next')] }, environment = { fonts: fixedFonts() };
  const scene = paintPage(doc, page, environment), tree = accessPage(doc, page, environment);
  expect(paintPage(after, page, environment)).not.toEqual(scene);
  expect(accessPage(after, page, environment)).not.toEqual(tree);
  expect(paintPage(doc, page, environment)).toEqual(scene);
});

it('a missing reference becomes live when its target is added, including a localized page name', () => {
  const source = { ...newPage('1', 'Carte'), universalName: 'Map', shapes: [shapeOf('1', { Width: 8 })] };
  const doc = drawingOf([shapeOf('1', { Width: [0, 'Pages[Carte]!Sheet.1!Width'] })]);
  expect(sheets(doc).get('1')!.number('Width')).toBe(0);
  expect(sheets({ ...doc, pages: [...doc.pages, source] }).get('1')!.number('Width')).toBe(8);
});

it('a nested shape changes its inherited values when its enclosing group changes master', () => {
  const master = (id: string, width: number) => ({ ...newPage(id, 'Master ' + id), shapes: [
    shapeOf('5', {}, { type: 'group', shapes: [shapeOf('6', { Width: width })] }),
  ] });
  const first = shapeOf('1', {}, { master: '7', type: 'group', shapes: [shapeOf('2', {}, { masterShape: '6' })] });
  const before = drawingOf([first], { masters: [master('7', 1), master('8', 3)] });
  expect(sheets(before).get('2')!.number('Width')).toBe(1);
  const after = { ...before, pages: [{ ...before.pages[0]!, shapes: [{ ...first, master: '8' }] }] };
  expect(sheets(after).get('2')!.number('Width')).toBe(3);
});

it('a lazy read of an inherited formula does not change an earlier document version', () => {
  const master = { ...newPage('4', 'Group'), shapes: [shapeOf('5', PLACED, { type: 'group', shapes: [shapeOf('6', { Width: [2, 'Sheet.5!Width'] })] })] };
  const group = shapeOf('1', { Width: 2 }, { type: 'group', master: '4' });
  const before = drawingOf([group], { masters: [master] }), past = sheets(before, 0, false);
  const after = { ...before, pages: [{ ...before.pages[0]!, shapes: [{ ...group, cells: cellsOf({ Width: 8 }) }] }] };
  expect(sheets(after, 0, false).get('1.6')!.number('Width')).toBe(8);
  expect(past.get('1.6')!.number('Width')).toBe(2);
});

it('updates a local reference when a previously missing shape appears', () => {
  const reader = shapeOf('2', { Width: [3, 'Sheet.1!Width'] }), before = drawingOf([reader]);
  expect(sheets(before).get('2')!.number('Width')).toBe(3);
  const after = { ...before, pages: [{ ...before.pages[0]!, shapes: [reader, shapeOf('1')] }] };
  expect(sheets(after).get('2')!.number('Width')).toBe(2);
});

it('keeps circular page references bounded even when looking up both ends after a change', () => {
  const start = drawingOf([], { pages: [
    { ...newPage('0', 'Left'), shapes: [shapeOf('1', { Width: [2, 'Pages[Right]!Sheet.1!Width'] })] },
    { ...newPage('1', 'Right'), shapes: [shapeOf('1', { Width: [2, 'Pages[Left]!Sheet.1!Width'] })] },
  ] });
  sheets(start);
  const next = { ...start, pages: [...start.pages, newPage('2', 'Other')] };
  expect(sheets(next, 1).get('1')!.number('Width')).toBe(2);
  expect(sheets(next, 0).get('1')!.number('Width')).toBe(2);
});
