import { expect, test } from 'vitest';
import { Package } from '../../core/package/opc.ts';
import { child, elements } from '../../core/package/xml.ts';
import { richText } from '../../core/text/text.ts';
import { createWorkbook } from '../create.ts';
import type { SheetDrawing, Workbook } from '../model.ts';
import { xlsb } from '../xlsb/index.ts';
import { xlsx } from './index.ts';

const url = 'https://example.invalid/missing.ods', preview = Uint8Array.of(7, 8, 9);
const frame = { x: 24, y: 18, width: 90, height: 42 };
const linked: SheetDrawing = { anchor: frame, drawing: { type: 'object', id: 'a', name: 'Budget', url } };
const embedded: SheetDrawing = {
  anchor: { from: { cell: 'D4', dx: 0, dy: 0 }, to: { cell: 'G6', dx: 1.5, dy: 0 } },
  drawing: { type: 'object', id: 'b', program: 'Package', icon: true, data: 'data.bin', image: { type: 'image', media: 'preview.emf' } },
};
const sample = () => createWorkbook({
  sheets: [{ name: 'Test', drawings: [linked, embedded], comments: [{ id: 'note1', cell: 'A2', author: 'Reader', text: richText('Note') }] }],
  externals: [{ target: 'other.xlsx', sheets: [] }],
  media: {
    'preview.emf': { type: 'image/x-emf', data: preview },
    'data.bin': { type: 'application/vnd.openxmlformats-officedocument.oleObject', data: Uint8Array.of(1, 2, 3) },
  },
});

test('a sheet owns its embedded objects and uses an on-demand OLE link after existing external references', async () => {
  const file = Package.read(await xlsx.write!(sample())), part = '/xl/worksheets/sheet1.xml';
  const [first, second] = [...elements(child(file.xml(part), 'x:oleObjects'))];
  expect(first?.attributes).toMatchObject({ link: "[2]!''''", oleUpdate: 'OLEUPDATE_ONCALL' });
  expect(file.relationship(part, second?.attributes['r:id'])).toMatchObject({ type: 'oleObject' });
  expect(file.relationships('/xl/externalLinks/externalLink2.xml')).toMatchObject([{ type: 'oleObject', external: true, target: url }]);
  expect(file.related(part, 'drawing')).toBeUndefined();
  const vml = file.related(part, 'vmlDrawing')!;
  expect(file.relationships(vml)).toMatchObject([{ type: 'image' }]);
  const ids = new TextDecoder().decode(file.data(vml)).match(/_x0000_s\d+/g);
  expect(new Set(ids).size).toBe(3);
});

for (const format of [xlsx, xlsb]) test(`${format.id} keeps the data, preview, note and deferred link separate over two saves`, async () => {
  let book = sample();
  for (let i = 0; i < 2; i++) {
    book = await format.read!(await format.write!(book));
    const sheet = book.sheets[0]!;
    expect(sheet.comments).toHaveLength(1);
    expect(sheet.drawings).toHaveLength(2);
    expect(sheet.drawings?.[0]?.drawing).toMatchObject({ type: 'object', name: 'Budget', url });
    const object = sheet.drawings?.[1]?.drawing;
    expect(object).toMatchObject({ type: 'object', icon: true });
    if (object?.type !== 'object') throw Error('Missing embedded object');
    expect(book.media[object.data!]!.data).toEqual(Uint8Array.of(1, 2, 3));
    expect(book.media[object.image!.media!]!.data).toEqual(preview);
    expect(book.externals).toHaveLength(2);
  }
});

test('changing a link, adding an object and removing another leave no stale sheet entries', async () => {
  const again = async (book: Workbook) => xlsx.read!(await xlsx.write!(book));
  const book = await again(sample()), sheet = book.sheets[0]!, item = sheet.drawings![0]!;
  if (item.drawing.type !== 'object') throw Error('Missing linked object');
  const drawings = [{ ...item, drawing: { ...item.drawing, url: 'fresh.ods' } }, linked];
  const updated = await again({ ...book, sheets: [{ ...sheet, drawings }] });
  expect(updated.sheets[0]!.drawings?.map(({ drawing }) => drawing.type === 'object' && drawing.url)).toEqual(['fresh.ods', url]);
});
