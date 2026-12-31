import { describe, expect, test } from 'vitest';
import { fromBase64, toBase64 } from '../../core/base64.ts';
import type { Warning } from '../../core/document/document.ts';
import { DocumentError } from '../../core/error.ts';
import { encodeJpeg } from '../../core/image/jpeg-writer.ts';
import { encodePng } from '../../core/image/png.ts';
import { bytesOf } from '../../core/ole/biff/bytes.ts';
import { Package } from '../../core/package/opc.ts';
import { readCfb, readStream, writeCfb } from '../../core/package/cfb.ts';
import { paragraph, plainText, richText, run } from '../../core/text/text.ts';
import { read, write as writeAny } from '../files.ts';
import { THEMED, type VisioDocument, type VisioField, type VisioShape } from '../model.ts';
import { cellsOf, drawingOf, PLACED, rowsOf, shapeOf, viewIn } from '../testing.ts';
import { asFile, asMetafile } from './pictures.ts';

const CORE = 'xmlns="http://schemas.microsoft.com/visio/2003/core"';
const file = (content: string, attributes = CORE): Uint8Array => new TextEncoder().encode(`<?xml version='1.0' encoding='utf-8' ?><VisioDocument ${attributes}>${content}</VisioDocument>`);
const page = (shapes: string, more = ''): string => `<Pages><Page ID='4' NameU='Page-1' Name='Seite-1'><PageSheet><PageProps><PageWidth Unit='MM'>8</PageWidth></PageProps>${more}</PageSheet><Shapes>${shapes}</Shapes></Page></Pages>`;
const shapesOf = async (data: Uint8Array): Promise<readonly VisioShape[]> => (await read(data)).pages[0]!.shapes;
const text = (data: Uint8Array): string => new TextDecoder().decode(data);
const write = async (drawing: VisioDocument, warnings: string[] = []): Promise<Uint8Array> => writeAny(drawing, 'vdx', { onWarning: ({ message }: Warning) => { warnings.push(message); } });
const again = async (drawing: VisioDocument): Promise<VisioDocument> => read(await write(drawing));

describe('reading', () => {
  test('cells in their groups, rows in their sections, and text with its marks', async () => {
    const [shape] = await shapesOf(file(`<FaceNames><FaceName ID='3' Name='Arial'/></FaceNames>${page(`<Shape ID='7' NameU='Pump' Name='Pumpe' Type='Shape' LineStyle='3'>
      <XForm><PinX Unit='MM' F='Width*1'>2</PinX></XForm><Line><LinePattern Err='#REF!'>1</LinePattern></Line>
      <Char IX='0'><Font>3</Font><Size>0.1666</Size></Char><Char IX='1'><Style>1</Style><LangID>1031</LangID></Char>
      <User NameU='Margin' ID='1'><Value Unit='STR'>a</Value><Prompt F='No Formula'/></User><Tabs IX='0'><Tab IX='0'><Position>1</Position><Alignment>2</Alignment></Tab></Tabs>
      <Geom IX='0'><NoFill>1</NoFill><MoveTo IX='1'><X>0</X><Y>0</Y></MoveTo><LineTo IX='2' Del='1'/></Geom>
      <Text><cp IX='0'/>one <cp IX='1'/>two<fld IX='0'>3</fld>
</Text></Shape>`)}`));
    expect(shape).toMatchObject({
      id: '7', type: 'shape', name: 'Pumpe', universalName: 'Pump', lineStyle: '3', cells: { PinX: { value: 2, unit: 'MM', formula: 'Width*1' }, LinePattern: { value: 1, error: '#REF!' } },
      sections: {
        Character: { rows: { 0: { cells: { Font: { value: 'Arial' } } }, 1: { cells: { Style: { value: 1 }, LangID: { value: 'de-DE' } } } } }, User: { rows: { Margin: { cells: { Value: { value: 'a', unit: 'STR' } } } } },
        Tabs: { rows: { 0: { cells: { Position0: { value: 1 }, Alignment0: { value: 2 } } } } }, Geometry1: { cells: { NoFill: { value: 1 } }, rows: { 1: { type: 'MoveTo' }, 2: { type: 'LineTo', deleted: true } } },
      },
    });
    expect(plainText(shape!.text!, (embed) => (embed as VisioField).text)).toBe('one two3');
  });

  test('the root says what it is, whatever its prefix, and also without a namespace', async () => {
    const plain = file(page('<Shape ID="1"/>')), prefixed = new TextEncoder().encode(text(plain).replaceAll('</', '</v:').replace(/<(?=\w)/g, '<v:').replace('xmlns=', 'xmlns:v='));
    for (const data of [plain, prefixed, file(page('<Shape ID="1"/>'), '')]) expect((await read(data, { name: 'x.vdx' })).pages[0]).toMatchObject({ name: 'Seite-1', universalName: 'Page-1', shapes: [{ id: '1' }] });
    await expect(read(new TextEncoder().encode(`<Drawing ${CORE}/>`), { name: 'x.vdx' })).rejects.toThrow(DocumentError);
  });

  test('what is only said again is left out, and what is not the same is kept', async () => {
    const styles = "<StyleSheets><StyleSheet ID='3' NameU='Normal'><Line><LineWeight>0.01</LineWeight><LinePattern>1</LinePattern></Line></StyleSheet></StyleSheets>";
    const [shape] = await shapesOf(file(styles + page("<Shape ID='1' LineStyle='3'><Line><LineWeight F='Inh'>0.01</LineWeight><LinePattern F='Inh'>2</LinePattern><LineColor>0</LineColor></Line></Shape>")));
    expect(shape!.cells).toEqual({ LinePattern: { value: 2, formula: 'Inh' }, LineColor: { value: 0 } });
  });

  test('an inherited row in a group follows its parent master and keeps only differing cells', async () => {
    const masters = `<Masters><Master ID='7'><Shapes><Shape ID='4' Type='Group'><Shapes>
      <Shape ID='5'><XForm><Width>2</Width></XForm><Geom IX='0'><MoveTo IX='1'><X>1</X><Y>2</Y></MoveTo><LineTo IX='2'><X>3</X><Y>4</Y></LineTo></Geom></Shape>
    </Shapes></Shape></Shapes></Master></Masters>`;
    const copy = `<Shape ID='1' Master='7' Type='Group'><Shapes>
      <Shape ID='2' MasterShape='5'><XForm><Width F='Inh'>2</Width></XForm><Geom IX='0'>
        <MoveTo IX='1'><X F='Inh'>1</X><Y F='Inh'>2</Y></MoveTo><LineTo IX='2'><X F='Inh'>3</X><Y>7</Y></LineTo>
      </Geom></Shape></Shapes></Shape>`;
    const drawing = await read(file(masters + page(copy))), child = drawing.pages[0]!.shapes[0]!.shapes![0]!;
    expect(child.cells).toEqual({});
    expect(child.sections['Geometry1']!.rows).toEqual({ 2: { type: 'LineTo', cells: { Y: { value: 7 } } } });
    expect(viewIn(drawing, '2').number('Width')).toBe(2);
  });

  test('a zero with a different unit from the master still controls the dimension label', async () => {
    const masters = "<Masters><Master ID='7'><Shapes><Shape ID='4'><User NameU='Scale'><Value Unit='FT'>0</Value></User></Shape></Shapes></Master></Masters>";
    const copy = "<Shape ID='1' Master='7'><User NameU='Scale'><Value Unit='MM' F='Inh'>0</Value></User></Shape>";
    const [shape] = await shapesOf(file(masters + page(copy)));
    expect(shape!.sections['User']!.rows['Scale']!.cells['Value']).toEqual({ value: 0, unit: 'MM', formula: 'Inh' });
  });

  test('comments are of the page, by people of the document', async () => {
    const people = "<DocumentSheet><Reviewer IX='0'><Name>Ada Lovelace</Name><Initials>AL</Initials><ReviewerID>5</ReviewerID></Reviewer></DocumentSheet>";
    const { comments, pages } = await read(file(people + page('', "<Annotation IX='0'><X>1</X><Y>2</Y><ReviewerID>5</ReviewerID><Date>2009-07-06T12:00:00</Date><Comment>Too large</Comment></Annotation>")));
    expect(comments).toMatchObject([{ page: '4', author: 'Ada Lovelace', initials: 'AL', text: 'Too large', date: '2009-07-06T12:00:00' }]);
    expect(pages[0]!.sheet.sections).toEqual({});
  });

  test('copies of large masters, as many as are mentioned, and not a million that are not', async () => {
    const master = `<Masters><Master ID='1'><PageSheet/><Shapes><Shape ID='1' Type='Group'><Shapes>${Array.from({ length: 300 }, (_, i) => `<Shape ID='${i + 2}'/>`).join('')}</Shapes></Shape></Shapes></Master></Masters>`;
    const copies = (inner: string): Uint8Array => file(master + page(`<Shape Type='Group' Master='1'>${inner}</Shape>`.repeat(300)));
    await expect(read(copies(''))).rejects.toThrow('too many copies');
    expect(await shapesOf(copies(`<Shapes>${Array.from({ length: 300 }, (_, i) => `<Shape MasterShape='${i + 2}'/>`).join('')}</Shapes>`))).toHaveLength(300);
  });

  test('a drawing that breaks off, or whose parts are missing', async () => {
    await expect(read(file('<Pages>').slice(0, -20), { name: 'x.vdx' })).rejects.toThrow(DocumentError);
    expect((await read(file(''))).pages).toEqual([]);
    expect(await shapesOf(file(page("<Shape/><Shape ID='1'/><Shape ID='1'/><Shape ID='__proto__' Master='9' LineStyle='x'><XForm><__proto__>1</__proto__></XForm></Shape>")))).toHaveLength(4);
  });
});

test('VBA projects travel as opaque bytes through XML and macro-enabled packages only', async () => {
  const bytes = writeCfb({ entries: [['PROJECT', Uint8Array.of(3, 1, 4)]] });
  const project = `<VBProjectData>${toBase64(bytes)}</VBProjectData>`, drawing = await read(file(page('') + project));
  for (const format of ['vsdm', 'vstm', 'vssm'] as const) {
    const data = await writeAny(drawing, format), archive = Package.read(data);
    expect(archive.related('/visio/document.xml', 'vbaProject')).toBe('/visio/vbaProject.bin');
    expect(archive.data('/visio/vbaProject.bin')).toEqual(bytes);
    expect(text(await write(await read(data)))).toContain(project);
  }
  const warnings: string[] = [], plain = await writeAny(drawing, 'vsdx', { onWarning: ({ message }) => { warnings.push(message); } });
  expect(Package.read(plain).has('/visio/vbaProject.bin')).toBe(false);
  expect(warnings).toHaveLength(1);
  expect(warnings[0]).toMatch(/Macros/);
});

describe('pictures', () => {
  const PNG = encodePng({ width: 1, height: 1, data: Uint8Array.of(255, 0, 0, 255) });
  const dib = bytesOf((out) => out.u32(40).u32(1).u32(1).u16(1).u16(24).zeros(24).bytes([0, 0, 255, 0]));
  const metafile = bytesOf((out) => out.u16(1).u16(9).u16(0x300).u32(12).u16(0).u32(3).u16(0).u32(3).u16(0));
  const foreign = (data: Uint8Array, attributes = "ForeignType='Bitmap'"): string => `<Shape ID='1' Type='Foreign'><ForeignData ${attributes}>${toBase64(data)}</ForeignData></Shape>`;

  test('bitmaps get the header that files have, and lose it again', async () => {
    const drawing = await read(file(page(foreign(dib) + foreign(PNG) + foreign(dib)))), [first, second, third] = drawing.pages[0]!.shapes, { media } = drawing;
    expect([media[first!.image!.media!]!.type, media[second!.image!.media!]!.type, third!.image!.media]).toEqual(['image/bmp', 'image/png', first!.image!.media]);
    expect(media[first!.image!.media!]!.data).toEqual(asFile(dib));
    const written = text(await write(drawing));
    expect(written).toContain(`<ForeignData ForeignType="Bitmap">${toBase64(dib)}<`);
    expect(written).toContain(`CompressionType="PNG">${toBase64(PNG)}<`);
  });

  test('an embedded DIB that already lacks the file header keeps all of its pixels', async () => {
    const drawing = drawingOf([shapeOf('1', PLACED, { type: 'picture', image: { media: 'image.bmp' } })], {
      media: { 'image.bmp': { type: 'image/bmp', data: dib } },
    });
    expect(text(await write(drawing))).toContain(`<ForeignData ForeignType="Bitmap">${toBase64(dib)}<`);
  });

  test('sharing picture data on save keeps the attributes of each shape', async () => {
    const input = ['1', '0', '1'].map((icon) => foreign(PNG, `ForeignType='Bitmap' ShowAsIcon='${icon}'`)).join('');
    const after = await again(await read(file(page(input))));
    expect(after.pages[0]!.shapes.map(({ image }) => image?.attributes?.['ShowAsIcon'])).toEqual(['1', '0', '1']);
    expect(Object.values(after.media).map(({ data }) => data)).toEqual([PNG]);
  });

  test('interleaved pictures with the same length and ends still share their bytes', async () => {
    const bitmap = (red: number): Uint8Array => bytesOf((out) => out.u32(40).u32(64).u32(1).u16(1).u16(24).zeros(24 + 95).u8(red).zeros(96));
    const first = foreign(bitmap(0)), second = foreign(bitmap(255)), drawing = await read(file(page(first + second + first + second)));
    const ids = drawing.pages[0]!.shapes.map(({ image }) => image!.media);
    expect(ids[0]).not.toBe(ids[1]);
    expect(ids.slice(2)).toEqual(ids.slice(0, 2));
    expect(Object.keys(drawing.media)).toHaveLength(2);
  });

  test('an embedded file is shown as the picture in it', async () => {
    const shown = bytesOf((out) => out.u32(0xffffffff).u32(3).u32(4).zeros(16).u32(2540).u32(1270).u32(metafile.length).bytes(metafile)), object = writeCfb({ entries: [['\x02OlePres000', shown], ['Data', PNG]] });
    const drawing = await read(file(page(foreign(object, "ForeignType='Object' ObjectType='1'")))), { image } = drawing.pages[0]!.shapes[0]!;
    expect(image).toMatchObject({ attributes: { ObjectType: '1' } });
    expect([drawing.media[image!.media!]!.type, drawing.media[image!.object!]!.data]).toEqual(['image/x-wmf', object]);
    expect((await again(drawing)).pages).toEqual(drawing.pages);
  });

  test('Excel presentations marked as EMF can contain a WMF wrapper (poi/visio_with_embeded)', async () => {
    const shown = bytesOf((out) => out.u32(0xffffffff).u32(14).u32(4).u32(1).zeros(12).u32(2540).u32(1270).u32(metafile.length).bytes(metafile));
    const object = writeCfb({ entries: [['\x02OlePres000', shown]] });
    const fileIn = await read(file(page(foreign(object, "ForeignType='Object'"))));
    for (const doc of [fileIn, await again(fileIn), await read(await writeAny(fileIn, 'vsdx'))]) {
      const image = doc.pages[0]!.shapes[0]!.image!;
      expect(doc.media[image.object!]!.data).toEqual(object);
      expect(doc.media[image.media!]!.type).toBe('image/x-wmf');
      expect(doc.media[image.media!]!.data.subarray(22)).toEqual(metafile);
    }
  });

  test('copies of the same embedded bytes can show either the contents or the icon', async () => {
    const presentation = (type: number, aspect: number, bytes: Uint8Array) =>
      bytesOf((out) => out.u32(0xffffffff).u32(type).u32(4).u32(aspect).zeros(12).u32(2540).u32(1270).u32(bytes.length).bytes(bytes));
    const object = writeCfb({ entries: [['\x02OlePres000', presentation(3, 1, metafile)], ['\x02OlePres001', presentation(8, 4, dib)]] });
    const shapes = [0, 1, 0].map((icon) => foreign(object, `ForeignType='Object' ShowAsIcon='${icon}'`)).join('');
    const drawing = await read(file(page(shapes)));
    const images = drawing.pages[0]!.shapes.map(({ image }) => image!);
    expect(new Set(images.map(({ object }) => object)).size).toBe(1);
    for (const doc of [drawing, await read(await writeAny(drawing, 'vsdx'))]) {
      const [first, icon, third] = doc.pages[0]!.shapes.map(({ image }) => image!);
      expect([first!, icon!, third!].map(({ media }) => doc.media[media!]!.type)).toEqual(['image/x-wmf', 'image/bmp', 'image/x-wmf']);
      expect(first!.object).toBe(third!.object);
      expect(doc.media[icon!.object!]!.data).toEqual(object);
    }
  });

  test('sharing object bytes keeps each preview, aspect and control type separate', async () => {
    const data = writeCfb({ entries: [['Data', PNG]] });
    const images = ['red', 'red', 'blue', 'red', 'red'].map((media, i) => ({ object: 'document', media, attributes: {
      ShowAsIcon: i === 1 ? 'true' : '0', ObjectType: i === 3 ? '33792' : '1', ExtentX: String(500 + i),
    } }));
    const drawing = drawingOf(images.map((image, i) => shapeOf(String(i + 1), PLACED, { type: 'picture', image })), { media: {
      document: { type: 'application/msword', data }, red: { type: 'image/png', data: PNG },
      blue: { type: 'image/png', data: encodePng({ width: 1, height: 1, data: Uint8Array.of(0, 0, 255, 255) }) },
    } });
    const after = await again(drawing);
    const copies = after.pages[0]!.shapes.map(({ image }) => image!);
    expect(new Set(copies.map(({ object }) => object)).size).toBe(4);
    for (const [i, image] of copies.entries()) {
      const object = after.media[image.object!]!, medium = drawing.media[images[i]!.media]!;
      expect(object.type.endsWith('activeX')).toBe(i === 3);
      expect(after.media[image.media!]!.data).toEqual(medium.data);
      expect(image.attributes?.['ExtentX']).toBe(String(500 + i));
      const shown = readStream(readCfb(object.data), '\x02OlePres000')!;
      expect(new DataView(shown.buffer, shown.byteOffset).getUint32(12, true)).toBe(i === 1 ? 4 : 1);
    }
  });

  test('previews of a control and an embedded document travel inside the file in VDX', async () => {
    const emf = bytesOf((out) => out.u32(1).u32(88).zeros(24).u32(2540).u32(1270).u32(0x464d4520).zeros(44).u32(14).u32(20).zeros(8).u32(20));
    const wmf = bytesOf((out) => out.u32(0xffffffff).u32(3).u32(4).u32(4).zeros(12).u32(2540).u32(1270).u32(metafile.length).bytes(metafile));
    for (const control of [false, true]) {
      const type = control ? 'application/vnd.ms-office.activeX' : 'application/msword', clsid = '00020906-0000-0000-c000-000000000046';
      const data = writeCfb({ clsid, entries: control ? [['Contents', PNG]] : [['Contents', PNG], ['\x02OlePres000', wmf]] });
      const image = { object: 'object.bin', media: 'image.emf', attributes: { ShowAsIcon: control ? '0' : '1' } };
      const drawing = drawingOf([shapeOf('1', PLACED, { type: 'picture', image })], { media: { 'object.bin': { type, data }, 'image.emf': { type: 'image/x-emf', data: emf } } });
      const after = await again(drawing), shown = after.pages[0]!.shapes[0]!.image!, object = after.media[shown.object!]!, root = readCfb(object.data);
      expect(after.media[shown.media!]!.data).toEqual(emf);
      expect(shown.attributes?.['ObjectType']).toBe(control ? '33792' : '33280');
      expect(root.clsid).toEqual(clsid);
      expect(readStream(root, 'Contents')).toEqual(PNG);
      if (control) expect(object.type).toBe(type);
      else expect(readStream(root, '\x02OlePres000')).toEqual(wmf);
      const content = readStream(root, control ? '\x02OlePres000' : '\x02OlePres001')!;
      expect([...new Uint32Array(content.buffer, content.byteOffset, 10)]).toEqual([0xffffffff, 14, 4, control ? 1 : 4, 0xffffffff, 2, 0, 2540, 1270, emf.length]);
      expect((await again(after)).media[shown.object!]!.data).toEqual(object.data);
      const replaced = await again({ ...after, media: { ...after.media, [shown.media!]: { type: 'image/png', data: PNG } } });
      expect(replaced.media[replaced.pages[0]!.shapes[0]!.image!.media!]!.data).toEqual(PNG);
      const archive = Package.read(await writeAny(after, 'vsdx'));
      expect(archive.related('/visio/pages/page1.xml', control ? 'activeXControlBinary' : 'oleObject')).toContain(shown.object);
    }
  });

  test('bitmap and Windows metafile previews travel from separate package parts to OLE presentation streams', async () => {
    const object = writeCfb({ entries: [['Data', PNG]] });
    for (const [type, picture, format, size] of [['image/bmp', asFile(dib), 8, dib.length], ['image/x-wmf', asMetafile(metafile, 2540, 1270), 3, metafile.length]] as const) {
      const image = { object: 'object.bin', media: 'preview' };
      const drawing = drawingOf([shapeOf('1', PLACED, { type: 'picture', image })], { media: {
        'object.bin': { type: 'application/msword', data: object }, preview: { type, data: picture },
      } });
      const converted = await again(await read(await writeAny(drawing, 'vsdx'))), shown = converted.pages[0]!.shapes[0]!.image!;
      expect(converted.media[shown.media!]!.data).toEqual(picture);
      const data = converted.media[shown.object!]!.data, root = readCfb(data), stream = readStream(root, '\x02OlePres000')!;
      expect(readStream(root, 'Data')).toEqual(PNG);
      expect(new DataView(stream.buffer, stream.byteOffset).getUint32(4, true)).toBe(format);
      expect(stream.length).toBe(40 + size + (format === 3 ? 18 : 0));
      expect((await again(converted)).media[shown.object!]!.data).toEqual(data);
    }
  });

  test('registered picture formats use their clipboard name and pixel dimensions', async () => {
    const jpeg = encodeJpeg({ width: 2, height: 1, data: new Uint8Array(8).fill(255) });
    const gif = fromBase64('R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==');
    const object = writeCfb({ entries: [['Data', PNG]] });
    for (const [type, picture, name, width] of [['image/png', PNG, 'PNG', 1], ['image/jpeg', jpeg, 'JFIF', 2], ['image/gif', gif, 'GIF', 1]] as const) {
      const image = { object: 'object.bin', media: 'preview' };
      const drawing = drawingOf([shapeOf('1', PLACED, { type: 'picture', image })], { media: {
        'object.bin': { type: 'application/msword', data: object }, preview: { type, data: picture },
      } });
      const converted = await again(await read(await writeAny(drawing, 'vsdx'))), shown = converted.pages[0]!.shapes[0]!.image!;
      expect(converted.media[shown.media!]!.data).toEqual(picture);
      const data = converted.media[shown.object!]!.data, stream = readStream(readCfb(data), '\x02OlePres000')!;
      const view = new DataView(stream.buffer, stream.byteOffset), start = 5 + name.length;
      expect(view.getUint32(0, true)).toBe(name.length + 1);
      expect(text(stream.subarray(4, start))).toBe(name + '\0');
      expect([20, 24, 28].map((at) => view.getUint32(start + at, true))).toEqual([width, 1, picture.length]);
      expect(stream.subarray(start + 32)).toEqual(picture);
      expect((await again(converted)).media[shown.object!]!.data).toEqual(data);
    }
  });

  test('a registered clipboard name must agree with its picture and be properly terminated', async () => {
    for (const [name, good] of [['image/png\0', true], ['GIF\0', false], ['PNG', false]] as const) {
      const stream = bytesOf((out) => out.u32(name.length).bytes(new TextEncoder().encode(name))
        .u32(8).zeros(4).u32(1).zeros(12).u32(1).u32(1).u32(PNG.length).bytes(PNG));
      const object = writeCfb({ entries: [['\x02OlePres000', stream]] });
      const drawing = await read(file(page(foreign(object, "ForeignType='Object'")))), image = drawing.pages[0]!.shapes[0]!.image!;
      expect(Boolean(image.media)).toBe(good);
      expect(drawing.media[image.object!]!.data).toEqual(object);
    }
  });

  test('an unreadable presentation does not hide a second picture in the object', async () => {
    const shown = bytesOf((out) => out.u32(0xffffffff).u32(8).u32(4).u32(1).zeros(20).u32(dib.length).bytes(dib));
    const data = writeCfb({ entries: [['\x02OlePres000', shown.subarray(0, 2)], ['\x02OlePres001', shown], ['\x02OlePres002', new Uint8Array(40)]] });
    const drawing = await read(file(page(foreign(data, "ForeignType='Object'"))));
    expect(drawing.media[drawing.pages[0]!.shapes[0]!.image!.media!]!.data).toEqual(asFile(dib));
  });

  test('what is none is said', async () => {
    const warnings: string[] = [];
    await read(file(page(foreign(new Uint8Array(50)))), { onWarning: ({ message }: Warning) => { warnings.push(message); } });
    expect(warnings).toEqual(['A picture could not be read']);
  });
});

describe('writing', () => {
  test('everything in a sheet comes back as it was', async () => {
    const shape = shapeOf('7', { ...PLACED, Height: [1, 'Width*0.5'], Comment: 'a "b" <c>', LineWeight: 0.01, LockAspect: 1 }, {
      name: 'Pumpe', universalName: 'Pump', sections: {
        Geometry1: { ...rowsOf(['MoveTo', { X: 0, Y: 0 }], ['LineTo', { X: [2, 'Width*1'], Y: 0 }], ['NURBSTo', { X: 2, Y: 1, A: 1, B: 1, C: 0, D: 1, E: ['NURBS(1,3,0,0,1,1,0,1)', 'NURBS(1,3,0,0,1,1,0,1)'] }]), cells: cellsOf({ NoFill: 0 }) },
        User: { rows: { visVersion: { cells: { Value: { value: '15', unit: 'STR' } } } } }, Connection: { rows: { 0: { cells: cellsOf({ X: 1 }), name: 'Top' } } }, Character: { rows: { 0: { cells: cellsOf({ Font: 'Arial', LangID: 'de-DE' }) } } },
        Property: { rows: { Cost: { cells: { Value: { value: 7 }, Label: { value: 'Kosten', unit: 'STR' } }, localName: 'Kosten' } } },
      },
      text: richText([paragraph([run('Pump '), run('1', { style: '1' })]), paragraph([run('two')], { style: '1' })]),
    }), before = drawingOf([shape, shapeOf('8', { PinX: 3 }, { type: 'group', shapes: [shapeOf('9')] })]), after = await again(before), [first, second] = after.pages[0]!.shapes;
    expect(first).toMatchObject({ ...shape, text: expect.anything(), sections: { ...shape.sections, Geometry1: expect.anything() } });
    expect(plainText(first!.text!)).toBe('Pump 1\ntwo');
    expect(first!.sections['Geometry1']!.rows).toMatchObject({ 2: { cells: { X: { value: 2, formula: 'Width*1' } } }, 3: { type: 'NURBSTo', cells: { E: { formula: 'NURBS(1,3,0,0,1,1,0,1)' } } } });
    expect(second!.shapes![0]).toMatchObject(shapeOf('9'));
    expect(await again(after)).toEqual(after);
  });

  test('what only one of the formats knows stays with it, and what both know goes along', async () => {
    const drawing = await read(file(`<DocumentSettings TopPage='0'><GlueSettings>9</GlueSettings></DocumentSettings>${page("<Shape ID='1'><Data1>kept</Data1></Shape>")}<SolutionXML Name='Mine'><mine xmlns='urn:mine'/></SolutionXML>`));
    const old = text(await write(drawing)), later = await read(await writeAny(drawing, 'vsdx'));
    const master = await read(file(`<Masters><Master ID='1' Name='Valve'><PageSheet/><Icon>AAABAA==</Icon></Master></Masters>`));
    for (const format of ['vdx', 'vsdx'] as const) expect((await read(await writeAny(master, format))).masters[0]!.extra).toBe('<vis:Icon>AAABAA==</vis:Icon>');
    for (const part of ['<GlueSettings>9</GlueSettings>', '<Data1>kept</Data1>', '<SolutionXML Name="Mine">']) expect(old).toContain(part);
    expect(later.pages[0]!.shapes[0]!.extra).toBe('<vis:Data1>kept</vis:Data1>');
    expect(later.settings!.extra).toContain('GlueSettings');
    expect(later.extra ?? '').not.toContain('SolutionXML');
  });

  test('themes and gradients become what they look like, and what cannot is said', async () => {
    const stops = { FillGradient: { rows: { 0: { cells: cellsOf({ GradientStopPosition: 0, GradientStopColor: '#ff0000', GradientStopColorTrans: 0 }) }, 1: { cells: cellsOf({ GradientStopPosition: 1, GradientStopColor: '#0000ff', GradientStopColorTrans: 0 }) } } } };
    const drawing = drawingOf([shapeOf('1', { ...PLACED, FillPattern: 1, FillGradientEnabled: 1, FillGradientDir: 0, FillGradientAngle: 0, GlowSize: 0.1 }, { sections: stops }), shapeOf('2', { ...PLACED, LineColor: [THEMED, 'THEMEVAL()'] })]), warnings: string[] = [];
    const { pages: [first] } = await read(await write(drawing, warnings)), [shaded, themed] = first!.shapes;
    expect(shaded!.cells).toMatchObject({ FillPattern: { value: 25 } });
    expect(String(themed!.cells['LineColor']!.value)).not.toBe(THEMED);
    expect(warnings).toEqual(['Visio had no glows before 2013: they are left out']);
  });

  test('reviewers sharing a name keep their own initials and comment locations', async () => {
    const blank = drawingOf([shapeOf('1', { PinX: 2, PinY: 7 }), shapeOf('2', { PinX: 3, PinY: 6 })]);
    const comments = ['AL', 'AJL', 'AL'].map((initials, i) => ({ id: String(i + 1), page: blank.pages[0]!.id, shape: String(i % 2 + 1), author: 'Alex Lee', initials, text: 'Check' }));
    const after = await again({ ...blank, comments });
    expect(after.comments!.map(({ initials }) => initials)).toEqual(['AL', 'AJL', 'AL']);
    expect(after.comments![1]!.extra).toContain('<vdx:X>3</vdx:X><vdx:Y>6</vdx:Y>');
  });

  test('comments, glue and pages behind others', async () => {
    const blank = drawingOf([shapeOf('1'), shapeOf('2')]), [first] = blank.pages, connects = [{ from: '2', fromCell: 'BeginX', fromPart: 9, to: '1', toCell: 'PinX', toPart: 3 }];
    const drawing: VisioDocument = { ...blank, pages: [{ ...first!, id: '0', behind: '5', connects }, { ...first!, id: '5', name: 'Behind', background: true, shapes: [] }], comments: [{ id: '1', page: '0', shape: '1', author: 'Ada Lovelace', text: 'Yes' }] };
    const after = await again(drawing);
    expect(after.pages).toMatchObject([{ id: '0', behind: '5', connects }, { id: '5', name: 'Behind', background: true }]);
    expect(after.comments).toMatchObject([{ page: '0', author: 'Ada Lovelace', initials: 'AL', text: 'Yes' }]);
    expect(viewIn(after, '1').number('Width')).toBe(2);
  });
});
