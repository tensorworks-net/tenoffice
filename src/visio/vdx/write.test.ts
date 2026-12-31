import { expect, test } from 'vitest';
import { plainText, richText } from '../../core/text/text.ts';
import { read, write } from '../files.ts';
import { paragraphProps } from '../resolve/text.ts';
import { cellsOf, drawingOf, shapeOf, viewIn } from '../testing.ts';

test('large VDX fragments retain non-ASCII labels, long shape data and supplementary characters', async () => {
  const text = 'Crème & 東京 𐐀'.repeat(1024), value = '0123456789'.repeat(4000);
  const shapes = Array.from({ length: 6 }, (_, i) => shapeOf(String(i + 1), { Comment: value }, {
    text: richText(text), sections: { Property: { rows: { Notes: { cells: { Value: { value, unit: 'STR' }, Label: { value } } } } } },
  }));
  const source = drawingOf(shapes), bytes = await write(source, 'vdx');
  expect(bytes.length).toBeGreaterThan(524288);
  const again = await read(bytes);
  expect(again.pages[0]!.shapes).toHaveLength(shapes.length);
  for (const shape of again.pages[0]!.shapes) {
    expect(plainText(shape.text!)).toEqual(text);
    expect(shape.cells['Comment']?.value).toBe(value);
    expect(shape.sections['Property']?.rows['Notes']?.cells).toMatchObject({ Label: { value }, Value: { value, unit: 'STR' } });
  }
});

test('guide alignment expressions and older character settings survive conversion (PanAndZoom)', async () => {
  const marker = [1, '_MARKER(1)'] as const, args = 'Sheet.55!PinX,Sheet.55!PinY,Sheet.55!Angle,10DL,2.65DL,Sheet.55!Angle+90DEG';
  const align = cellsOf({
    AlignLeft: marker, AlignCenter: marker, AlignRight: [11.6, `INTERSECTX(${args})`],
    AlignTop: marker, AlignMiddle: [2.65, `INTERSECTY(${args})`], AlignBottom: marker,
  });
  const sections = { Character: { rows: { 0: { cells: cellsOf({ Locale: 1033, Perpendicular: 1 }) } } } };
  const source = drawingOf([shapeOf('43', {}, { cells: align, sections })]);
  const bytes = await write(await read(await write(source)), 'vdx');
  expect(new TextDecoder().decode(bytes)).toContain('<Align><AlignLeft F="_MARKER(1)">1</AlignLeft>');
  expect((await read(bytes)).pages[0]!.shapes[0]).toMatchObject({ cells: align, sections });
});

test('sparse tab stops and an alignment overriding an inherited position survive both formats', async () => {
  const master = shapeOf('2', {}, { sections: { Tabs: { rows: { 0: { cells: cellsOf({ Position1: 1, Position4: 2, Alignment4: 0 }) } } } } });
  const own = { rows: { 0: { cells: cellsOf({ Alignment4: 3, Leader1: 0 }) } } };
  const style = { id: '6', name: 'Label', cells: {}, sections: { Tabs: { rows: { 0: { cells: cellsOf({ Position9: 3, Alignment9: 1 }) } } } } };
  const source = drawingOf([shapeOf('1', {}, { master: '7', textStyle: '6', sections: { Tabs: own } })], {
    masters: [{ id: '7', name: 'Text', sheet: { cells: {}, sections: {} }, shapes: [master] }], styles: [...drawingOf([]).styles, style],
  });
  for (const doc of [source, await read(await write(source)), await read(await write(source, 'vdx'))]) {
    expect(doc.pages[0]!.shapes[0]!.sections['Tabs']).toEqual(own);
    expect(paragraphProps(viewIn(doc, '1')).tabs).toEqual([{ at: 72, align: 'start' }, { at: 144, align: 'decimal' }, { at: 216, align: 'center' }]);
  }
});
