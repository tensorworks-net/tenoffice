import { expect, it } from 'vitest';
import { applyAll, type Edit } from '../../core/document/op.ts';
import { fixedFonts } from '../../core/fonts/fixed-fonts.ts';
import { embedded, embedAt, paragraph, richText, run } from '../../core/text/text.ts';
import { newPage } from '../blank.ts';
import { read, write } from '../files.ts';
import { accessPage } from '../layout/access.ts';
import { paintPage } from '../layout/paint.ts';
import type { VisioDocument, VisioField, VisioShape } from '../model.ts';
import { fieldText } from '../resolve/pages.ts';
import { pageSheets } from '../resolve/sheets.ts';
import { cellsOf, drawingOf, PLACED, shapeOf } from '../testing.ts';
import { cellNamed, setCell } from './cells.ts';
import { addPage, movePage, renamePage } from './pages.ts';
import { settled } from './settle.ts';

const done = (drawing: VisioDocument, edit: Edit<unknown>): VisioDocument => applyAll(drawing, settled(drawing, edit).ops);
const sheets = (drawing: VisioDocument, index = 0, anew = true) => pageSheets(drawing, drawing.pages[index]!, anew);
const field: VisioField = { type: 'field', field: '0', text: 'old' };
const label = (formula: string, value: string | number, format = '@'): VisioShape => shapeOf('1', PLACED, {
  text: richText([paragraph([embedded(field)])]), sections: { Field: { rows: { 0: { cells: cellsOf({ Value: [value, formula], Format: format }) } } } },
});
const shown = (drawing: VisioDocument, index: number) => (embedAt(drawing.pages[index]!.shapes[0]!.text!, 0) as VisioField).text;

it('keeps square units after a dependent dimension is edited and the drawing is reopened', async () => {
  const area = shapeOf('1', {}, { cells: { Width: { value: 12, unit: 'FT' }, Height: { value: 36, unit: 'FT' } },
    sections: { User: { rows: { Area: { cells: { Value: { value: 432, unit: 'FT^2', formula: 'Width*Height' } } } } } } });
  const before = drawingOf([area]), after = done(before, setCell(before, undefined, ['pages', 0, 'shapes', 0], 'Width', 24));
  for (const doc of [after, await read(await write(after, 'vdx')), await read(await write(after, 'vsdx'))]) {
    const view = sheets(doc).get('1')!, cell = cellNamed('User.Area');
    expect(view.find(cell)?.cell).toMatchObject({ value: 864, unit: 'FT^2', formula: 'Width*Height' });
    expect(view.number(cell)).toBe(864);
  }
});

it('reads the rounded floor area from its displayed label as in tdf#163170', async () => {
  const space = shapeOf('1', {}, { sections: {
    User: { rows: {
      Area: { cells: cellsOf({ Value: 144 }) },
      Label: { cells: cellsOf({ Value: ['1 sq. ft.', 'FORMATEX(User.Area,"0 uu","sq in","sq ft")'] }) },
    } },
    Property: { rows: { Area: { cells: { Value: { value: 144, unit: 'FT^2', formula: 'GUARD(IF(STRSAME(User.Label,""),0,User.Label)*1)' } } } } },
  } });
  const before = drawingOf([space]), after = done(before, setCell(before, undefined, ['pages', 0, 'shapes', 0], 'User.Area', 22152));
  for (const doc of [after, await read(await write(after, 'vdx')), await read(await write(after, 'vsdx'))]) {
    const view = sheets(doc).get('1')!, area = cellNamed('Prop.Area');
    expect(view.string(cellNamed('User.Label'))).toBe('154 sq. ft.');
    expect(view.read(area, false)).toBe(22176);
    expect(view.find(area)?.cell).toMatchObject({ value: 22176, unit: 'FT^2' });
  }
});

it('changes fonts selected by name and preserves the result in both Visio XML formats', async () => {
  const first = shapeOf('1', { ...PLACED, Other: [9, 'FONTTOID("Arial")'] }, { sections: {
    User: { rows: { Face: { cells: cellsOf({ Value: 'Calibri' }) } } },
    Character: { rows: { 0: { cells: cellsOf({ Font: ['Calibri', 'FONT(User.Face)'], AsianFont: ['Calibri', 'FONTTOID(User.Face)'] }) } } },
  } });
  const before = drawingOf([first]), after = done(before, setCell(before, undefined, ['pages', 0, 'shapes', 0], 'User.Face', 'Arial'));
  for (const file of [after, await read(await write(after)), await read(await write(after, 'vdx'))]) {
    const view = sheets(file, 0, false).get('1')!;
    expect(view.string(cellNamed('Char.Font[1]'))).toBe('Arial');
    expect(view.string(cellNamed('Char.AsianFont[1]'))).toBe('Arial');
  }
  expect(sheets(after).get('1')!.value('Other')).toBe(9);
});

it('changes the units of a dimension even when the length stays the same, including a field on another shape', async () => {
  const first = shapeOf('1', PLACED, {
    text: richText([paragraph([embedded(field)])]),
    sections: {
      Property: { rows: { Choice: { cells: cellsOf({ Value: 0 }) } } },
      User: { rows: {
        Base: { cells: { Value: { value: 0, unit: 'F_I', formula: 'INDEX(Prop.Choice,"0FT 0IN;0 MM;0 CM;0 M")' } } },
        Length: { cells: { Value: { value: 2, unit: 'F_I', formula: 'User.Base+Width' } } },
        Label: { cells: cellsOf({ Value: ['old', 'FORMAT(User.Length,"0.00u")'] }) },
        Name: { cells: { Value: { unit: 'STR', value: '0 MM', formula: '"0 MM"' } } },
      } },
      Field: { rows: { 0: { cells: { Value: { value: '2in.', unit: 'STR', formula: 'GUARD(IF(Prop.Choice=0,FORMAT(2IN,"0u"),User.Length))' }, Format: { value: '0.00u' } } } } },
    },
  });
  let drawing = drawingOf([first, { ...label('Sheet.1!User.Length', 2, '0.00u'), id: '2' }]);
  for (const [choice, unit, text] of [[1, 'MM', '50.80mm'], [2, 'CM', '5.08cm'], [3, 'M', '0.05m']] as const) {
    drawing = done(drawing, setCell(drawing, undefined, ['pages', 0, 'shapes', 0], 'Prop.Choice', choice));
    for (const file of [drawing, await read(await write(drawing)), await read(await write(drawing, 'vdx'))]) {
      const view = sheets(file, 0, false).get('1')!;
      expect(view.find(cellNamed('User.Base'))?.cell).toMatchObject({ value: 0, unit });
      expect(view.find(cellNamed('User.Length'))?.cell).toMatchObject({ value: 2, unit });
      expect(view.string(cellNamed('User.Label'))).toBe(text);
      expect(view.value(cellNamed('User.Name'))).toBe('0 MM');
      expect(file.pages[0]!.shapes.map((shape) => (embedAt(shape.text!, 0) as VisioField).text)).toEqual([text, text]);
    }
  }
  drawing = done(drawing, setCell(drawing, undefined, ['pages', 0, 'shapes', 0], 'Prop.Choice', 0));
  expect(shown(drawing, 0)).toBe('2in.');
});

it('formulas and connected line labels read the fields of each instance of a stencil', async () => {
  const shape = label('Width', 2, '0'), master = { ...newPage('9', 'Tag'), shapes: [shape] };
  const copy = shapeOf('1', { ...PLACED, Width: 7 }, { master: '9' });
  const reader = shapeOf('2', { ...PLACED, PinX: 5, Width: [9, 'EVALTEXT(Sheet.1!TheText)'] }, {
    name: 'End', sections: { User: { rows: {
      NameRead: { cells: cellsOf({ Value: ['wrong', 'SHAPETEXT(Sheet.1!TheText)'] }) },
      Raw: { cells: cellsOf({ Value: ['wrong', 'SHAPETEXT(Sheet.1!TheText,2)'] }) },
    } } },
  });
  const page = { ...newPage('1', 'Test'), shapes: [copy, reader, shapeOf('3', { BeginX: 1, EndX: 2 })],
    connects: [{ from: '3', fromPart: 9, to: '1' }, { from: '3', fromPart: 12, to: '2' }] };
  const before = drawingOf([], { masters: [master], pages: [page] });
  expect(sheets(before).get('2')!.number('Width')).toBe(7);
  const after = done(before, setCell(before, undefined, ['pages', 0, 'shapes', 0], 'Width', 12));
  for (const doc of [after, await read(await write(after)), await read(await write(after, 'vdx'))]) {
    const view = sheets(doc).get('2')!;
    expect(view.number('Width')).toBe(12);
    expect(view.string(cellNamed('User.NameRead'))).toBe('12');
    expect(view.string(cellNamed('User.Raw'))).toBe('\x1e');
    expect(accessPage(doc, doc.pages[0]!, { fonts: fixedFonts() }).children?.[2]?.name).toMatch(/12.*End/);
  }
});

it('SHAPETEXT can include discretionary hyphens and still use the field on a recursive page label', () => {
  const shape = label('IF(PAGENUMBER(),SHAPETEXT(TheText),"" )', 'old');
  const copy = { ...shape, cells: cellsOf({ NameRead: ['old', 'SHAPETEXT(TheText)'], WithHyphen: ['old', 'SHAPETEXT(TheText,1)'] }),
    text: richText([paragraph([run('la\u00adbel '), embedded(field)])]) };
  const view = sheets(drawingOf([copy])).get('1')!;
  expect(view.string('NameRead')).toMatch(/^label /);
  expect(view.string('WithHyphen')).toMatch(/^la\u00adbel /);
});

it('updates a field when only its precision changes', () => {
  const drawing = drawingOf([shapeOf('1', { ...PLACED, Precise: 0 }, { text: richText([paragraph([embedded(field)])]), sections: {
    Field: { rows: { 0: { cells: cellsOf({ Value: [2, 'Width'], Format: ['0', 'IF(Precise,"0.00","0")'] }) } } },
  } })]);
  const after = done(drawing, setCell(drawing, undefined, ['pages', 0, 'shapes', 0], 'Precise', 1));
  expect(shown(after, 0)).toBe('2.00');
  const plain = done(after, setCell(after, undefined, ['pages', 0, 'shapes', 0], 'Fields.Format[1]', '0.0'));
  expect(shown(plain, 0)).toBe('2.0');
  const changed = done(plain, setCell(plain, undefined, ['pages', 0, 'shapes', 0], 'Fields.Value[1]', 3));
  expect(shown(changed, 0)).toBe('3.0');
});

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

it('reads the target of a page link without resolving its drawing, and still follows renaming and reordering', () => {
  const list = { ...newPage('0', 'Directory'), shapes: [
    label('Pages[Map]!ThePage!PAGENAME()', 'Carte'),
    { ...label('Pages[Map]!ThePage!PAGENUMBER()', 2, '000'), id: '2' },
  ] };
  const target = { ...newPage('1', 'Carte'), universalName: 'Map', shapes: [shapeOf('1')] };
  const start = drawingOf([], { pages: [list, target] }), links = sheets(start);
  expect(links.get('1')!.string({ key: 'Field.0.Value', section: 'Field', row: '0', cell: 'Value' })).toBe('Carte');
  expect(links.common.pages.has(target)).toBe(false);
  const edited = done(start, { selection: undefined, ops: [{ path: ['pages', 1, 'shapes', 0, 'cells', 'Width'], set: { value: 10 } }] });
  expect(sheets(edited).get('1')!.identity).toBe(links.get('1')!.identity);
  const renamed = done(edited, renamePage(edited, undefined, 1, 'Plan'));
  const moved = done(renamed, movePage(renamed, undefined, 1, 0));
  expect(shown(renamed, 0)).toBe('Plan');
  expect((embedAt(moved.pages[1]!.shapes[1]!.text!, 0) as VisioField).text).toBe('001');
});

it('a formula that also reads content of a named page updates when its name has not changed', () => {
  const start = drawingOf([], { pages: [
    { ...newPage('0', 'Label'), shapes: [label('Pages[Map]!ThePage!PAGENAME()&Pages[Map]!Sheet.1!Width', 'Map2')] },
    { ...newPage('1', 'Map'), shapes: [shapeOf('1')] },
  ] });
  const edited = done(start, { selection: undefined, ops: [{ path: ['pages', 1, 'shapes', 0, 'cells', 'Width'], set: { value: 3 } }] });
  expect(shown(edited, 0)).toBe('Map3');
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

it('recalculates direct and nested copies, named master references and their readers when a master changes', () => {
  const small = { ...newPage('7', 'Part'), shapes: [shapeOf('5', { Width: 2, Height: [4, 'Width*2'] })] };
  const nested = { ...newPage('8', 'Assembly'), shapes: [shapeOf('6', {}, { master: '7' })] };
  const first = { ...newPage('0', 'Copies'), shapes: [
    shapeOf('1', {}, { master: '8' }), shapeOf('2', { Height: [5, 'Sheet.1!Height+1'] }),
    shapeOf('3', {}, { type: 'group', shapes: [shapeOf('4', {}, { master: '7' })] }),
  ] };
  const named = { ...newPage('1', 'By name'), shapes: [shapeOf('1', { Width: [2, 'Masters[Part]!Sheet.5!Width'], Height: [5, 'Pages[Copies]!Sheet.2!Height'] })] };
  const before = drawingOf([], { masters: [small, nested], pages: [first, named] }), past = sheets(before);
  expect(past.get('1')!.number('Height')).toBe(4);
  const after = done(before, { selection: undefined, ops: [{ path: ['masters', 0, 'shapes', 0, 'cells', 'Width'], set: { value: 6 } }] });
  const now = sheets(after, 0, false), other = sheets(after, 1, false).get('1')!;
  expect(['1', '2', '4'].map((id) => now.get(id)!.number('Height'))).toEqual([12, 13, 12]);
  expect([other.number('Width'), other.number('Height')]).toEqual([6, 13]);
  expect(past.get('1')!.number('Height')).toBe(4);
  expect(sheets({ ...after, masters: [after.masters[1]!] }).get('1')!.value('Width')).toBeUndefined();
});

it('keeps the values of readers of unchanged cells, and follows indirect changes and deletions', () => {
  const start = drawingOf([
    shapeOf('1', { Width: [3, 'ThePage!PageWidth'], Height: [1, 'ThePage!PageHeight'] }),
    shapeOf('2', { Width: [6, 'Sheet.1!Width*2'] }),
    shapeOf('3', { Height: [2, 'Sheet.1!Height*2'] }),
  ]);
  const page = start.pages[0]!, withSize = (width: number, height: number) => ({ ...start, pages: [{ ...page, sheet: { cells: cellsOf({ PageWidth: width, PageHeight: height }), sections: {} } }] });
  const before = sheets(withSize(3, 1)), wider = sheets(withSize(4, 1)), taller = sheets(withSize(4, 3));
  expect(wider.get('3')!.identity).toBe(before.get('3')!.identity);
  expect(taller.get('2')!.identity).toBe(wider.get('2')!.identity);
  expect([before, wider, taller].map((set) => [set.get('2')!.number('Width'), set.get('3')!.number('Height')])).toEqual([[6, 2], [8, 2], [8, 6]]);
  const removed = sheets({ ...start, pages: [{ ...page, shapes: page.shapes.slice(1) }] });
  expect(removed.get('2')!.number('Width')).toBe(6);
  expect(removed.get('3')!.number('Height')).toBe(2);
});

it('a formula shared across different sections has a separate address in each', () => {
  const section = { rows: { 0: { cells: cellsOf({ Value: [2, 'Width'] }) } } };
  const start = drawingOf([shapeOf('1', PLACED, { sections: { Property: section, User: section } })]);
  const after = done(start, { selection: undefined, ops: [{ path: ['pages', 0, 'shapes', 0, 'cells', 'Width'], set: { value: 5 } }] });
  expect(Object.values(after.pages[0]!.shapes[0]!.sections).map((one) => one.rows[0]!.cells.Value!.value)).toEqual([5, 5]);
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
