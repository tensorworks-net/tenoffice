import { expect, test } from 'vitest';
import { toBase64 } from '../../core/base64.ts';
import { plainText, richText } from '../../core/text/text.ts';
import { besideShape } from '../xls/write/newer.ts';
import { xlsx } from '../xlsx/index.ts';
import { readHtml } from './index.ts';

const anchor = { from: { cell: 'B3', dx: 21, dy: 11 }, to: { cell: 'E7', dx: 15, dy: 1 } };
const rectangle = {
  type: 'shape', id: '2', name: 'First rectangle', description: 'Description', geometry: { preset: 'rect' },
  frame: { x: 69, y: 41, width: 138, height: 50 }, text: richText('Quarterly plans'),
} as const;
const image = 'data:image/gif;base64,R0lGODlhAQABAAAAACw=';
const preview = (ids: string) => `<![if !vml]><span style="mso-ignore:vglayout;margin-left:12px;margin-top:8px">
  <img width=44 height=20 src="${image}" v:shapes="${ids}"></span><![endif]>`;

test('an Excel web archive embeds an editable shape beside its picture, over the cell with the data', async () => {
  const data = toBase64(besideShape(rectangle, anchor, {})!).replace(/.{64}/g, '$&\n');
  const book = readHtml(`<table><tr><td>one</td></tr><tr><td>two</td></tr>
    <tr style="height:15pt"><td></td><td><!--[if gte vml 1]><v:shape id="First_x0020_rectangle" o:gfxdata="${data}">
    <v:imagedata src="image001.png"/></v:shape><![endif]-->${preview('First_x0020_rectangle')}
    <span style="mso-ignore:vglayout2"><table><tr><td>covered</td></tr></table></span></td></tr>
    <tr><td>next row</td></tr></table>`);
  expect(Object.keys(book.media)).toEqual([]);
  for (const { sheets: [sheet] } of [book, await xlsx.read!(await xlsx.write!(book))]) {
    expect(sheet!.drawings).toMatchObject([{ anchor, drawing: {
      type: 'shape', name: rectangle.name, description: 'Description', geometry: { preset: 'rect' },
    } }]);
    const shape = sheet!.drawings![0]!.drawing;
    expect(shape.type === 'shape' && plainText(shape.text!)).toBe('Quarterly plans');
    expect(sheet!.grid.cell(2, 1)?.value).toBe('covered');
    expect(sheet!.grid.cell(3, 0)?.value).toBe('next row');
    expect(sheet!.grid.row(2)?.height).toBe(15);
  }
});

test('a resized Excel group uses the original coordinates of its DrawingML members', () => {
  const data = toBase64(besideShape(rectangle, 'group', {})!);
  const { sheets: [sheet] } = readHtml(`<table><col span=10 style="mso-width-alt:2340"><tr><td></td><td><!--[if gte vml 1]>
    <v:group id="Real_x0020_group" style="position:absolute;margin-left:104.25pt;width:276pt;height:100pt"
      coordorigin="8763,5207" coordsize="17526,6350">
      <o:lock/><v:shape id="First" o:gfxdata="${data}" style="left:8758;top:5212;width:17522;height:6351"/>
    </v:group><![endif]-->${preview('Real_x0020_group First')}</td></tr></table>`);
  expect(sheet!.drawings).toMatchObject([{
    anchor: { from: { cell: 'D1', dx: 8.25, dy: 0 }, to: { cell: 'I7', dx: 44.25, dy: 10 } },
    drawing: { type: 'group', name: 'Real group', inner: rectangle.frame, children: [{ type: 'shape', frame: rectangle.frame }] },
  }]);
});

test('old VML shapes keep their text and a damaged embedded drawing keeps its preview without moving cells', () => {
  const book = readHtml(`<table><tr><td><v:rect id="Legacy" style="margin-left:3pt;width:40pt;height:19pt">
    <v:textbox><div>Notes</div></v:textbox></v:rect>
    <v:shape id="Broken" o:gfxdata="invalid" style="width:20pt;height:10pt">
    <v:imagedata src="missing.png"/></v:shape>${preview('Broken')}here</td></tr><tr><td>below</td></tr></table>`);
  const sheet = book.sheets[0]!;
  expect(sheet.drawings).toMatchObject([
    { anchor: { from: { cell: 'A1', dx: 3 }, width: 40, height: 19 }, drawing: { type: 'shape', name: 'Legacy' } },
    { anchor: { from: { cell: 'A1', dx: 9, dy: 6 }, width: 33, height: 15 }, drawing: { type: 'picture' } },
  ]);
  const shape = sheet.drawings![0]!.drawing;
  expect(shape.type === 'shape' && plainText(shape.text!)).toBe('Notes');
  expect(sheet.grid.cell(0, 0)?.value).toBe('here');
  expect(sheet.grid.cell(1, 0)?.value).toBe('below');
  expect(Object.keys(book.media)).toHaveLength(1);
});
