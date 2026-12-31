import { expect, test } from 'vitest';
import { fromBase64, toBase64 } from '../../core/base64.ts';
import { entryOf } from '../../core/entries.ts';
import { encodePng } from '../../core/image/png.ts';
import { readCfb, readStream, writeCfb } from '../../core/package/cfb.ts';
import { Package } from '../../core/package/opc.ts';
import { child, parseXml, textContent } from '../../core/package/xml.ts';
import { writeZip } from '../../core/package/zip.ts';
import { read, write } from '../files.ts';
import { drawingOf, PLACED, shapeOf } from '../testing.ts';

const clsid = 'f4754c9b-64f5-4b40-8af4-679732ac0607';
const type = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const document = writeZip([{ name: 'word/document.xml', data: new TextEncoder().encode('<w:document/>') }]);
const picture = encodePng({ width: 1, height: 1, data: Uint8Array.of(255, 0, 0, 255) });

test('an embedded Word document and its preview share an OLE storage in VDX and separate parts in VSDX', async () => {
  const image = { object: 'equation.docx', media: 'image.png', attributes: { ForeignType: 'Object', ObjectType: '49664' } };
  const drawing = drawingOf([shapeOf('1', PLACED, { type: 'picture', image })], {
    media: { 'equation.docx': { type, data: document }, 'image.png': { type: 'image/png', data: picture } },
  });
  const legacy = await write(await read(await write(drawing)), 'vdx');
  const foreign = child(parseXml(legacy), 'vdx:Pages', 'vdx:Page', 'vdx:Shapes', 'vdx:Shape', 'vdx:ForeignData');
  const storage = readCfb(fromBase64(textContent(foreign)));
  expect(storage.clsid).toBe(clsid);
  expect(readStream(storage, 'Package')).toEqual(document);
  expect(readStream(storage, '\x02OlePres000')).toBeDefined();
  const copy = await read(legacy), saved = Package.read(await write(copy));
  const embedded = saved.related('/visio/pages/page1.xml', 'package')!;
  expect(embedded).toMatch(/\.docx$/);
  expect(saved.type(embedded)).toBe(type);
  expect(saved.data(embedded)).toEqual(document);
  expect(saved.data(saved.related(embedded, 'image')!)).toEqual(picture);
});

test('bare embedded packages remain readable and objects with extra streams stay intact', async () => {
  const wrapped = writeCfb({ clsid, entries: [['Package', document], ['\x01CompObj', Uint8Array.of(1, 2)]] });
  const bytes = new TextEncoder().encode(`<VisioDocument xmlns="http://schemas.microsoft.com/visio/2003/core">
    <Pages><Page ID="1"><Shapes>${[document, wrapped].map((data, i) => `<Shape ID="${i + 1}" Type="Foreign">
      <ForeignData ForeignType="Object">${toBase64(data)}</ForeignData></Shape>`).join('')}</Shapes></Page></Pages></VisioDocument>`);
  const drawing = await read(bytes);
  for (const copy of [drawing, await read(await write(drawing, 'vdx'))]) {
    const [one, two] = copy.pages[0]!.shapes.map(({ image }) => entryOf(copy.media, image!.object!)!);
    expect(one?.type).toBe(type);
    expect(one?.data).toEqual(document);
    expect(two?.data).toEqual(wrapped);
  }
});
