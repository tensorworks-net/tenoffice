import { describe, expect, test } from 'vitest';
import type { ReadContext } from '../../core/drawing/ooxml/context.ts';
import { MediaReader } from '../../core/drawing/ooxml/context.ts';
import { Package } from '../../core/package/opc.ts';
import { elements, parseXml, serialize, type XmlElement } from '../../core/package/xml.ts';
import { plainText, richText } from '../../core/text/text.ts';
import type { SheetDrawing } from '../model.ts';
import { writeBoxes, writeVml } from './comments.ts';
import { splitDrawings, withOldControls, withoutControls } from './old-controls.ts';

const file = new Package();
const context: ReadContext = { package: file, source: '/xl/drawings/vmlDrawing1.vml', media: new MediaReader(file) };
const vmlOf = (shapes: string): XmlElement =>
  parseXml(`<xml xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel">
  <o:shapelayout v:ext="edit"><o:idmap v:ext="edit" data="1"/></o:shapelayout>${shapes}</xml>`);
const box = (id: number, kind: string, inside: string, more = ''): string =>
  `<v:shape id="_x0000_s${id}" type="#_x0000_t201" filled="f" stroked="f" style="position:absolute;width:75pt;height:15pt">${more}
  <x:ClientData ObjectType="${kind}"><x:SizeWithCells/><x:Anchor>1, 4, 2, 8, 3, 0, 4, 0</x:Anchor>${inside}</x:ClientData></v:shape>`;
const CHECK = box(
  1025, 'Checkbox',
  '<x:FmlaMacro>[0]!Go</x:FmlaMacro><x:TextVAlign>Center</x:TextVAlign><x:Checked>1</x:Checked><x:FmlaLink>$D$4</x:FmlaLink><x:NoThreeD/>',
  '<v:textbox><div style="text-align:left"><font face="Tahoma" size="160" color="auto">Agree</font></div></v:textbox>',
);
const NOTE = box(1026, 'Note', '<x:Row>1</x:Row><x:Column>1</x:Column>');

const read = (vml: XmlElement, drawings: readonly SheetDrawing[] = []): SheetDrawing[] =>
  withOldControls(drawings, vml, new Map(), context);
const split = (drawings: readonly SheetDrawing[], vml?: XmlElement) => splitDrawings(drawings, vml, 1, {});

describe('controls in VML', () => {
  test('become drawings with the settings of a form control', () => {
    const [item, ...others] = read(vmlOf(NOTE + CHECK));
    expect(others).toEqual([]);
    expect(item).toMatchObject({
      anchor: { from: { cell: 'B3', dx: 3, dy: 6 }, to: { cell: 'D5', dx: 0, dy: 0 } },
      move: 'oneCell', macro: 'Go',
      control:
        '<x14:formControlPr objectType="CheckBox" noThreeD="1" fmlaLink="$D$4" checked="Checked" textVAlign="center" lockText="1"/>',
    });
    expect(item!.drawing.type === 'shape' && plainText(item!.drawing.text!)).toBe('Agree');
  });

  test('are not there twice when they are DrawingML as well', () => {
    const known: SheetDrawing = {
      anchor: { x: 0, y: 0, width: 1, height: 1 },
      drawing: { type: 'shape', id: '1025', extra: '<a14:compatExt spid="_x0000_s1025"/>' },
    };
    expect(read(vmlOf(CHECK), [known])).toEqual([known]);
  });

  test('a picture of cells is only itself, and stays in the VML', () => {
    const vml = vmlOf(box(1025, 'Pict', '<x:FmlaPict>$A$1</x:FmlaPict>', '<v:imagedata o:relid="rId1"/>'));
    const picture: SheetDrawing = {
      anchor: { x: 0, y: 0, width: 1, height: 1 },
      drawing: {
        type: 'picture', id: '4', image: { type: 'image', media: 'image1.emf' },
        extra: '<a14:cameraTool cellRange="$A$1" spid="_x0000_s1025"/>',
      },
    };
    expect(read(vml, [picture])).toEqual([picture]);
    expect(split([picture], vml)).toMatchObject({ vml, drawn: [picture] });
  });

  test('in a group are there once, and stay in the VML with the group', () => {
    const vml = vmlOf(CHECK), group: SheetDrawing = {
      anchor: { x: 0, y: 0, width: 1, height: 1 },
      drawing: {
        type: 'group', id: '2', inner: { x: 0, y: 0, width: 1, height: 1 },
        children: [{ type: 'shape', id: '1025', extra: '<a14:compatExt spid="_x0000_s1025"/>' }],
      },
    };
    expect(read(vml, [group])).toEqual([group]);
    const { vml: written, drawn, gone } = split([group], vml);
    expect([written, drawn, gone.size]).toEqual([vml, [group], 0]);
  });

  test('that are only in a group in the VML are a group, which goes back there', () => {
    const inside = CHECK.replace(/<x:Anchor>.*<\/x:Anchor>/, '').replace(
      'width:75pt;height:15pt', 'left:12;top:20;width:50;height:20',
    );
    const vml =
      vmlOf(`<v:group id="_x0000_s1030" style="position:absolute;margin-left:10pt;margin-top:30pt;width:200pt;height:40pt"
      coordorigin="2,20" coordsize="100,20">${inside}</v:group>`);
    const [group, ...others] = read(vml);
    expect(others).toEqual([]);
    expect(group).toMatchObject({
      anchor: { x: 10, y: 30, width: 200, height: 40 },
      drawing: { type: 'group', id: '_x0000_s1030', children: [{ type: 'shape' }] },
    });
    expect(group!.drawing.type === 'group' && group!.drawing.children[0]!.frame).toMatchObject({
      x: 20, y: 0, width: 100, height: 40,
    });
    expect(split([group!], vml)).toMatchObject({ vml, drawn: [] });
    expect([...split([], vml).gone]).toEqual(['1030', '1025']);

    const moved = { ...group!, anchor: { x: 1, y: 2, width: 300, height: 40 } }, { vml: written, drawn } = split([moved], vml);
    expect(drawn).toEqual([]);
    expect(read(written!)[0]!.anchor).toEqual(moved.anchor);

    const known: SheetDrawing = {
      anchor: { x: 0, y: 0, width: 1, height: 1 }, drawing: {
        type: 'group', id: '2', inner: { x: 0, y: 0, width: 1, height: 1 },
        children: [{ type: 'shape', id: '1025', extra: '<a14:compatExt spid="_x0000_s1025"/>' }],
      },
    };
    expect(read(vml, [known])).toEqual([known]);
    expect(split([known], vml)).toMatchObject({ vml, drawn: [known] });
  });

  test('stay as they are when nothing changes', () => {
    const vml = vmlOf(CHECK), { vml: written, drawn, gone } = split(read(vml), vml);
    expect(written).toBe(vml);
    expect([drawn, gone.size]).toEqual([[], 0]);
  });

  test('keep extension namespaces declared on the VML root when moved or saved with notes', () => {
    const vml = parseXml(`<xml xmlns:vendor="urn:controls" xmlns:v="urn:schemas-microsoft-com:vml" xmlns:x="urn:schemas-microsoft-com:office:excel">
      ${CHECK.replace('<v:shape ', '<v:shape vendor:tag="item" ')}</xml>`);
    const [item] = read(vml), anchor = { from: { cell: 'C2', dx: 0, dy: 0 }, to: { cell: 'D3', dx: 0, dy: 0 } };
    const moved = split([{ ...item!, anchor }], vml).vml!;
    const noted = writeBoxes([{ cell: 'A1', id: 'note', text: richText('Note') }], vml, 1);
    for (const saved of [writeVml(moved), writeVml(noted)]) {
      expect(saved).toContain('xmlns:vendor="urn:controls"');
      expect(saved).toContain('vendor:tag="item"');
    }
  });

  test('are written with their new place, text and settings', () => {
    const vml = vmlOf(CHECK), [item] = read(vml), { drawing } = item!;
    if (drawing.type !== 'shape') throw new Error('no shape');
    const text = {
      blocks: [
        {
          type: 'paragraph' as const, props: { align: 'left' as const },
          content: [{ text: 'Do not', props: { bold: true, size: 10, font: { latin: 'Arial' } } }],
        },
      ],
    };
    const changed: SheetDrawing = {
      ...item!, anchor: { from: { cell: 'C1', dx: 0, dy: 0 }, to: { cell: 'D2', dx: 1.5, dy: 0 } }, drawing: { ...drawing, text },
      control: item!.control!.replace('"Checked"', '"Mixed"'),
    };
    const { vml: written, moved } = split([changed], vml);
    expect(read(written!)).toEqual([changed]);
    expect([...moved.keys()]).toEqual(['1025']);
  });

  test('of another format get a shape and a number of their own', () => {
    const vml = vmlOf(CHECK), [item] = read(vml), other: SheetDrawing = { ...item!, drawing: { ...item!.drawing, id: '7' } };
    const { vml: written, drawn } = split([item!, other], vml), all = read(written!);
    expect(drawn).toEqual([]);
    expect(all.map(({ drawing }) => drawing.id)).toEqual(['_x0000_s1025', '_x0000_s1026']);
    expect(all.map(({ control }) => control)).toEqual([item!.control, item!.control]);
  });

  test('that were deleted leave the VML and the lists of the sheet', () => {
    const { vml, gone } = split([], vmlOf(CHECK));
    expect(vml).toBeUndefined();
    const sheet =
      parseXml(`<x:worksheet xmlns:x="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006">
      <mc:AlternateContent><mc:Choice Requires="x14"><x:controls><x:control shapeId="1025" name="a"/></x:controls></mc:Choice></mc:AlternateContent><x:oleObjects><x:oleObject shapeId="1027"/></x:oleObjects></x:worksheet>`);
    expect([...elements(withoutControls(sheet, gone, new Map()))].map(({ name }) => name)).toEqual(['x:oleObjects']);
  });

  test('that moved are said to be there in the lists of the sheet too', () => {
    const sheet = parseXml(
      `<x:worksheet xmlns:x="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><x:controls><x:control shapeId="1025"><x:controlPr><x:anchor moveWithCells="1"/></x:controlPr></x:control></x:controls></x:worksheet>`,
    );
    const place = { from: { cell: 'C2', dx: 0, dy: 0 }, to: { cell: 'D9', dx: 0, dy: 0 } };
    expect(serialize(withoutControls(sheet, new Set(), new Map([['1025', place]]))))
      .toContain('<x:anchor moveWithCells="1"><x:from><xdr:col>2</xdr:col>');
  });
});

test('the picture of an embedded object is the one in the VML', () => {
  file.set('/xl/media/image1.png', 'image/png', new Uint8Array(9));
  const vml = vmlOf(box(1030, 'Pict', '',
    `<v:imagedata o:relid="${file.relate(context.source, 'image', '/xl/media/image1.png')}"/>`));
  expect(read(vml)).toMatchObject([{ drawing: { type: 'shape', hidden: true }, image: { type: 'image', media: 'image1.png' } }]);
});
