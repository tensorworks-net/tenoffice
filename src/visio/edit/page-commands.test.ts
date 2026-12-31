import { expect, test } from 'vitest';
import { applyAll, type Edit } from '../../core/document/op.ts';
import { newPage } from '../blank.ts';
import { read, write } from '../files.ts';
import type { VisioDocument } from '../model.ts';
import { sizeOf } from '../resolve/pages.ts';
import { cellsOf, drawingOf, PLACED, shapeOf, viewIn } from '../testing.ts';
import { addPage, cellNamed, deletePages, editDrawing, fitPage, frameOf, growPage, growsByItself, linksOf, renamePage, setPageColor, setPageLook, settled, viewAt } from './index.ts';

const done = (drawing: VisioDocument, change: Edit<unknown>) => applyAll(drawing, settled(drawing, change).ops);
const sheet = (drawing: VisioDocument) => viewAt(drawing, ['pages', 0])!;
const width = cellNamed('PageWidth'), target = cellNamed('User.Target');
function source(formula: string, height?: string): VisioDocument {
  const page = newPage('0', 'First'), shape = shapeOf('1', {
    ...PLACED, Width: 3, Height: 2, PinX: 2.5, PinY: 2, LocPinX: 1.5, LocPinY: 1, LineWeight: 0.75 / 72, LinePattern: 1,
  }, { sections: { User: { rows: { Follow: { cells: cellsOf({ Value: [18, 'ThePage!PageWidth*2'] }) } } } } });
  return drawingOf([], { pages: [{ ...page, shapes: [shape], sheet: {
    ...page.sheet, cells: { ...page.sheet.cells, ...cellsOf({ PageWidth: [9, formula], PageHeight: height ? [11, height] : 11, DrawingSizeType: 0 }) },
    sections: { User: { rows: { Target: { cells: cellsOf({ Value: 9 }) } } } },
  } }] });
}

test('fit includes the outline and print margins and redirects a page dimension to its user row', async () => {
  const before = source('SETATREF(User.Target)'), after = done(before, fitPage(before, undefined, 0));
  for (const drawing of [after, await read(await write(after)), await read(await write(after, 'vdx'))]) {
    const page = sheet(drawing), view = viewIn(drawing, '1'), size = sizeOf(drawing, drawing.pages[0]!);
    expect(page.find(width)?.formula).toBe('SETATREF(User.Target)');
    expect(page.number(target)).toBeCloseTo(252.75 / 72);
    expect(view.number(cellNamed('User.Follow'))).toBeCloseTo(505.5 / 72);
    expect(size.width).toBeCloseTo(252.75);
    expect(size.height).toBeCloseTo(180.75);
    expect(frameOf(view, size).x).toBeCloseTo(18.375);
    expect(frameOf(view, size).y).toBeCloseTo(18.375);
    expect(page.number('DrawingSizeType')).toBe(1);
    expect(page.number('DrawingResizeType')).toBe(2);
    expect(growsByItself(drawing, 0)).toBe(false);
  }
});

test('a guarded width stops a paired size assignment but still lets the other dimension fit', () => {
  const before = source('GUARD(9IN)');
  expect(setPageLook(before, undefined, 0, { width: 864, height: 504 }).ops).toEqual([]);
  const fitted = sheet(done(before, fitPage(before, undefined, 0)));
  expect(fitted.number('PageWidth')).toBe(9);
  expect(fitted.find(width)?.formula).toBe('GUARD(9IN)');
  expect(fitted.number('PageHeight')).toBeCloseTo(180.75 / 72);
  const branch = source('IF(TRUE,GUARD(9IN),3IN)'), changed = sheet(done(branch, setPageLook(branch, undefined, 0, { width: 864, height: 504 })));
  expect([changed.number('PageWidth'), changed.number('PageHeight'), changed.number('DrawingSizeType')]).toEqual([12, 7, 0]);
});

test('the constrained page height controls the distance from the top and the background receives resolved dimensions', () => {
  const initial = source('SETATREF(User.Target)', 'BOUND(11IN,0,FALSE,1IN,12IN)');
  const start = done(initial, setPageColor(initial, undefined, 0, { rgb: 'F1F1F1' }));
  const before = frameOf(viewIn(start, '1'), sizeOf(start, start.pages[0]!));
  const after = done(start, setPageLook(start, undefined, 0, { width: 864, height: 1008 })), paper = sizeOf(after, after.pages[0]!);
  expect(paper.height).toBeCloseTo(864);
  expect(paper.width).toBeCloseTo(864);
  expect(frameOf(viewIn(after, '1'), paper).y).toBeCloseTo(before.y);
  expect(sizeOf(after, after.pages[1]!)).toEqual(paper);
  expect(after.pages[1]!.sheet.cells['PageWidth']?.formula).toBeUndefined();
});

test('a protected page cannot shift shapes by tiles it did not gain', () => {
  const initial = source('GUARD(9IN)'), first = initial.pages[0]!, drawing = { ...initial, pages: [{ ...first, shapes: [shapeOf('1', { ...PLACED, PinX: -10 })] }] };
  expect(growPage(drawing, undefined, 0)).toMatchObject({ ops: [], by: [0, 0] });
});

function linkedPages(): VisioDocument {
  const link = (value: string, address = '') => ({ cells: cellsOf({ Address: address, SubAddress: value }) });
  const nested = shapeOf('3', PLACED, { sections: {
    User: { rows: {
      Uncached: { cells: { Value: { formula: 'Pages[Page-1]!ThePage!PageWidth*2' } } },
      Width: { cells: cellsOf({ Value: [8.5, 'Pages[Page-1]!ThePage!PageWidth'] }) },
      Page: { cells: cellsOf({ Value: ['Page-1', 'Pages["Page-1"]!ThePage!PAGENAME()'] }) },
      Label: { cells: cellsOf({ Value: ['Pages[Page-1]!ThePage!PageWidth', '"Pages[Page-1]!ThePage!PageWidth"'] }) },
    } },
    Hyperlink: { rows: { Map: link('Page-1'), Shape: link('Page-1/Sea'), Other: link('Page-1', 'https://example.org/other.vsdx') } },
  } });
  return drawingOf([], { pages: [newPage('0', 'Page-1', 612, 792), {
    ...newPage('4', 'Page-2'), shapes: [shapeOf('2', PLACED, { type: 'group', shapes: [nested] })],
  }] });
}
const linked = (drawing: VisioDocument) => viewAt(drawing, ['pages', drawing.pages.length - 1, 'shapes', 0, 'shapes', 0])!;

test('a default page receives its universal name on the first rename and only local links change on the second', async () => {
  const start = linkedPages(), renamed = done(start, renamePage(start, undefined, 0, 'Renamed & Page'));
  for (const type of ['vsdx', 'vdx'] as const) {
    const first = await read(await write(renamed, type)), second = done(first, renamePage(first, undefined, 0, 'Second rename'));
    for (const drawing of [first, await read(await write(second, type))]) {
      const page = drawing.pages[0]!, view = linked(drawing);
      expect(page.universalName ?? page.name).toBe('Renamed & Page');
      expect(view.find(cellNamed('User.Width'))?.formula).toBe('Pages[Renamed & Page]!ThePage!PageWidth');
      expect(view.find(cellNamed('User.Page'))?.formula).toBe('Pages["Renamed & Page"]!ThePage!PAGENAME()');
      expect(view.string(cellNamed('User.Page'))).toBe(page.name);
      expect(view.find(cellNamed('User.Label'))?.formula).toBe('"Pages[Page-1]!ThePage!PageWidth"');
      expect(linksOf(view).map((link) => link.page)).toEqual([page.name, page.name + '/Sea', 'Page-1']);
    }
  }
  const quoted = done(start, renamePage(start, undefined, 0, "Harbor's ] chart"));
  expect(linked(quoted).find(cellNamed('User.Width'))?.formula).toBe("Pages['Harbor''s ] chart']!ThePage!PageWidth");
  expect(linked(quoted).string(cellNamed('User.Page'))).toBe("Harbor's ] chart");
});

test('removing a page preserves the last value of a cross-page reference and the original link text, and undo restores both', async () => {
  const editor = editDrawing(linkedPages()), before = editor.document;
  editor.apply(settled(before, deletePages(before, undefined, [0])).ops);
  const after = editor.document;
  for (const drawing of [after, await read(await write(after)), await read(await write(after, 'vdx'))]) {
    expect(drawing.pages.map(({ id }) => id)).toEqual(['4']);
    expect(drawing.settings?.topPage).not.toBe('0');
    expect(linked(drawing).number(cellNamed('User.Width'))).toBe(8.5);
    expect(linked(drawing).number(cellNamed('User.Uncached'))).toBe(17);
    expect(linked(drawing).find(cellNamed('User.Width'))?.formula).toBeUndefined();
    expect(linksOf(linked(drawing))[0]?.page).toBe('Page-1');
  }
  editor.undo();
  expect(editor.document).toEqual(before);
});


test('inserted pages keep the neighboring drawing scale and resolve page dimensions that depended on shapes or user rows', async () => {
  const original = source('SETATREF(User.Target)'), front = original.pages[0]!;
  const scaled = { ...front, sheet: { ...front.sheet, cells: { ...front.sheet.cells, DrawingScale: { value: 2, unit: 'IN' } } } };
  const drawing = { ...original, pages: [scaled, { ...newPage('4', 'Back'), background: true as const }] };
  const made = addPage(drawing, undefined, { name: 'Inserted & Page' }), after = done(drawing, made);
  expect(made.index).toBe(1);
  for (const file of [after, await read(await write(after)), await read(await write(after, 'vdx'))]) {
    const inserted = file.pages[1]!;
    expect(inserted.shapes).toEqual([]);
    expect(inserted.name).toBe('Inserted & Page');
    expect(inserted.sheet.cells['PageWidth']).toEqual({ value: 9 });
    expect(sizeOf(file, inserted)).toEqual({ width: 324, height: 396, scale: 36 });
  }
  const wider = done(drawing, addPage(drawing, undefined, { at: 1, width: 612 }));
  expect(sizeOf(wider, wider.pages[1]!)).toEqual({ width: 612, height: 396, scale: 36 });
});
