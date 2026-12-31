import { expect, it } from 'vitest';
import { newPage } from '../blank.ts';
import { read, write } from '../files.ts';
import { placeOf } from '../formula/parse.ts';
import { outlinesOf } from '../resolve/geometry.ts';
import { drawingOf, PLACED, rowsOf, shapeOf, viewIn } from '../testing.ts';

it('keeps a filled path closed when the last relative point refers to the first', async () => {
  const Geometry1 = rowsOf(
    ['RelMoveTo', { X: 0, Y: 1 }], ['RelLineTo', { X: 1, Y: [1, 'Geometry1.Y1'] }],
    ['RelLineTo', { X: 1, Y: [0, '1-Geometry1.Y1'] }], ['RelLineTo', { X: 0, Y: 0 }],
    ['RelLineTo', { X: [0, 'Geometry1.X1'], Y: [1, 'Geometry1.Y1'] }],
  );
  const shape = shapeOf('5', { ...PLACED, Width: 4, Height: 0.25 }, { sections: { Geometry1 } });
  const doc = drawingOf([shapeOf('1', {}, { master: '9' })], { masters: [{ ...newPage('9', 'Ethernet'), shapes: [shape] }] });
  const after = await read(await write(doc, 'vdx'));
  for (const anew of [false, true]) {
    const back = viewIn(after, '1', anew);
    expect(outlinesOf(back, 72)).toEqual(outlinesOf(viewIn(doc, '1', anew), 72));
    expect(back.number(placeOf('Y', 'Geometry1', '5'))).toBe(0.25);
    expect(back.number(placeOf('Y', 'Geometry1', '3'))).toBe(0);
  }
});

it('scales only the relative references in a formula, once per axis', async () => {
  const Geometry1 = rowsOf(
    ['MoveTo', { X: 0, Y: 0.25 }], ['RelLineTo', { X: 0.5, Y: 0.75 }],
    ['RelLineTo', { X: [0.75, 'Geometry1.Y2'], Y: [0.25, 'IF(STRSAME("Geometry1.Y2","Geometry1.Y2"),Geometry1.Y1,Geometry1.X2)'] }],
  );
  const doc = drawingOf([shapeOf('1', { ...PLACED, Width: 6, Height: 4 }, { sections: { Geometry1 } })]);
  const back = viewIn(await read(await write(doc, 'vdx')), '1', true);
  expect(back.number(placeOf('X', 'Geometry1', '3'))).toBe(4.5);
  expect(back.number(placeOf('Y', 'Geometry1', '3'))).toBe(1);
  expect(back.find(placeOf('Y', 'Geometry1', '3'))?.formula).toContain('"Geometry1.Y2"');
});

it('numbers just the points when geometry cells and extensions occur between them', async () => {
  const data = new TextEncoder().encode(`<VisioDocument xmlns="http://schemas.microsoft.com/visio/2003/core"
    xmlns:more="http://schemas.microsoft.com/office/visio/2010/extension">
    <Pages><Page ID="0"><Shapes><Shape ID="1">
      <Geom IX="0"><NoFill>1</NoFill><MoveTo><X>0</X><Y>1</Y></MoveTo>
        <NoLine>0</NoLine><LineTo><X>3</X><Y Unit="STR">5</Y></LineTo></Geom>
      <more:Geom IX="0"><more:NoQuickDrag>1</more:NoQuickDrag></more:Geom>
    </Shape></Shapes></Page></Pages></VisioDocument>`);
  const drawing = await read(data, { name: 'path.vdx' });
  for (const file of [drawing, await read(await write(drawing, 'vdx'))]) {
    expect(file.pages[0]!.shapes[0]!.sections['Geometry1']).toEqual({
      cells: { NoFill: { value: 1 }, NoLine: { value: 0 }, NoQuickDrag: { value: 1 } },
      rows: {
        1: { type: 'MoveTo', cells: { X: { value: 0 }, Y: { value: 1 } } },
        2: { type: 'LineTo', cells: { X: { value: 3 }, Y: { value: '5', unit: 'STR' } } },
      },
    });
  }
});
