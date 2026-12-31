import { describe, expect, test } from 'vitest';
import { applyAll } from '../../core/document/op.ts';
import { bytesOf } from '../../core/ole/biff/bytes.ts';
import { writeCfb } from '../../core/package/cfb.ts';
import { Package } from '../../core/package/opc.ts';
import { readZip, writeZip } from '../../core/package/zip.ts';
import { select } from '../../core/text/edit/index.ts';
import { paragraph, richText, run } from '../../core/text/text.ts';
import { createDrawing } from '../create.ts';
import { formatText, viewAt } from '../edit/index.ts';
import { read, VISIO_FORMATS, write } from '../files.ts';
import type { VisioDocument } from '../model.ts';
import { languageId, languageTag } from '../languages.ts';
import { pageCount } from '../resolve/preview.ts';
import { characterProps } from '../resolve/text.ts';
import { cellsOf, drawingOf, PLACED, rowsOf, shapeOf, viewIn } from '../testing.ts';

const text = (data: Uint8Array | undefined): string => new TextDecoder().decode(data);
const again = async (drawing: VisioDocument): Promise<VisioDocument> => read(await write(drawing));
// The same file with some parts changed, and others added.
async function patched(drawing: VisioDocument, change: Readonly<Record<string, (before: string) => string>>): Promise<Uint8Array> {
  const files = new Map([...readZip(await write(drawing)).values()].map((entry) => [entry.name, entry.read()]));
  for (const [name, edit] of Object.entries(change)) files.set(name, new TextEncoder().encode(edit(text(files.get(name)))));
  return writeZip([...files].map(([name, data]) => ({ name, data })));
}

describe('files', () => {
  test('sheet attributes keep quotes, whitespace, emoji and XML-looking text in their own cells', async () => {
    const name = 'Key & "label" <注>', value = '😀\t1\r\n"/><Cell N="Injected"/>';
    const sections = {
      User: { rows: { [name]: { localName: 'Français & "Deutsch"', cells: {
        Value: { value, unit: 'STR', formula: 'IF(Width<2,"a&b","c>d")', error: '#REF!', refBy: ['0'] },
        Prompt: { value: '' },
      } } } },
      Geometry5: { cells: { NoFill: { value: 0 } }, rows: { 3: { type: 'LineTo', cells: { X: { value: -1 }, Y: {} } }, 6: { deleted: true, cells: {} } } },
      Geometry8: { deleted: true, rows: {} },
    } as const;
    const drawing = drawingOf([shapeOf('1', {}, { sections })]);
    const bytes = await write(drawing), page = text(readZip(bytes).get('visio/pages/page1.xml')?.read());
    expect(page).not.toContain('<Cell N="Injected"');
    expect(page).toContain('<Row IX="6" Del="1"/>');
    expect(page).toContain('<Section N="Geometry" IX="7" Del="1"/>');
    const first = await read(bytes);
    for (const file of [first, await again(first)]) expect(file.pages[0]!.shapes[0]!.sections).toEqual(sections);
  });

  test('names made of digits stay names in the floor-plan stencil and in legacy XML (tdf#163170)', async () => {
    const user = { rows: { 1: { cells: cellsOf({ Value: 'Section A' }) }, 11: { cells: cellsOf({ Value: 'Section B' }) } } };
    const source = drawingOf([shapeOf('1', {}, { sections: { User: user } })]), file = await write(source);
    const page = text(readZip(file).get('visio/pages/page1.xml')?.read());
    expect(page).toContain('<Row N="1">');
    expect(page).toContain('<Row N="11">');
    for (const back of [await read(file), await read(await write(source, 'vdx'))]) {
      expect(back.pages[0]!.shapes[0]!.sections['User']).toEqual(user);
    }
  });

  test('Lucidchart control names are mapped to Visio names without overwriting Visio values (POI github260)', async () => {
    const controls = { rows: { TextPosition: { cells: cellsOf({ X: 1, Y: 2, ConX: 0, ConY: 5, DynX: [1, 'TextPosition'], DynY: [2, 'TextPosition.Y'] }) } } };
    const shape = shapeOf('1', {}, { sections: { Control: controls } }), file = await again(drawingOf([shape]));
    const expected = cellsOf({ X: 1, Y: 2, XCon: 0, YCon: 5, XDyn: [1, 'TextPosition'], YDyn: [2, 'TextPosition.Y'] });
    for (const back of [file, await read(await write(file, 'vdx'))]) {
      expect(back.pages[0]!.shapes[0]!.sections['Control']?.rows['TextPosition']?.cells).toEqual(expected);
    }
    const both = { rows: { Test: { cells: cellsOf({ ConX: 5, XCon: 2 }) } } };
    const kept = await again(drawingOf([shapeOf('2', {}, { sections: { Control: both, User: both } })]));
    expect(kept.pages[0]!.shapes[0]!.sections).toMatchObject({ Control: both, User: both });
  });

  test('numeric languages from older producers resolve on import, in formulas, and after conversion to VDX', async () => {
    const labels = { rows: { 0: { cells: cellsOf({ LangID: 1033 }) }, 1: { cells: cellsOf({ LangID: 9 }) }, 2: { cells: cellsOf({ LangID: 0x7c04 }) } } };
    const shape = shapeOf('1', { ...PLACED, LangID: 1031, Code: [0, 'Char.LangID[2]'] }, { sections: { Character: labels } });
    const file = await again(drawingOf([shape], { sheet: { cells: cellsOf({ DocLangID: 1041 }), sections: {} } }));
    expect(file.sheet!.cells['DocLangID']?.value).toBe('ja-JP');
    for (const doc of [file, await read(await write(file, 'vdx'))]) {
      const view = viewIn(doc, '1');
      expect(view.string('LangID')).toBe('de-DE');
      expect(['0', '1', '2'].map((row) => characterProps(view, row).language)).toEqual(['en-US', 'en', 'zh-Hant']);
    }
    expect(viewIn(file, '1', true).number('Code')).toBe(9);
  });

  test('a property with no language has a numeric LangID in VDX', async () => {
    const property = { rows: { Length: { cells: cellsOf({ LangID: 'x-none' }) } } };
    const file = await again(drawingOf([shapeOf('1', {}, { sections: { Property: property } })]));
    const legacy = await write(file, 'vdx');
    expect(text(legacy)).toContain('<LangID>0</LangID>');
    const copy = await read(legacy);
    expect(copy.pages[0]!.shapes[0]!.sections['Property']?.rows['Length']?.cells['LangID']?.value).toBe('x-none');
  });

  test('a language supplied only in the core properties or only on the document sheet survives conversion', async () => {
    const shape = shapeOf('1', { Width: [0, 'TheDoc!DocLangID'] }), drawing = drawingOf([shape], { properties: { language: 'de-DE' } });
    const data = await write(drawing), parts = readZip(data);
    expect(text(parts.get('visio/document.xml')!.read())).toContain('N="DocLangID" V="de-DE"');
    expect(text(parts.get('docProps/core.xml')!.read())).toContain('<dc:language>de-DE</dc:language>');
    const core = await read(await patched(drawing, { 'visio/document.xml': (xml) => xml.replace(/<Cell N="DocLangID"[^>]*\/>/, '') }));
    const sheet = await read(await patched(drawing, { 'docProps/core.xml': (xml) => xml.replace('<dc:language>de-DE</dc:language>', '') }));
    for (const doc of [core, sheet, await read(await write(drawing, 'vdx')), await read(await write(core, 'vdx'))]) {
      expect(doc.properties.language).toBe('de-DE');
      expect(doc.sheet?.cells['DocLangID']?.value).toBe('de-DE');
      expect(viewIn(doc, '1', true).number('Width')).toBe(1031);
    }
  });

  test('a language and script need not imply a country, and unknown regional numbers stay numeric', async () => {
    for (const [id, name] of [[4, 'zh-Hans'], [0x7804, 'zh'], [0x6c1a, 'sr-Cyrl'], [0x141a, 'bs-Latn-BA'], [0x7c14, 'nb'], [0x14, 'no'], [0x3c, 'ga']] as const) {
      expect(languageTag(id)).toBe(name);
      expect(languageId(name.toUpperCase())).toBe(id);
    }
    const file = await again(drawingOf([shapeOf('1', { LangID: 0xf009 })]));
    expect(file.pages[0]!.shapes[0]!.cells['LangID']?.value).toBe(0xf009);
  });

  test('hundreds of copies of a group of hundreds are refused', async () => {
    const drawing = drawingOf(Array.from({ length: 300 }, (_, i) => shapeOf(String(i + 1), {}, { type: 'group', master: '2' }))), many = Array.from({ length: 300 }, (_, i) => shapeOf(String(i + 2)));
    const masterOf = (shapes: typeof many) => [{ id: '2', name: 'Large', sheet: { cells: {}, sections: {} }, shapes: [shapeOf('1', {}, { type: 'group', shapes })] }];
    await expect(again({ ...drawing, masters: masterOf(many) })).rejects.toThrow('too many copies');
    expect((await again({ ...drawing, masters: masterOf(many.slice(0, 20)) })).pages[0]!.shapes).toHaveLength(300);
  });

  test('every picture written includes its type and a link to an existing part', async () => {
    const kinds = ['image/png', 'image/gif', 'image/tiff', 'image/jpeg', 'image/bmp', 'image/x-emf', 'image/wmf', 'image/vnd.ms-photo'];
    const media = Object.fromEntries(kinds.map((type, i) => [`file${i}.bin`, { type, data: Uint8Array.of(i) }]));
    const shapes = [...Object.keys(media), 'missing'].map((id, i) => shapeOf(String(i + 1), PLACED, {
      type: 'picture', image: { media: id, attributes: { ExtentX: '40' } },
    }));
    const warnings: string[] = [];
    const file = await write(drawingOf(shapes, { media }), 'vsdx', { onWarning: ({ message }) => warnings.push(message) });
    const doc = await read(file), images = doc.pages[0]!.shapes.map(({ image }) => image);
    expect(images.map((one) => one?.attributes?.['ForeignType'])).toEqual(['Bitmap', 'Bitmap', 'Bitmap', 'Bitmap', 'Bitmap', 'EnhMetaFile', 'MetaFile', 'Object', undefined]);
    expect(images.slice(0, -1).every((one) => one?.attributes?.['ExtentX'] === '40')).toBe(true);
    expect(images.at(-1)).toBeUndefined();
    expect(warnings).toEqual(['Shape 9 has no picture to embed']);
  });

  test('embedded controls and older Word objects keep their own relationships and preview images', async () => {
    const object = writeCfb({ entries: [['Data', Uint8Array.of(1, 2)]] }), image = Uint8Array.of(2, 3, 5);
    for (const [type, relation] of [['application/vnd.ms-office.activeX', 'activeXControlBinary'], ['application/msword', 'oleObject']] as const) {
      const drawing = drawingOf([shapeOf('1', PLACED, { type: 'picture', image: { object: 'object.bin', media: 'image1.emf', attributes: { ForeignType: 'Object' } } })], {
        media: {
          'object.bin': { type, data: object, relationships: [{ id: 'rId1', type: 'image', target: 'image1.emf' }] },
          'image1.emf': { type: 'image/x-emf', data: image },
        },
      });
      const data = await write(drawing), archive = Package.read(data), after = await read(data);
      expect(archive.related('/visio/pages/page1.xml', relation)).toMatch(/\/object\.bin$/);
      expect(after.pages[0]!.shapes[0]!.image).toEqual(drawing.pages[0]!.shapes[0]!.image);
      expect(after.media['object.bin']!.data).toEqual(object);
      expect(after.media['image1.emf']!.data).toEqual(image);
    }
  });

  test('a shape can supply the preview of an object without duplicating the relationship in the model', async () => {
    const data = writeCfb({ entries: [['Data', Uint8Array.of(1, 2)]] }), bytes = Uint8Array.of(5, 8, 13);
    const picture = shapeOf('1', PLACED, { type: 'picture', image: { object: 'book.bin', media: 'view.emf' } });
    const drawing = drawingOf([picture], { media: {
      'book.bin': { type: 'application/vnd.ms-excel', data },
      'view.emf': { type: 'image/x-emf', data: bytes },
    } });
    const file = await write(drawing), archive = Package.read(file);
    const object = archive.related('/visio/pages/page1.xml', 'oleObject')!;
    expect(archive.data(archive.related(object, 'image')!)).toEqual(bytes);
    const doc = await read(file);
    expect(doc.pages[0]!.shapes[0]!.image).toEqual({ ...picture.image, attributes: { ForeignType: 'Object' } });
    expect(doc.media['book.bin']!.data).toEqual(data);
  });

  test('an embedded object with no image relationship can carry its own preview without hiding another picture', async () => {
    const dib = bytesOf((out) => out.u32(40).u32(1).u32(1).u16(1).u16(24).zeros(24).bytes([0, 0, 255, 0]));
    const shown = bytesOf((out) => out.u32(0xffffffff).u32(8).u32(4).u32(1).zeros(20).u32(dib.length).bytes(dib));
    const object = writeCfb({ entries: [['\x02OlePres000', shown]] });
    const embedded = (id: string) => shapeOf(id, PLACED, { type: 'picture', image: { object: 'book.bin' } });
    const other = shapeOf('1', PLACED, { type: 'picture', image: { media: 'image1.bmp' } });
    const doc = await again(drawingOf([other, embedded('2'), embedded('3')], { media: {
      'book.bin': { type: 'application/vnd.ms-excel', data: object },
      'image1.bmp': { type: 'image/bmp', data: Uint8Array.of(2, 7) },
    } }));
    for (const file of [doc, await again(doc)]) {
      const [first, second, third] = file.pages[0]!.shapes.map(({ image }) => image!.media!);
      expect(second).toBe(third);
      expect(file.media[second!]!.data.subarray(14)).toEqual(dib);
      expect(file.media[first!]!.data).toEqual(Uint8Array.of(2, 7));
      expect(file.media['book.bin']!.data).toEqual(object);
    }
  });

  test('a preview only brings along its own background chain and comments', async () => {
    const drawing = createDrawing({ pages: [{}, {}, {}, {}, {}] });
    const pages = drawing.pages.map((page, i) => ({
      ...page, ...(i >= 2 && { background: true as const }), ...(i === 0 && { behind: '3' }), ...(i === 3 && { behind: '2' }),
    }));
    const comments = pages.map(({ id }) => ({ id: String(Number(id) + 1), page: id, author: 'A', text: 'Note' }));
    const data = await write({ ...drawing, pages, comments }), preview = await read(data, { first: 1 });
    expect(preview.pages.map(({ id }) => id)).toEqual(['0', '2', '3']);
    expect(pageCount(preview, 1)).toBe(2);
    expect(preview.comments!.map(({ page }) => page)).toEqual(['0', '2', '3']);
    expect((await read(data, { first: 0 })).comments).toBeUndefined();
    expect((await read(data)).comments).toHaveLength(5);
  });

  test('comment threads survive replies before their parent, ignoring cycles and cross-page links', async () => {
    const drawing = createDrawing({ pages: [{}, {}] });
    const comments = ['2', '3', undefined, '5', '4', '3'].map((parent, i) => ({
      id: String(i + 1), page: i === 5 ? '1' : '0', author: 'A', text: 'Note', ...(parent && { parent }),
    }));
    const after = await again({ ...drawing, comments });
    expect(after.comments!.map(({ parent }) => parent)).toEqual(['3', '3', undefined, undefined, undefined, undefined]);
  });

  test('everything in a sheet comes back as it was', async () => {
    const shape = shapeOf('7', { ...PLACED, Height: [1, 'Width*0.5'], Comment: 'a "b" <c>', LineWeight: 0.01 }, {
      name: 'Pumpe', universalName: 'Pump', sections: {
        Geometry1: { ...rowsOf(['MoveTo', { X: 0, Y: 0 }], ['LineTo', { X: [2, 'Width*1'], Y: 0 }]), cells: cellsOf({ NoFill: 0 }) }, Geometry2: rowsOf(['Ellipse', { X: 1, Y: 1 }]),
        User: { rows: { visVersion: { cells: { Value: { value: '15', unit: 'STR' }, Prompt: {} } } } }, Connection: { rows: { 0: { cells: cellsOf({ X: 1 }), name: 'Top' }, 3: { cells: {}, deleted: true } } }, Actions: { rows: {}, deleted: true },
      },
      text: richText([paragraph([run('Pump '), run('1', { style: '1' })]), paragraph([run('two')], { style: '1' })]),
    }), before = drawingOf([shape, shapeOf('8', { Broken: 3 }, { type: 'group', shapes: [shapeOf('9')] })]), after = await again(before);
    expect(after.pages[0]!.shapes[0]).toEqual({ ...shape, text: { blocks: [expect.objectContaining({ content: [run('Pump '), run('1', { style: '1' })] }), expect.objectContaining({ props: { style: '1' } })] } });
    expect(after.pages[0]!.shapes[1]!.shapes).toEqual([shapeOf('9')]);
    expect(after.styles).toEqual(before.styles);
    expect((await again(after)).pages).toEqual(after.pages);
    expect(await write(after)).toEqual(await write(after));
  });

  test('user cells with only LocalName are found by formulas and keep their names across formats', async () => {
    const shape = shapeOf('1', { Width: [1, '2*User.ScaleAdj'] }, { sections: {
      User: { rows: { ScaleAdj: { localName: 'ScaleAdj', cells: cellsOf({ Value: 3 }) },
        Extra: { localName: 'Zusatz', cells: cellsOf({ Value: 4 }) } } },
    } });
    const data = await patched(drawingOf([shape]), {
      'visio/pages/page1.xml': (xml) => xml.replace(' N="ScaleAdj"', ''),
    });
    const drawing = await read(data);
    for (const one of [drawing, await again(drawing), await read(await write(drawing, 'vdx'))]) {
      const view = viewAt(one, ['pages', 0, 'shapes', 0], true)!;
      expect(view.rows('User')).toEqual(['ScaleAdj', 'Extra']);
      expect(view.number('Width')).toBe(6);
    }
  });

  test('numbers stay as they were written', async () => {
    const data = await patched(drawingOf([shapeOf('1', { PinX: 77 })]), { 'visio/pages/page1.xml': (xml) => xml.replace(/V="77"/, 'V="1.50" U="MM" E="#REF!" F="No Formula"') }), { pages: [page] } = await read(data);
    expect(page!.shapes[0]!.cells['PinX']).toEqual({ value: '1.50', unit: 'MM', formula: 'No Formula', error: '#REF!' });
  });

  test('pages, backgrounds, layers and glue', async () => {
    const drawing = createDrawing({ pages: [{ name: 'Plan', width: 400, height: 300, shapes: [{ name: 'a', x: 10, y: 10, width: 50, height: 30, text: 'A' }, { name: 'b', x: 200, y: 100, width: 50, height: 30 }], lines: [{ from: 'a', to: 'b', text: 'yes' }] }, { name: 'Behind' }], properties: { title: 'Plant', author: 'Ann' } });
    const [first, second] = drawing.pages, given: VisioDocument = { ...drawing, pages: [{ ...first!, behind: second!.id }, { ...second!, background: true }] }, back = await again(given);
    expect(back.pages.map(({ name, behind, background }) => [name, behind, background])).toEqual([['Plan', second!.id, undefined], ['Behind', undefined, true]]);
    expect(back.pages[0]!.connects).toEqual(first!.connects);
    expect(back.pages[0]!.shapes.map(({ cells }) => cells)).toEqual(first!.shapes.map(({ cells }) => cells));
    expect([back.properties.title, back.properties.author]).toEqual(['Plant', 'Ann']);
  });

  test('every kind of file is what it says', async () => {
    for (const format of VISIO_FORMATS.filter((one) => /^vs[dst][xm]$/.test(one))) { // the packages
      const data = await write(createDrawing(), format), types = text(readZip(data).get('[Content_Types].xml')?.read());
      expect(types, format).toMatch(new RegExp(`ms-visio\\.${{ d: 'drawing', t: 'template', s: 'stencil' }[format[2]!]}\\.${format.endsWith('m') ? 'macroEnabled\\.' : ''}main\\+xml`));
      expect((await read(data)).pages, format).toHaveLength(1);
    }
  });

  test('with a password', async () => {
    const data = await write(createDrawing({ pages: [{ name: 'Secret' }] }), 'vsdx', { password: 'open' });
    expect((await read(data, { password: 'open' })).pages[0]!.name).toBe('Secret');
    await expect(read(data)).rejects.toMatchObject({ reason: 'password' });
  });

  test('what is not known is kept, and does not wander about', async () => {
    const data = await patched(drawingOf([shapeOf('1')]), {
      'visio/document.xml': (xml) => xml.replace(/<\/VisioDocument>/, '<Odd a="1"><b/></Odd></VisioDocument>'),
      'visio/pages/page1.xml': (xml) => xml.replace(/<\/PageContents>/, '<Strange x="2"/></PageContents>'),
    }), once = await read(data), twice = await again(once);
    expect(once.extra).toContain('Odd');
    expect(once.pages[0]!.contentExtra).toContain('Strange');
    expect([twice.extra, twice.pages]).toEqual([once.extra, once.pages]);
    expect(await write(twice)).toEqual(await write(once));
  });

  test('a file that is damaged says what is wrong with it', async () => {
    await expect(read(await patched(createDrawing(), { 'visio/document.xml': () => '<nothing/>' }))).rejects.toMatchObject({ reason: 'damaged' });
  });
});

test('letters that say themselves how they look get rows for that, and share them', async () => {
  const { pages: [page], ...rest } = createDrawing({ pages: [{ shapes: [{ x: 0, y: 0, width: 99, height: 30, text: 'one two one' }] }] }), drawing = { ...rest, pages: [page!] }, path = ['pages', 0, 'shapes', 0, 'text'];
  const bold = (document: VisioDocument, from: number, to: number) => applyAll(document, formatText(document, select(path, from, to), { bold: true, color: { rgb: '112233' } }).ops);
  const changed = bold(bold(drawing, 0, 3), 8, 11), back = await again(changed), view = viewAt(back, ['pages', 0, 'shapes', 0])!;
  expect((view.text!.blocks[0] as unknown as { content: unknown }).content).toEqual([run('one', { style: '1' }), run(' two '), run('one', { style: '1' })]);
  expect(characterProps(view, '1')).toMatchObject({ bold: true, color: { rgb: '112233' }, size: characterProps(view).size });
  expect(changed.pages[0]!.shapes[0]!.sections['Character']).toBeUndefined(); // only the file has them
});
