import { expect, test } from 'vitest';
import { readZip, writeZip } from '../../core/package/zip.ts';
import { richText } from '../../core/text/text.ts';
import { createWorkbook } from '../create.ts';
import { xlsx } from './index.ts';

const box = { from: { cell: 'E11', dx: 11.25, dy: 7.5 }, to: { cell: 'G15', dx: 23.25, dy: 6.75 } };
const choices = '<mc:AlternateContent xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006" xmlns:v="urn:schemas-microsoft-com:vml">';

test('an Excel Strict note keeps its VML box and does not turn into a second drawing', async () => {
  const drawing = { id: '1025', type: 'shape', geometry: { preset: 'rect' } } as const;
  const sample = createWorkbook({ sheets: [{
    name: 'Sheet1', comments: [{ id: 'note', cell: 'D12', visible: true, box, text: richText('comment') }],
    drawings: [{ anchor: box, drawing }],
  }] });
  const files = readZip(await xlsx.write!(sample));
  // As in Excel 2021's Strict output, with a second, unrelated shape in the fallback.
  const data = writeZip(Array.from(files.values(), (entry) => {
    const { name } = entry;
    if (!name.endsWith('.xml')) return { name, data: entry.read() };
    let part = new TextDecoder().decode(entry.read()).replaceAll(
      'http://schemas.openxmlformats.org/spreadsheetml/2006/main', 'http://purl.oclc.org/ooxml/spreadsheetml/main',
    );
    if (name === 'xl/worksheets/sheet1.xml') part = part.replace(/<legacyDrawing[^>]+\/>/, choices + '<mc:Choice Requires="v">$&</mc:Choice></mc:AlternateContent>');
    if (name === 'xl/comments1.xml') part = part.replace('shapeId="0"', 'shapeId="1025"');
    if (name === 'xl/drawings/drawing1.xml') part = part.replace(/<xdr:twoCellAnchor>.*<\/xdr:twoCellAnchor>/s,
      (anchor) => choices + '<mc:Choice Requires="v"/><mc:Fallback>' + anchor + anchor.replace('1025', '1040') + '</mc:Fallback></mc:AlternateContent>');
    return { name, data: new TextEncoder().encode(part) };
  }));
  let book = await xlsx.read!(data);
  for (let i = 0; i < 2; i++) {
    const sheet = book.sheets[0]!;
    expect(sheet.comments).toMatchObject([{ cell: 'D12', visible: true, box }]);
    expect(sheet.drawings).toMatchObject([{ drawing: { id: '1040' } }]);
    const saved = await xlsx.write!(book);
    const xml = new TextDecoder().decode(readZip(saved).get('xl/worksheets/sheet1.xml')!.read());
    expect(xml.match(/<legacyDrawing\b/g)).toHaveLength(1);
    book = await xlsx.read!(saved);
  }
});
