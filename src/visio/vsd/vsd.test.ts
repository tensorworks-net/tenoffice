import { describe, expect, test } from 'vitest';
import { fromBase64 } from '../../core/base64.ts';
import type { Warning } from '../../core/document/document.ts';
import { writeOleProperties } from '../../core/document/ole-properties.ts';
import { DocumentError } from '../../core/error.ts';
import { bytesOf, type Writer } from '../../core/ole/biff/bytes.ts';
import { sniff } from '../../core/package/sniff.ts';
import { writeCfb } from '../../core/package/cfb.ts';
import { plainText, type RichText } from '../../core/text/text.ts';
import { read as openDrawing, write } from '../files.ts';
import { placeOf } from '../formula/parse.ts';
import type { VisioDocument, VisioField, VisioShape } from '../model.ts';
import { viewIn } from '../testing.ts';
import { readContainer } from './container.ts';
import { read } from './read.ts';
import { cells, drawingWith, fileOf, holder, list, oldRowsOf, part, record, stream, streamOf, type Node, type TestRecord } from './testing.ts';

const PLACE = { PinX: [0x41, 2], PinY: [0x41, 3], Width: [0x46, 4], Height: [0x20, 1] } as const, IN = 0x41;
const group = (version: number, type: number, given: Parameters<typeof cells>[2], formulas?: Parameters<typeof cells>[3]): TestRecord => record(type, 0, cells(version, type, given, formulas));
const place = (version: number): TestRecord => holder(0x68, 0, [group(version, 0x9b, PLACE)]);
const formula = (write: (out: Writer) => Writer): Uint8Array => bytesOf((out) => { write(out).u8(0xfe); });

// What a shape is a copy of, and its styles.
const head = (master = -1, shape = -1, styles: readonly number[] = [-1, -1, -1]) => (out: Writer): void => { out.zeros(10).u32(master).zeros(4).u32(shape).zeros(4).u32(styles[0]!).zeros(4).u32(styles[1]!).zeros(4).u32(styles[2]!).zeros(20); };
const shape = (id: number, inside: readonly TestRecord[], { type = 0x48, of = head() as (out: Writer) => void, order = [] as readonly number[] } = {}): TestRecord => holder(type, id, inside, of, order);
const order = (...ids: readonly number[]): TestRecord => holder(0x65, 0, ids.map((id, i) => record(0x83, i + 1, (out) => { out.u32(id).zeros(6); })), undefined, ids.map((_, i) => i + 1));
const names = (...of: readonly (readonly [name: number, of: number])[]): (out: Writer) => void => (out) => { out.u32(of.length); for (const [name, one] of of) out.u32(name).u32(name).u32(one).u8(0); };
const text = (version: number, letters: string): TestRecord => record(0x0e, 0, (out) => { out.zeros(8); if (version < 11) out.latin(`${letters}\0`); else out.utf16(`${letters}\0`); });
const words = (version: number, letters: string): Node => part(0x33, (out) => { out.zeros(4); if (version < 11) out.latin(`${letters}\0`); else out.utf16(`${letters}\0`); });

const page = (version: number, shapes: readonly TestRecord[], sheet: readonly TestRecord[] = []): TestRecord =>
  holder(0x15, 0, [holder(0x46, 0, [holder(0x68, 0, [group(version, 0x92, { PageWidth: [IN, 11], PageHeight: [IN, 8.5] })]), ...sheet], head()), ...shapes], (out) => { out.u32(-1 >>> 0).zeros(20); });
const drawing = (version: number, pages: readonly (Node | undefined)[], more: readonly Node[] = [], front = pages.map((_, i) => i)): Uint8Array => fileOf(version, list(0x14, [...more, list(0x27, pages, { order: front })]));
const one = (version: number, ...shapes: readonly TestRecord[]): Uint8Array => drawing(version, [stream(0x15, page(version, shapes))]);

const opened = (data: Uint8Array): { drawing: VisioDocument; warnings: string[] } => { const warnings: string[] = [], onWarning = ({ message }: Warning): void => { warnings.push(message); }; return { drawing: read(data, { onWarning }), warnings }; };
const shown = (text: RichText | undefined): string => plainText(text!, (embed) => (embed as VisioField).text);
const shapesOf = (data: Uint8Array): readonly VisioShape[] => read(data).pages[0]!.shapes;

describe('pages and shapes', () => {
  test('pages with their size, and shapes with their cells, from the back to the front', () => {
    const shapes = [shape(5, [place(11)]), shape(8, []), shape(6, [])], data = drawing(11, [stream(0x15, page(11, shapes, [order(8, 5, 6), record(0xc9, -1, names([1, 5]))]))], [list(0x32, [undefined, words(11, 'Pumpe')])]);
    const { drawing: { pages: [first], masters }, warnings } = opened(data);
    expect(first!.sheet.cells).toMatchObject({ PageWidth: { value: 11, unit: 'IN' }, PageHeight: { value: 8.5, unit: 'IN' } });
    expect(first!.shapes.map(({ id }) => id)).toEqual(['8', '5', '6']);
    expect(first!.shapes[1]).toMatchObject({ type: 'shape', name: 'Pumpe', cells: { PinX: { value: 2, unit: 'IN' }, Width: { value: 4, unit: 'MM' }, Height: { value: 1 } } });
    expect([masters, warnings]).toEqual([[], []]);
  });

  test('callouts and their targets keep both sides of their relationships', async () => {
    const linked = (id: number, kind: number, other: number) => {
      const relationships = formula((out) => out.u8(0x62).u16(kind)
        .u8(0x76).u16(0x400).u32(0).u32(other).u32(0xffffffff).u16(0xffff).u8(0)
        .u8(0x81).u32(2).u32(0x4000007a).u8(0x81).u32(1).u32(0x40000008));
      return shape(id, [holder(0x68, 0, [group(11, 0xbf, {}, { Relationships: relationships })])]);
    };
    const drawing = read(one(11, linked(1, 3, 15), linked(15, 6, 1)));
    for (const copy of [drawing, await openDrawing(await write(drawing)), await openDrawing(await write(drawing, 'vdx'))]) {
      expect(copy.pages[0]!.shapes.map((shape) => shape.cells['Relationships'])).toEqual([
        { value: 0, formula: 'SUM(DEPENDSON(3,Sheet.15!SheetRef()))' },
        { value: 0, formula: 'SUM(DEPENDSON(6,Sheet.1!SheetRef()))' },
      ]);
    }
  });

  test('a small one with nothing but texts, of either kind', () => {
    for (const version of [6, 11] as const) expect(shapesOf(drawingWith(version, ['Pump', 'Tank'])).map(({ text, cells }) => [plainText(text!).trim(), cells['PinY']?.value])).toEqual([['Pump', 9], ['Tank', 7.5]]);
  });

  test('the fill has the first of the three styles, and the line the second: a white cover without a line hides what is behind it', () => {
    const style = (id: number, inside: readonly TestRecord[]): TestRecord => holder(0x4a, id, [holder(0x68, 0, inside)], head()), styles = holder(0x1a, 0, [style(0, [group(11, 0x85, { LinePattern: 1 }), group(11, 0x86, { FillPattern: 1 })]), style(2, [group(11, 0x85, { LinePattern: 0 }), group(11, 0x86, { FillPattern: 0 })])]);
    const found = read(drawing(11, [stream(0x15, page(11, [shape(1, [place(11)], { of: head(-1, -1, [0, 2, 0]) })]))], [stream(0x1a, styles)])), view = viewIn(found, '1');
    expect(found.pages[0]!.shapes).toMatchObject([{ fillStyle: '0', lineStyle: '2', textStyle: '0' }]);
    expect([view.number('FillPattern'), view.number('LinePattern')]).toEqual([1, 0]);
  });

  test('packed parts are the same', () => {
    const shapes = [shape(5, [place(11), text(11, 'a text of some length')])], packed = drawing(11, [{ ...stream(0x15, page(11, shapes)), isPacked: true }]);
    expect(read(packed)).toEqual(read(one(11, ...shapes)));
    expect(plainText(shapesOf(packed)[0]!.text!)).toBe('a text of some length');
  });

  test('every combination of literal bytes and runs can precede a final partial group', () => {
    const parts = Array.from({ length: 256 }, (_, flags) => {
      const input = [flags], output: number[] = [];
      for (let bit = 0; bit < 8; bit++) {
        if (flags >> bit & 1) { input.push(65 + bit); output.push(65 + bit); }
        else { input.push(0, 0x40 + bit); output.push(...Array<number>(3 + bit).fill(0)); } // from the empty ring
      }
      input.push(255, 1, 2, 3, 4, 5, 6, 7, 8, 3, 9, 10);
      output.push(1, 2, 3, 4, 5, 6, 7, 8, 9, 10);
      return { node: part(0x0c, Uint8Array.from(input), { format: 2 }), expected: Uint8Array.from(output.slice(4)) };
    });
    const { root, open } = readContainer(streamOf(11, list(0x14, parts.map(({ node }) => node))));
    expect(root.parts.map((one) => open(one)!.data)).toEqual(parts.map(({ expected }) => expected));
  });

  test('the same packed picture in several masters shares storage, even across a different picture', () => {
    const bytes = Uint8Array.from({ length: 1024 }, (_, i) => (i * i * 17) >> 8), other = bytes.slice();
    other[512] = 1;
    const image = (data: Uint8Array): Node => part(0x0c, data, { isPacked: true });
    const { root, open } = readContainer(streamOf(11, list(0x14, [image(bytes), image(other), image(bytes)])));
    const [first, second, third] = root.parts.map((one) => open(one)!.data);
    expect(first).toEqual(bytes);
    expect(second).toEqual(other);
    expect(third).toBe(first);
  });

  test('binary controls and embedded files keep their kind and original size (poi/visio_with_embeded and tdf105432)', async () => {
    const object = writeCfb({ entries: [['Contents', Uint8Array.of(1, 2, 3)]] });
    const foreign = (flags: number, id: number) => shape(id, [
      holder(0x68, 0, [record(0x98, 0, (out) => out.zeros(36).u16(2).u16(flags).zeros(3).f64(2.75).f64(0.875).u8(1).zeros(2))]),
      holder(0x0d, 0, [record(0x1f, 0, object)]),
    ], { type: 0x4e });
    for (const version of [6, 11]) {
      const drawing = read(one(version, foreign(0x8002, 1), foreign(0x8008, 2), foreign(0xc002, 3)));
      for (const doc of [drawing, await openDrawing(await write(drawing)), await openDrawing(await write(drawing, 'vdx'))]) {
        const images = doc.pages[0]!.shapes.map(({ image }) => image!);
        expect(images.map(({ attributes }) => attributes)).toEqual(['33280', '33792', '49664'].map((ObjectType) => ({
          ForeignType: 'Object', ObjectType, ObjectWidth: '2.75', ObjectHeight: '0.875',
        })));
        expect(doc.media[images[1]!.object!]!.type).toBe('application/vnd.ms-office.activeX');
        for (const image of images) expect(doc.media[image.object!]!.data).toEqual(object);
      }
    }
  });

  test('binary metafiles keep their mapping and bitmap compression stays with the bitmap', async () => {
    const emf = bytesOf((out) => out.u32(1).u32(88).zeros(24).u32(2540).u32(1270).u32(0x464d4520).zeros(44).u32(14).u32(20).zeros(8).u32(20));
    const dib = bytesOf((out) => out.u32(40).u32(1).u32(1).u16(1).u16(24).zeros(24).bytes([0, 0, 255, 0]));
    const picture = (id: number, data: Uint8Array, details: (out: Writer) => void) => shape(id, [
      holder(0x68, 0, [record(0x98, 0, (out) => details(out.zeros(36)))]), record(0x0c, 0, data),
    ], { type: 0x4e });
    const drawing = read(one(11, picture(1, emf, (out) => out.u16(4).u16(8).u16(166).u16(67).zeros(18)),
      picture(2, dib, (out) => out.u16(1).u16(0).u8(0x21).f64(0.05).zeros(13))));
    for (const doc of [drawing, await openDrawing(await write(drawing)), await openDrawing(await write(drawing, 'vdx'))]) {
      expect(doc.pages[0]!.shapes.map(({ image }) => image?.attributes)).toEqual([
        { ForeignType: 'EnhMetaFile', MappingMode: '8', ExtentX: '166', ExtentY: '67' },
        { ForeignType: 'Bitmap', CompressionLevel: '0.05' },
      ]);
    }
  });

  test('pages in their order, and those that only lie behind others after them', () => {
    const behind = holder(0x15, 0, [holder(0x46, 0, [], head())], (out) => { out.u32(2).zeros(20); }), data = drawing(11, [stream(0x15, behind), stream(0x15, page(11, [])), stream(0x15, page(11, []))], [], [1, 0]);
    expect(read(data).pages.map(({ id, background, behind }) => [id, background, behind])).toEqual([['1', undefined, undefined], ['0', undefined, '2'], ['2', true, undefined]]);
  });

  test('a binary preview follows background links once and retains the full foreground page count', async () => {
    const count = record(0xa1, 1, cells(11, 0xa1, { Value: 0, UICat: 5, UICod: 2 }));
    const linked = (id: number, behind: number) => stream(0x15, holder(0x15, 0, [
      holder(0x46, 0, [], head()), shape(id, [holder(0x66, 0, [count])]),
    ], (out) => { out.u32(behind).zeros(20); }));
    const file = drawing(11, [linked(1, 3), linked(2, 4), linked(3, 3), linked(4, 2), linked(5, 2)], [], [0, 1]);
    const preview = await openDrawing(file, { first: 1 });
    expect(preview.pages.map(({ id }) => id)).toEqual(['0', '2', '3']);
    expect(viewIn(preview, '1', true).number(placeOf('Value', 'Field', '0'))).toBe(2);
    expect(read(file, { first: 0 }).pages).toEqual([]);
    expect(read(file, { first: 2 }).pages).toEqual(read(file).pages);
  });

  test('the first page can be previewed without touching a damaged later part', () => {
    const lost = { ...stream(0x15, page(11, [])), pointer: [0x7fffffff, 100] as const };
    const file = drawing(11, [stream(0x15, page(11, [shape(1, [])])), lost]);
    const warnings: Warning[] = [];
    const preview = read(file, { first: 1, onWarning: (warning) => { warnings.push(warning); } });
    expect(preview.pages[0]!.shapes[0]!.id).toBe('1');
    expect(warnings).toEqual([]);
  });

  test('groups hold the shapes that their lists name, each of which stands in one place', () => {
    const inner = shape(2, [order(3, 1, 3)], { type: 0x47 }), outer = shape(1, [order(2)], { type: 0x47 });
    expect(shapesOf(one(11, outer, inner, shape(3, [])))).toMatchObject([{ id: '1', type: 'group', shapes: [{ id: '2', shapes: [{ id: '3' }] }] }]);
  });

  test('what a program kept in a shape does not hide what comes after it', () => {
    const texts = [0x10, 0x11, 0x12].map((type, i) => record(type, i, (out) => { out.zeros(2).utf16(`<${i}>\0`); })), [first, second] = shapesOf(one(11, shape(1, texts), shape(2, [])));
    expect(first!.extra).toBe('<vis:Data1>&lt;0&gt;</vis:Data1><vis:Data2>&lt;1&gt;</vis:Data2><vis:Data3>&lt;2&gt;</vis:Data3>');
    expect(second!.id).toBe('2');
  });

  test('rows of geometry in their order, with splines whose numbers are apart', () => {
    const curve = record(0xd1, 9, (out) => { out.zeros(16).f64(1).u16(3).u8(0).u8(1).u32(1).f64(0.5).f64(0.25).f64(0).f64(1); }), nurbs = cells(11, 0xc3, { X: 4, Y: 1, A: 1, B: 1, C: 0, D: 1 });
    new DataView(nurbs.buffer).setInt32(55, 9, true);
    const line = cells(11, 0x8b, { X: 2, Y: 0 }), start = cells(11, 0x8a, { X: 0, Y: 0 }), geometry = holder(0x6c, 7, [record(0x89, 0, cells(11, 0x89, { NoFill: 1 })), record(0xc3, 3, nurbs), record(0x8b, 2, line), record(0x8a, 1, start)], undefined, [1, 2, 3]);
    const { Geometry1 } = shapesOf(one(11, shape(1, [holder(0x2c, 0, [curve]), geometry], { order: [7] })))[0]!.sections;
    expect(Geometry1!.cells!['NoFill']).toEqual({ value: 1 });
    expect(Object.values(Geometry1!.rows).map(({ type }) => type)).toEqual(['MoveTo', 'LineTo', 'NURBSTo']);
    expect(Geometry1!.rows['2']!.cells['E']).toMatchObject({ value: 'NURBS(1,3,0,1,0.5,0.25,0,1)', unit: 'NURBS' });
  });
});

describe('cells', () => {
  const cellsOf = (...records: readonly TestRecord[]): VisioShape['cells'] => shapesOf(one(11, shape(1, [holder(0x68, 0, records)])))[0]!.cells;
  const user = (data: Uint8Array): unknown => shapesOf(one(11, shape(1, [holder(0x67, 0, [record(0xb4, 1, data)])])))[0]!.sections['User']!.rows['Row_1']!.cells['Value'];

  test('formulas beside values, and constants that are none', () => {
    const half = formula((out) => out.u8(0x75).u32(0x60000002).u8(0x20).f64(0.5).u8(0x05)), five = formula((out) => out.u8(IN).f64(5));
    expect(cellsOf(group(11, 0x9b, { LocPinX: [IN, 1], Width: [IN, 5] }, { LocPinX: half, Width: five }))).toMatchObject({ LocPinX: { value: 1, unit: 'IN', formula: 'Width*0.5' }, Width: { value: 5, unit: 'IN' } });
  });

  test('width and height scales share numbers without confusing dimensions, units or operators', () => {
    const scale = (id: number, operator = 5, unit = 0x20): Uint8Array => formula((out) => out.u8(0x75).u32(0x60000000 + id).u8(unit).f64(1).u8(operator));
    const found = cellsOf(group(11, 0x9b, PLACE, {
      PinX: scale(2), PinY: formula((out) => out.u8(0x75).u32(0x60000003).u8(0x62).u16(1).u8(5)),
      LocPinX: scale(2, 5, IN), LocPinY: scale(3, 3), Angle: scale(1),
    }));
    expect(found).toMatchObject({ PinX: { formula: 'Width*1' }, PinY: { formula: 'Height*1' }, LocPinX: { formula: 'Width*1IN' }, LocPinY: { formula: 'Height+1' }, Angle: { formula: 'PinY*1' } });
  });

  test('the currency ID in a stencil cost is not part of its amount', () => {
    const cy = formula((out) => out.u8(0x20).f64(0).u8(0x60).u8(3).utf16('USD\0').u8(0x81).u32(2).u32(0x40000097));
    const data = cells(11, 0xb4, { Value: [0x6e, 0] }, { Value: cy });
    data[8] = 11;
    expect(user(data)).toEqual({ value: '0.0000USD', formula: 'CY(0,"USD")', unit: 'CY' });
  });

  test.each([5, 6, 11])('Visio %i keeps hidden shape data separate from the ask-on-drop flag (tdf#165700)', async (version) => {
    const property = (id: number, flags: number): TestRecord => {
      const data = new Uint8Array(version === 5 ? 26 : 36);
      data[version === 5 ? 19 : 27] = flags;
      data[version === 5 ? 24 : 32] = 0xc0; // the shape specifies both cells
      if (version === 11) data[33] = 1;
      return record(0xb6, id, data);
    };
    const group = holder(0x6d, 0, [property(1, 1), property(2, 2), property(3, 4)]);
    const file = read(one(version, shape(1, [group])));
    for (const doc of [file, await openDrawing(await write(file))]) {
      const rows = Object.values(doc.pages[0]!.shapes[0]!.sections['Property']!.rows);
      expect(rows.map(({ cells }) => [cells['Invisible']!.value, cells['Verify']!.value])).toEqual([[1, 0], [0, 1], [0, 0]]);
      if (version === 11) expect(rows.map(({ cells }) => cells['DataLinked']!.value)).toEqual([0, 0, 1]);
    }
  });

  test('linked amounts read the signed currency cache, including cents and digits beyond a double', async () => {
    const amount = (id: number, bytes: number[]): TestRecord => {
      const ref = formula((out) => out.u8(0x74).u32(0x60000002).u32(5));
      const row = cells(11, 0xb6, { Value: [0x6e, 0], Type: 7 }, { Value: ref });
      row.set(bytes, 1);
      return record(0xb6, id, row);
    };
    const rows = holder(0x6d, 0, [
      amount(1, [0xb0, 0xcb, 0xfc, 0xff, 0xff, 0xff, 0x7f, 11]),
      amount(2, [0x20, 0xe5, 0x3b, 0x2d, 0, 0, 0, 11]),
      amount(3, [1, 0, 0, 0, 0, 0, 0x20, 10]),
      amount(4, [0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0x7f, 15]),
    ]);
    const file = read(one(11, shape(1, [rows])));
    for (const doc of [file, await openDrawing(await write(file)), await openDrawing(await write(file, 'vdx'))]) {
      const actual = Object.values(doc.pages[0]!.shapes[0]!.sections['Property']!.rows).map(({ cells }) => cells['Value']);
      expect(actual).toEqual(['-21.0000USD', '75890.0000USD', '900719925474.0993EUR', '-0.0001CAD'].map((value) => ({ value, formula: 'Sheet.5!Width', unit: 'CY' })));
    }
  });

  test('the stacking level of containers and callouts is a signed word, including free positioning', async () => {
    const layout = (id: number, level?: number): TestRecord => {
      const data = new Uint8Array(38);
      if (level !== undefined) {
        new DataView(data.buffer).setInt16(15, level, true);
        data[34] = 0x40;
      }
      return shape(id, [holder(0x68, 0, [record(0xbf, 0, data)])]);
    };
    const levels = [-32000, -25000, 0, 25000, -32768, undefined];
    const file = read(one(11, ...levels.map((level, i) => layout(i + 1, level))));
    for (const doc of [file, await openDrawing(await write(file)), await openDrawing(await write(file, 'vdx'))]) {
      expect(doc.pages[0]!.shapes.map(({ cells }) => cells['DisplayLevel']?.value)).toEqual(levels);
    }
  });

  test('Visio 2010 submenus keep child flags separate from group separators after either XML conversion', async () => {
    const action = (id: number, flags: number, mask: number): TestRecord => {
      const data = new Uint8Array(57);
      data[23] = flags;
      data[53] = 0xf0;
      data[54] = mask;
      return record(0xa9, id, data);
    };
    const group = holder(0x6e, 0, [action(1, 4, 3), action(2, 8, 3), action(3, 12, 3), action(4, 0, 1)]);
    const file = read(one(11, shape(1, [group])));
    for (const doc of [file, await openDrawing(await write(file)), await openDrawing(await write(file, 'vdx'))]) {
      const rows = Object.values(doc.pages[0]!.shapes[0]!.sections['Actions']!.rows);
      expect(rows.map(({ cells }) => [cells['BeginGroup']!.value, cells['FlyoutChild']?.value])).toEqual([[1, 0], [0, 1], [1, 1], [0, undefined]]);
    }
  });

  test('hidden timeline properties follow the document setting when recalculated', () => {
    const setting = holder(0x67, 0, [record(0xc9, -1, names([0, 1])), record(0xb4, 1, cells(11, 0xb4, { Value: 0 }))]);
    const document = stream(0x31, holder(0x31, 0, [holder(0x4f, 0, [setting])]));
    const hidden = formula((out) => out.u8(0x76).u16(4).u32(0xffffffff).u32(0).u32(0).u8(0xf2).u8(0).u8(0xc0).u8(0x80).u32(0x4000001f));
    const date = cells(11, 0xb6, { Value: [0x28, 45353], Type: 5, Invisible: 0 }, { Invisible: hidden });
    const row = holder(0x6d, 0, [record(0xc9, -1, names([1, 1])), record(0xb6, 1, date)]);
    const data = drawing(11, [stream(0x15, page(11, [shape(1, [row])]))], [document, list(0x32, [words(11, 'visTLShowProps'), words(11, 'Start')])]);
    const opened = read(data), invisible = placeOf('Invisible', 'Property', 'Start');
    expect(viewIn(opened, '1').number(invisible)).toBe(0);
    expect(viewIn(opened, '1', true).number(invisible)).toBe(1);
  });

  test('locks are one or nothing, and colors a number of the list or their own', () => {
    const line = cells(11, 0x85, { LineColor: 255 });
    line.set([0x12, 0xab, 0xff], 10);
    expect(cellsOf(group(11, 0xa0, { LockAspect: 16, LockWidth: 0 }), record(0x85, 0, line), group(11, 0x86, { FillForegnd: 4 }))).toMatchObject({ LockAspect: { value: 1 }, LockWidth: { value: 0 }, LineColor: { value: '#12abff' }, FillForegnd: { value: 4 } });
  });

  test('values that are more than a number', () => {
    const object = (kind: number, write: (out: Writer) => void): Uint8Array => bytesOf((out) => { const inside = bytesOf(write); out.bytes(cells(11, 0xb4, { Value: [0xe9, 0] })).u32(6 + 16 + inside.length).u8(4).u8(0).u8(kind).zeros(15).bytes(inside); });
    expect(user(object(0x84, (out) => out.bytes([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16])))).toMatchObject({ value: '{04030201-0605-0807-090A-0B0C0D0E0F10}', unit: 'GUID' });
    expect(user(object(0x85, (out) => out.u8(IN).f64(6).u8(IN).f64(3)))).toMatchObject({ value: 'PNT(6,3)', unit: 'PNT' });
    expect(user(object(0x83, (out) => out.f64(144).u8(0x42).u8(2)))).toMatchObject({ value: 144, unit: 'FT^2' });
    expect(user(object(0x99, (out) => out.zeros(20)))).toBeUndefined();
    expect(user(cells(11, 0xb4, { Value: [0x28, 40_000.5] }))).toMatchObject({ value: '2009-07-06T12:00:00', unit: 'DATE' });
    expect(user(cells(11, 0xb4, { Value: [0x20, Number.NaN] }))).toBeUndefined();
  });

  test('texts of cells stand apart', () => {
    const texts = holder(0x2c, 0, [record(0x2d, 3, (out) => { out.utf16('Höhe\0'); })]), rows = holder(0x67, 0, [record(0xb4, 1, cells(11, 0xb4, { Value: [0xe8, 3], Prompt: -4 }))]);
    expect(shapesOf(one(11, shape(1, [texts, rows])))[0]!.sections['User']!.rows['Row_1']!.cells).toEqual({ Value: { value: 'Höhe', unit: 'STR' }, Prompt: { value: '', unit: 'STR' } });
  });
});

describe('text', () => {
  const run = (version: number, id: number, letters: number, more: Parameters<typeof cells>[2]): TestRecord => { const data = cells(version, 0x94, more); new DataView(data.buffer).setUint32(0, letters, true); return record(0x94, id, data); };

  test('rows count the letters that they are for, and the last one all that are left', () => {
    const rows = holder(0x69, 0, [run(11, 2, 4, { Style: 1 }), run(11, 5, 0, { Style: 2 })], undefined, [2, 5]), [{ text: found, sections }] = shapesOf(one(11, shape(1, [rows, text(11, 'boldslanted')]))) as [VisioShape];
    expect(found!.blocks).toMatchObject([{ content: [{ text: 'bold', props: {} }, { text: 'slanted', props: { style: '1' } }] }]);
    expect(sections['Character']!.rows).toMatchObject({ 0: { cells: { Style: { value: 1 } } }, 1: { cells: { Style: { value: 2 } } } });
  });

  test('fields show what their value comes to', () => {
    const picture = (which: number): Uint8Array => formula((out) => out.u8(0x62).u16(which).u8(0x7a).u32(0x400000c2)), data = cells(11, 0xa1, { Value: [0x45, 1 / 2.54], Format: [0xe8, -1] }, { Format: picture(5) }), area = bytesOf((out) => {
      out.bytes(cells(11, 0xa1, { Value: [0xe9, 0], Format: [0xe8, -1] }, { Format: picture(1) })).u32(6 + 26).u8(4).u8(0).u8(0x83).zeros(15).f64(288).u8(0x42).u8(2);
    });
    const [{ text: found }] = shapesOf(one(11, shape(1, [holder(0x66, 0, [record(0xa1, 1, data), record(0xa1, 2, area)]), text(11, 'as wide as \ufffc of \ufffc')]))) as [VisioShape];
    expect(shown(found)).toBe('as wide as 1.0 cm of 2 ft.^2');
  });

  test('last saved dates and the unsigned custom field codes of Visio XML (tdf#76829, tdf#165700)', async () => {
    const date = cells(11, 0xa1, { Value: [0x28, 45353], UICod: 4, UIFmt: 201 }, { Value: formula((out) => out.u8(0x7a).u32(0x400000a9)) });
    const custom = cells(11, 0xa1, { UICod: 255, UIFmt: 254 });
    const file = read(one(11, shape(1, [holder(0x66, 0, [record(0xa1, 1, date), record(0xa1, 2, custom)])])));
    for (const doc of [file, await openDrawing(await write(file)), await openDrawing(await write(file, 'vdx'))]) {
      const result = doc.pages[0]!.shapes[0]!.sections['Field']!.rows;
      expect(result['0']!.cells).toMatchObject({ Value: { value: '2024-03-02T00:00:00', formula: 'DOCLASTSAVE()' }, UICod: { value: 4 }, UIFmt: { value: 201 } });
      expect(result['1']!.cells).toMatchObject({ UICod: { value: 255 }, UIFmt: { value: 254 } });
    }
  });

  test('document locale and script-specific font selections use their own fields', async () => {
    const language = new Uint8Array(43), character = new Uint8Array(88);
    language.set([0x07, 0x04], 5);
    language[41] = 8;
    character[37] = 1;
    character[39] = 2;
    character[86] = 0x18;
    const font = (name: string): Node => part(0xd7, (out) => out.zeros(4).utf16(name + '\0'));
    const fonts = list(0xd8, [undefined, font('MS Mincho'), font('Tahoma')]);
    const document = stream(0x31, holder(0x31, 0, [holder(0x4f, 0, [holder(0x68, 0, [record(0xbc, 0, language)])])]));
    const run = holder(0x69, 0, [record(0x94, 0, character)]);
    const file = read(drawing(11, [stream(0x15, page(11, [shape(1, [run])]))], [document, fonts]));
    for (const doc of [file, await openDrawing(await write(file))]) {
      expect(doc.properties.language).toBe('de-DE');
      expect(doc.sheet!.cells['DocLangID']!.value).toBe('de-DE');
      expect(doc.pages[0]!.shapes[0]!.sections['Character']!.rows['0']!.cells).toMatchObject({ AsianFont: { value: 'MS Mincho' }, ComplexScriptFont: { value: 'Tahoma' } });
    }
  });

  test('the preview lock is a single bit beside the markup flags, quality and scope are separate bytes', async () => {
    for (const flags of [0x02, 0x0a, 0x05]) {
      const properties = record(0xbc, 0, (out) => out.u8(2).u8(flags).u8(1).u8(2).zeros(35).u32(0x8061f));
      const document = stream(0x31, holder(0x31, 0, [holder(0x4f, 0, [holder(0x68, 0, [properties])])]));
      const input = read(drawing(11, [stream(0x15, page(11, []))], [document]));
      for (const doc of [input, await openDrawing(await write(input)), await openDrawing(await write(input, 'vdx'))]) {
        expect(doc.sheet?.cells).toMatchObject({
          LockPreview: { value: flags & 1 }, AddMarkup: { value: flags >> 2 & 1 }, ViewMarkup: { value: flags >> 3 & 1 },
          PreviewQuality: { value: 1 }, PreviewScope: { value: 2 },
        });
      }
    }
  });

  test('each field uses the language of its own character run', () => {
    const rows = holder(0x69, 0, [run(11, 2, 2, { LangID: 1031 }), run(11, 5, 0, { LangID: 1033 })], undefined, [2, 5]);
    const data = cells(11, 0xa1, { Value: [0x41, 45353], Format: [0xe8, -1] }, { Format: formula((out) => out.u8(0x62).u16(200).u8(0x7a).u32(0x400000c2)) });
    const [{ text: found }] = shapesOf(one(11, shape(1, [rows, holder(0x66, 0, [record(0xa1, 1, data), record(0xa1, 2, data)]), text(11, '\ufffc \ufffc')]))) as [VisioShape];
    expect(shown(found)).toBe('02.03.2024 3/2/2024');
  });

  test('a length in the unit of the drawing is shown in that of the page', () => {
    const field = record(0xa1, 1, cells(11, 0xa1, { Value: [0x40, 180 / 2.54], Format: [0xe8, -1] }, { Format: formula((out) => out.u8(0x62).u16(5).u8(0x7a).u32(0x400000c2)) }));
    const inside = [holder(0x46, 0, [holder(0x68, 0, [group(11, 0x92, { PageScale: [IN, 1], DrawingScale: [0x45, 40] })])], head()), shape(1, [holder(0x66, 0, [field]), text(11, '\ufffc')])];
    const [{ text: found, sections }] = shapesOf(drawing(11, [stream(0x15, holder(0x15, 0, inside, (out) => { out.u32(-1 >>> 0).zeros(20); }))])) as [VisioShape];
    expect([shown(found), sections['Field']!.rows['0']!.cells['Value']!.unit]).toEqual(['180.0 cm', 'CM']);
  });

  test('a drawing code page names shapes and decodes default fonts without overriding an explicit font charset', () => {
    const fonts = holder(0x18, 0, [0, 1, 161].map((charset, id) => record(0x19, id, (out) => { out.zeros(2).u8(charset).zeros(3).latin('Arial\0'); })));
    const rows = holder(0x69, 0, [0, 1, 2].map((Font) => run(6, Font, 2, { Font })), undefined, [0, 1, 2]);
    const item = shape(5, [rows, text(6, '\xcf\xf0\xe8\xe2\xcf\xf0')]);
    const contents = page(6, [item], [record(0xc9, -1, names([1, 5]))]);
    const data = streamOf(6, list(0x14, [stream(0x18, fonts), list(0x32, [undefined, words(6, '\xcf\xf0\xe8\xe2\xe5\xf2')]), list(0x27, [stream(0x15, contents)], { order: [0] })]));
    for (const [name, set] of writeOleProperties({})) {
      // In an otherwise empty property set the code page is the last value, padded to four bytes.
      new DataView(set.buffer).setUint16(set.length - 4, 1251, true);
      const result = shapesOf(writeCfb({ entries: [['VisioDocument', data], [name, set]] }))[0]!;
      expect([result.name, shown(result.text)]).toEqual(['Привет', 'ПривΟπ']);
    }
  });

  test('version 6 has a byte for a letter, and the font says what it means', () => {
    const fonts = holder(0x18, 0, [record(0x19, 0, (out) => { out.zeros(2).u8(204).zeros(3).latin('Arial\0'); })]), data = drawing(6, [stream(0x15, page(6, [shape(1, [holder(0x69, 0, [run(6, 1, 0, { Font: 0 })]), text(6, '\xcf\xf0\xe8')])]))], [stream(0x18, fonts)]);
    const [{ text: found, sections }] = shapesOf(data) as [VisioShape];
    expect(plainText(found!)).toBe('При');
    expect(sections['Character']!.rows['0']!.cells['Font']).toEqual({ value: 'Arial' });
  });
});

describe('masters', () => {
  const user = (id: number): TestRecord => record(0xb4, id, cells(11, 0xb4, { Value: 1 })), rows = (...ids: readonly number[]): TestRecord => holder(0x67, 0, [record(0xc9, -1, names(...ids.map((id) => [id, id] as const))), ...ids.map(user)]);
  const masters = (...of: readonly (Node | undefined)[]): readonly Node[] => [list(0x32, [words(11, 'Zero'), words(11, 'One'), words(11, 'Two')]), list(0x1d, [...of, part(0xc9, names([1, 0]))])];
  const master = list(0x1e, [stream(0x46, holder(0x46, 0, [], head())), stream(0x48, shape(5, [place(11), rows(1, 2)], { of: head(-1, -1, [3, 4, 5]) }))]);

  test.each([[5, 4], [6, 0x41], [11, 0x402]])('Visio %i keeps custom pattern masters and their prompts', async (version, flags) => {
    const data = bytesOf((out) => out.zeros(version === 5 ? 36 : 44).u16(flags).zeros(12));
    const prompt = part(0x0a, (out) => version === 11 ? out.utf16('Pattern\0') : out.latin('Pattern\0'));
    const pattern = list(0x1e, [undefined, stream(0x48, shape(5, [place(version)])), prompt], { data });
    const file = read(drawing(version, [], [list(0x1d, [pattern])]));
    const attributes = { Prompt: 'Pattern', PatternFlags: String(flags) };
    expect(file.masters[0]!.attributes).toMatchObject(attributes);
    for (const format of ['vsdx', 'vdx'] as const) expect((await openDrawing(await write(file, format))).masters[0]!.attributes).toMatchObject(attributes);
  });

  test('stencil icons retain the mask, both grays and the name and size settings', async () => {
    const data = bytesOf((out) => out.zeros(8).u16(2).zeros(26).u16(1).u16(1).u16(541).u16(1).zeros(16));
    const icon = part(0x23, (out) => {
      out.zeros(2).u16(32).u16(32).zeros(8);
      out.bytes([2, 0x40, 0, 0xfe, 0]); // mask: only the second pixel is transparent
      out.bytes([2, 0x78, 0x87, 0xff, 0, 0xff, 0, 0xff, 0, 0xff, 0, 0x82, 0]);
    });
    const stencil = list(0x1d, [list(0x1e, [undefined, icon], { data })]);
    const file = read(drawing(11, [], [stencil]));
    expect(file.masters[0]!.attributes).toMatchObject({ MasterType: '541' });
    for (const format of ['vsdx', 'vdx'] as const) {
      const [first] = (await openDrawing(await write(file, format))).masters;
      expect(first!.attributes).toMatchObject({ MatchByName: '1', IconSize: '1', IconUpdate: '1', AlignName: '2' });
      const bytes = fromBase64(/>([^<]+)</.exec(first!.extra!)![1]!);
      expect(bytes).toHaveLength(766);
      expect([...bytes.subarray(0, 9)]).toEqual([0, 0, 1, 0, 1, 0, 32, 32, 16]);
      expect([...bytes.subarray(126, 128)]).toEqual([0x80, 0x78]);
      expect(bytes[638]).toBe(0x40);
    }
  });

  test('a truncated, oversized or overlong icon costs the icon alone', () => {
    const icon = (width: number, tail: number[]) => part(0x23, (out) => out.u16(0).u16(width).u16(32).zeros(8).bytes(tail));
    const bad = [icon(32, [0xff]), icon(32, [3, 42]), icon(65535, [0xff, 2]), icon(32, [0xff, 1, 0xff, 1, 0xff, 1, 0xff, 1, 0xff, 1, 0xff, 1])];
    const stencil = list(0x1d, bad.map((one) => list(0x1e, [undefined, one])));
    const file = read(drawing(11, [], [stencil]));
    expect(file.masters.map(({ extra }) => extra)).toEqual([undefined, undefined, undefined, undefined]);
  });

  test('the stencil order can differ from the master numbers (tdf#60639)', () => {
    const stencil = list(0x1d, [master, undefined, master, master], { order: [2, 1, 2, 0] });
    const { drawing: { masters: all }, warnings } = opened(drawing(11, [], [stencil]));
    expect(all.map(({ id }) => id)).toEqual(['2', '0', '3']);
    expect(warnings).toEqual([]);
  });

  test('Visio 5 leaves zero-filled space after the last master number (tdf#73908)', () => {
    const oldMaster = list(0x1e, [undefined, stream(0x48, shape(5, [place(5)]))]);
    const stencil = list(0x1d, [oldMaster, undefined, undefined, undefined, undefined], { order: [0], isPacked: true, padding: [0, 0, 0, 0] });
    const { drawing: { masters: all }, warnings } = opened(drawing(5, [], [stencil]));
    expect(all).toMatchObject([{ id: '0', shapes: [{ id: '5', cells: { Width: { value: 4 } } }] }]);
    expect(warnings).toEqual([]);
  });

  test('Visio 4.1 and 5 retain obsolete numbers after the master order in UML stencils', async () => {
    for (const version of [4, 5]) {
      const item = list(0x1e, [undefined, stream(0x48, shape(5, [place(version)]))]);
      const stencil = list(0x1d, [item, undefined, item], { order: [2, 0], isPacked: true, padding: [1, 1, 2, 41, 41] });
      const { drawing: file, warnings } = opened(drawing(version, [], [stencil]));
      expect(warnings).toEqual([]);
      for (const doc of [file, await openDrawing(await write(file)), await openDrawing(await write(file, 'vdx'))]) {
        expect(doc.masters.map((one) => [one.id, one.shapes.length])).toEqual([['2', 1], ['0', 1]]);
      }
    }
  });

  test('connection references name points on the target shape, including forward references (tdf#66421)', async () => {
    const local = formula((out) => out.u8(0x72).u32(2).u8(7).u8(0).u8(0xc0));
    const remote = (to: number) => formula((out) => out.u8(0x70).u32(to).u32(4).u8(7).u8(0).u8(0));
    const link = shape(1, [holder(0x68, 0, [group(11, 0x9d, { BeginX: 2, EndX: 5 }, { BeginX: remote(2), EndX: remote(3) })])]);
    const named = shape(2, [holder(0x72, 0, [
      record(0xc9, 0, names([2, 1], [4, 3])),
      record(0xb9, 1, cells(11, 0xb9, { X: 2 })), record(0xb9, 3, cells(11, 0xb9, { X: 2 }, { X: local })),
    ])]);
    const indexed = shape(3, [holder(0x71, 0, [1, 2, 3, 4, 5].map((x) => record(0x99, x, cells(11, 0x99, { X: x }))))]);
    const labels = list(0x32, [undefined, undefined, words(11, 'Top'), undefined, words(11, 'Float')]);
    const file = read(drawing(11, [stream(0x15, page(11, [link, named, indexed]))], [labels]));
    for (const doc of [file, await openDrawing(await write(file)), await openDrawing(await write(file, 'vdx'))]) {
      const page = doc.pages[0]!, cells = page.shapes[0]!.cells;
      expect(cells['BeginX']?.formula).toBe('Sheet.2!Connections.Float.X');
      expect(cells['EndX']?.formula).toBe('Sheet.3!Connections.X5');
      expect(page.shapes[1]!.sections['Connection']!.rows['Float']!.cells['X']?.formula).toBe('Connections.Top.X');
      expect(page.connects).toMatchObject([
        { to: '2', toCell: 'Connections.Float.X', toPart: 101 },
        { to: '3', toCell: 'Connections.X5', toPart: 104 },
      ]);
      expect(viewIn(doc, '1', true).number('BeginX')).toBe(2);
      expect(viewIn(doc, '1', true).number('EndX')).toBe(5);
    }
  });

  test('overriding just the second named connection point leaves the first one in place', async () => {
    const point = (id: number, x: number) => record(0xb9, id, cells(11, 0xb9, { X: x }));
    const ports = (...points: TestRecord[]) => holder(0x72, 0, [record(0xc9, 0, names([1, 1], [2, 4])), ...points]);
    const stencil = list(0x1e, [stream(0x48, shape(5, [ports(point(1, 10), point(4, 20))]))]);
    const copy = shape(1, [ports(point(4, 30))], { of: head(0, 5) });
    const file = read(drawing(11, [stream(0x15, page(11, [copy]))], masters(stencil)));
    for (const doc of [file, await openDrawing(await write(file)), await openDrawing(await write(file, 'vdx'))]) {
      const view = viewIn(doc, '1');
      expect(view.rows('Connection')).toEqual(['One', 'Two']);
      expect(view.number(placeOf('X', 'Connection', 'One'))).toBe(10);
      expect(view.number(placeOf('X', 'Connection', 'Two'))).toBe(30);
    }
  });

  test('a copy has what is its own, and says which rows of its master it has not', () => {
    const { drawing: { masters: all, pages: [first] }, warnings } = opened(drawing(11, [stream(0x15, page(11, [shape(1, [rows(2)], { of: head(0, 5) })]))], masters(master)));
    expect(all).toMatchObject([{ id: '0', name: 'One', shapes: [{ id: '5', fillStyle: '3', lineStyle: '4', textStyle: '5', sections: { User: { rows: { One: {}, Two: {} } } } }] }]);
    expect(first!.shapes[0]).toMatchObject({ master: '0', sections: { User: { rows: { One: { deleted: true } } } } });
    expect(warnings).toEqual([]);
  });

  test('an empty field list clears inherited fields under replacement text (tdf#165700)', async () => {
    const fields = holder(0x66, 0, [record(0xa1, 0, cells(11, 0xa1, { Value: 3 })), record(0xa1, 1, cells(11, 0xa1, { Value: 4 }))], undefined, [0, 1]);
    const stencil = list(0x1e, [stream(0x48, shape(5, [fields, text(11, '\ufffc by \ufffc')]))]);
    const plain = shape(1, [holder(0x66, 0, []), text(11, 'Control')], { of: head(0, 5) });
    const inherited = shape(2, [], { of: head(0, 5) });
    const file = read(drawing(11, [stream(0x15, page(11, [plain, inherited]))], masters(stencil)));
    for (const doc of [file, await openDrawing(await write(file)), await openDrawing(await write(file, 'vdx'))]) {
      expect(viewIn(doc, '1').rows('Field')).toEqual([]);
      expect(shown(doc.pages[0]!.shapes[0]!.text)).toBe('Control');
      expect(viewIn(doc, '2').rows('Field')).toEqual(['0', '1']);
    }
  });

  test('one that was deleted has no length, and is no loss', () => {
    const { drawing: { masters: all }, warnings } = opened(drawing(11, [stream(0x15, page(11, []))], masters(part(0x1e), master)));
    expect([all.map(({ id }) => id), warnings]).toEqual([['1'], []]);
  });
});

describe('before Visio 5', () => {
  const header = bytesOf((out) => out.zeros(6).u16(0xffff).u16(0xffff).u16(0).u16(0).u16(0));
  const oldName = (id: number): Node => part(0x34, (out) => out.u16(0).u16(id));
  const oldNames = part(0x32, (out) => out.u32(0xffffffff).u16(1).latin('Plan\0\0'));
  const line = (s: string): Node => part(0x0e, (out) => out.zeros(8).latin(`${s}\0`));

  test('the earliest pointer tables carry page dimensions, geometry and text', async () => {
    // libvisio 0.1.10 vsd2raw gives the same page, line and label for this
    // stream with each of the five early version numbers.
    const table = (type: number, rows: TestRecord[]) => part(type, oldRowsOf(rows), { format: 0x40 });
    const pageSheet = list(0x46, [
      table(0x68, [group(1, 0x92, { PageWidth: [IN, 11], PageHeight: [IN, 8.5], PageScale: [IN, 1], DrawingScale: [IN, 1] })]),
      table(0x65, [record(0x83, 0, (out) => out.u16(1))]),
    ], { data: header, format: 0x50 });
    const shape = list(0x48, [
      table(0x68, [group(1, 0x9b, { PinX: [IN, 2], PinY: [IN, 3], Width: [IN, 4], Height: [IN, 1] })]),
      table(0x6c, [group(1, 0x89, {}), group(1, 0x8a, { X: [IN, 0], Y: [IN, 0] }), group(1, 0x8b, { X: [IN, 2], Y: [IN, 0] })]),
      { ...line('Battery'), format: 0x40 },
    ], { data: header, format: 0x50 });
    const page = list(0x15, [pageSheet, shape], { data: Uint8Array.of(255, 255), format: 0x51 });
    const pages = list(0x27, [page], { order: [0], format: 0x50 });
    const data = streamOf(1, list(0x14, [pages], { format: 0x50 }));
    const file = await openDrawing(data);
    for (const doc of [file, await openDrawing(await write(file)), await openDrawing(await write(file, 'vdx'))]) {
      const { sheet, shapes } = doc.pages[0]!, instance = shapes[0]!;
      expect([sheet.cells['PageWidth']?.value, sheet.cells['PageHeight']?.value]).toEqual([11, 8.5]);
      expect(instance.sections['Geometry1']?.rows['2']).toMatchObject({ type: 'LineTo', cells: { X: { value: 2 } } });
      expect(shown(instance.text)).toBe('Battery');
    }
    expect(() => read(streamOf(1, list(0x14, [oldNames])))).toThrow('no readable pages or masters');
  });

  test('a raw Visio 2 drawing with pointers to pages, styles, shapes and cells (tdf#50178)', async () => {
    const pageSheet = list(0x46, [part(0x68, oldRowsOf([group(2, 0x92, { PageWidth: [IN, 11], PageHeight: [IN, 8.5] })]))], { data: header });
    const shape = list(0x48, [part(0x68, oldRowsOf([group(2, 0x9b, PLACE)])), line('Battery')], { data: header });
    const drawn = list(0x15, [pageSheet, shape], { data: Uint8Array.of(255, 255) });
    const styles = list(0x1a, [list(0x4a, [part(0x68, oldRowsOf([group(2, 0x85, { LinePattern: 1 })]))], { data: header })]);
    const data = streamOf(2, list(0x14, [styles, oldNames, list(0x27, [drawn, oldName(0)], { order: [0] })]));
    expect([sniff(data)?.format, sniff(data, 'older.vss')?.format]).toEqual(['vsd', 'vss']);
    const drawing = await openDrawing(data);
    expect(drawing.pages[0]).toMatchObject({ name: 'Plan', sheet: { cells: { PageWidth: { value: 11 } } }, shapes: [{ id: '1', cells: { PinY: { value: 3 } } }] });
    expect(drawing.styles[0]!.cells['LinePattern']?.value).toBe(1);
    expect(shown((await openDrawing(await write(drawing))).pages[0]!.shapes[0]!.text)).toBe('Battery');
  });

  test('the Visio 3 football template retains spare slots beyond its single live page', async () => {
    const page = stream(0x15, holder(0x15, 0, [holder(0x48, 1, [text(3, 'Play--1')], header)], Uint8Array.of(255, 255)));
    const pages = list(0x27, [undefined, oldName(2), page, undefined, undefined, undefined], { order: [2], padding: [2, 4, 4], isPacked: true });
    const { drawing, warnings } = opened(fileOf(3, list(0x14, [oldNames, pages])));
    expect(warnings).toEqual([]);
    for (const doc of [drawing, await openDrawing(await write(drawing)), await openDrawing(await write(drawing, 'vdx'))]) {
      expect(doc.pages).toHaveLength(1);
      expect(doc.pages[0]).toMatchObject({ id: '2', name: 'Plan' });
      expect(shown(doc.pages[0]!.shapes[0]!.text)).toBe('Play--1');
    }
  });

  test('Visio 3 keeps its unflagged master table, Big5 font names and labels without a font run (tdf#154336)', () => {
    const fonts = list(0x18, [part(0x19, (out) => out.zeros(4).latin('Arial\0')), part(0x19, (out) => out.u16(0).u8(136).u8(0).latin('\xbc\xd0\xb7\xa2\xc5\xe9\0'))]);
    const master = list(0x1e, [undefined, list(0x48, [line('Circle')], { data: header })], { isPacked: true, format: 3 });
    const chars = holder(0x69, 0, [group(3, 0x94, { Font: 1 })]);
    const page = stream(0x15, holder(0x15, 0, [holder(0x48, 1, [text(3, '\xb6\x7d\xa4\xd5\xb2\x76 60%')], header), holder(0x48, 2, [chars, text(3, '\xb3\x5d\xb3\xc6')], header)], Uint8Array.of(255, 255)));
    const { drawing, warnings } = opened(fileOf(3, list(0x14, [fonts, oldNames, list(0x1d, [master, oldName(0)]), list(0x27, [page], { order: [0] })])));
    expect(warnings).toEqual([]);
    expect(drawing.masters[0]!.name).toBe('Plan');
    expect(shown(drawing.masters[0]!.shapes[0]!.text)).toBe('Circle');
    expect(drawing.pages[0]!.shapes.map(({ text }) => shown(text))).toEqual(['開孔率 60%', '設備']);
    expect(drawing.pages[0]!.shapes[1]!.sections['Character']!.rows['0']!.cells['Font']!.value).toBe('標楷體');
  });
});

describe('version 5', () => {
  const oldHead = (out: Writer): void => { out.zeros(6).u16(0xffff).u16(0xffff).u16(3).u16(4).u16(5).zeros(4); };
  const sheet = holder(0x46, 0, [holder(0x68, 0, [group(5, 0x92, { PageWidth: [IN, 11] })]), holder(0x65, 0, [record(0x83, 0, (out) => { out.u16(6).u16(0); }), record(0x83, 0, (out) => { out.u16(2).u16(0); })])], oldHead);
  const letters = record(0x0e, 0, (out) => { out.zeros(8).latin('Width: \x1e  %\0'); }), width = formula((out) => out.u8(0x75).u16(0x6003).u8(0x20).f64(2).u8(0x05));
  const drawn = holder(0x48, 2, [holder(0x68, 0, [group(5, 0x9b, PLACE, { Width: width }), group(5, 0x85, { LineColor: 2, LinePattern: 1 })]), holder(0x66, 0, [record(0xa1, 0, cells(5, 0xa1, { Value: [0x46, 1], Format: [0xe8, -1] }, { Format: formula((out) => out.u8(0x62).u16(1).u8(0x7a).u16(0x40c2)) }))]), letters], oldHead);
  const data = (pageOf: TestRecord): Uint8Array => fileOf(5, list(0x14, [list(0x27, [stream(0x15, pageOf), part(0xc9, (out) => { out.u16(1).u16(2).u16(0); })], { order: [0] }), part(0x32, (out) => { out.u32(1).u16(3).latin('One\0').zeros(2).zeros(2).latin('xy').u16(1).latin('Plan\0\0'); })]));

  test('its shorter records hold the same', () => {
    const { drawing: { pages: [first] }, warnings } = opened(data(holder(0x15, 0, [sheet, drawn, holder(0x48, 6, [], oldHead)], (out) => { out.u16(0xffff).zeros(2); })));
    expect(first!.name).toBe('Plan'); // the one between was deleted
    expect(first!.sheet.cells['PageWidth']).toEqual({ value: 11, unit: 'IN' });
    expect(first!.shapes).toMatchObject([{ id: '6' }, { id: '2', lineStyle: '3', fillStyle: '4', textStyle: '5', cells: { PinX: { value: 2, unit: 'IN' }, Width: { value: 4, unit: 'MM', formula: 'Height*2' }, LineColor: { value: 2 } } }]);
    expect(shown(first!.shapes[1]!.text)).toBe('Width: 25.4 mm');
    expect(warnings).toEqual([]);
  });
});

describe('damaged files', () => {
  test('what is no drawing, or of a version that nobody knows, is refused', () => {
    expect(() => read(new Uint8Array(3000))).toThrow(DocumentError);
    const wrong = one(11, shape(1, [])), at = Buffer.from(wrong).indexOf('Visio (TM)');
    for (const [version, message] of [[0, 'version 0'], [1, 'cannot be found'], [4, 'cannot be found'], [12, 'version 12']] as const) expect(() => read(wrong.with(at + 0x1a, version))).toThrow(message);
    expect(() => read(wrong.with(at, 0))).toThrow(DocumentError);
    expect(() => read(wrong.with(at + 0x24 + 11, 0xff))).toThrow('cannot be found');
  });

  test('a part that is not there costs only that part, and is said', () => {
    const lost = { ...stream(0x15, page(11, [])), pointer: [0x7fffffff, 100] as const }, { drawing: { pages }, warnings } = opened(drawing(11, [lost, stream(0x15, page(11, []))]));
    expect([pages.map(({ id }) => id), warnings]).toEqual([['1'], ['A page could not be read']]);
  });

  test('a page that breaks off has what comes before', () => {
    const { drawing: { pages: [first] }, warnings } = opened(one(11, shape(1, []), { ...shape(2, []), type: 0xffff }, shape(3, [])));
    expect([first!.shapes.map(({ id }) => id), warnings]).toEqual([['1'], ['A page could not be read completely']]);
  });

  test('groups that are deeper than anybody makes them, or in one another', () => {
    const deep = Array.from({ length: 3000 }, (_, i) => shape(i + 1, [order(i + 2)], { type: 0x47 })), circle = [shape(1, [order(2)], { type: 0x47 }), shape(2, [order(1)], { type: 0x47 })];
    let depth = 0;
    for (let [now] = shapesOf(one(11, ...deep)); now; now = now.shapes?.[0]) depth++;
    expect(depth).toBe(101);
    expect(shapesOf(one(11, ...circle))).toMatchObject([{ id: '1', shapes: [{ id: '2', shapes: [] }] }]);
  });

  test('a file of a few thousand bytes that asks for the same part again and again', () => {
    const large = part(0x15, new Uint8Array(200_000)), pages = Array.from({ length: 5000 }, (_, i) => (i ? { ...part(0x15), pointer: [64, 200_000] as const } : large));
    expect(() => read(drawing(11, pages))).toThrow(DocumentError);
  });
});
