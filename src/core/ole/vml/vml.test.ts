import { expect, test } from 'vitest';
import { resolveColor } from '../../color.ts';
import type { Drawing, Fill, Group, ObjectFrame, Picture, Shape } from '../../drawing/model.ts';
import { MediaReader, MediaWriter } from '../../drawing/ooxml/context.ts';
import { Package } from '../../package/opc.ts';
import { attribute, parseXml, xml } from '../../package/xml.ts';
import { plainText } from '../../text/text.ts';
import { VmlReader, writeVmlObject } from './index.ts';

const PART = '/word/document.xml';
const NAMESPACES = 'xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
const file = (): Package => {
  const made = new Package();
  made.set('/word/media/image1.png', 'image/png', new Uint8Array([1, 2, 3]));
  made.set('/word/embeddings/oleObject1.bin', 'application/vnd.openxmlformats-officedocument.oleObject', new Uint8Array([4]));
  made.set(PART, 'application/xml', '<x/>');
  made.relate(PART, 'image', '/word/media/image1.png', { id: 'rId1' });
  made.relate(PART, 'oleObject', '/word/embeddings/oleObject1.bin', { id: 'rId2' });
  return made;
};
const read = (content: string) => {
  const source = file();
  return new VmlReader({ package: source, source: PART, media: new MediaReader(source) }).read(parseXml(`<w:pict ${NAMESPACES}>${content}</w:pict>`));
};
const one = <D extends Drawing = Shape>(content: string): D => read(content)[0]!.drawing as D;

test('a shape is what its type is, with its own adjustments', () => {
  const shape = one('<v:shapetype id="_x0000_t13" o:spt="13" adj="16200,5400" path="m@0,l@0@1xe"/><v:shape id="Right Arrow 1" o:spid="_x0000_s1026" type="#_x0000_t13" style="width:100pt;height:50pt" adj="10800"/>');
  expect(shape).toMatchObject({ id: '_x0000_s1026', name: 'Right Arrow 1', geometry: { preset: 'rightArrow', adjust: { adj1: 50000, adj2: 100000 } }, frame: { x: 0, y: 0, width: 100, height: 50 } });
});

test('handles go sideways, or about a point', () => {
  const handles = (attributes: string): unknown => {
    const { geometry } = one(`<v:shape style="width:100pt;height:100pt" coordsize="21600,21600" adj="5898240,5400" path="m@0,@1l21600,21600e"><v:formulas><v:f eqn="val #0"/><v:f eqn="val #1"/></v:formulas><v:handles><v:h ${attributes}/></v:handles></v:shape>`);
    return geometry && 'custom' in geometry ? geometry.custom.handles : undefined;
  };
  expect(handles('position="topLeft,#1" yrange="0,10800"')).toMatchObject([{ type: 'xy', vertical: { adjust: 'adj2', min: 0, max: 10800 } }]);
  expect(handles('position="#1,#0" polar="10800,10800" radiusrange="0,10800"')).toMatchObject([{ type: 'polar', radius: { adjust: 'adj2', max: 10800 }, angle: { adjust: 'adj1' } }]);
});

test('WordArt embossing, double and projected shadows from AllShadows-O12-Word-OartTextEffects', () => {
  const shadow = (text: string) => one(`<v:rect style="width:80pt;height:40pt"><v:shadow on="t" ${text}/></v:rect>`).effects!.outerShadow!;
  expect(shadow('type="double" color="#868686" opacity=".5" color2="shadow add(102)" offset="-3pt,-3pt" offset2="-6pt,-6pt"')).toMatchObject({
    preset: 13, color: { rgb: '868686', changes: [['alpha', 0.5]] }, distance: 4.24, direction: 225,
  });
  expect(shadow('type="emboss" color="lineOrFill darken(153)" color2="shadow add(102)" offset="1pt,1pt"')).toMatchObject({ preset: 17, distance: 1.41, direction: 45 });
  expect(shadow('type="perspective" origin="-.5,.5" offset="0,0" matrix=",92680f,,,,-95367431641e-17"').preset).toBe(11);
  expect(shadow('type="perspective" origin=".5,.5" offset="0,0" matrix=",-92680f,,-1,,-95367431641e-17"').preset).toBe(16);
  expect(shadow('type="perspective" origin=",.5" offset="0,0" matrix=",56756f,,-.5"')).toMatchObject({ skewX: expect.closeTo(40.893, 3), scaleY: -0.5 });
});

test('a VML shadow takes percentage offsets from the shape and respects its path and toggle', () => {
  const rect = (content: string) => one(`<v:rect style="width:80pt;height:40pt">${content}</v:rect>`).effects?.outerShadow;
  expect(rect('<v:shadow on="" offset="50%,-25%"/>')).toMatchObject({ distance: 41.23, direction: 345.96 });
  expect(rect('<v:shadow on="t" offset="32768f,0"/>')).toMatchObject({ distance: 40, direction: 0 });
  expect(rect('<v:path shadowok="f"/><v:shadow on="t"/>')).toBeUndefined();
  expect(rect('<v:shadow offset="5pt,2pt"/>')).toBeUndefined();
});

test('fills and lines, from the shape and from the elements in it', () => {
  const shape = one('<v:rect style="width:10pt;height:10pt" fillcolor="#4f81bd [3204]" strokecolor="red" strokeweight="2pt"><v:fill opacity="32768f"/><v:stroke dashstyle="dash" endarrow="block" endarrowwidth="wide"/></v:rect>');
  expect(shape.fill).toEqual({ type: 'solid', color: { rgb: '4F81BD', changes: [['alpha', 0.5]] } });
  expect(shape.line).toMatchObject({ fill: { color: { rgb: 'FF0000' } }, width: 2, dash: 'dash', tail: { type: 'triangle', width: 'large' } });
  expect(one('<v:rect filled="f" stroked="f"/>')).toMatchObject({ fill: { type: 'none' }, line: { fill: { type: 'none' } } });
});

test('without a color there is no fill, and no line', () => { // BusinessCard2_TP10072670.dotx, whose text boxes lie over colored ones
  expect(one('<v:rect style="width:10pt;height:10pt" fillcolor="none" strokecolor="none"/>')).toMatchObject({ fill: { type: 'none' }, line: { fill: { type: 'none' } } });
});

test('the second color of a gradient is opaque unless it says otherwise', () => { // Brochure_TP10072667.dotx
  const fill = (more: string): Fill | undefined => (one(`<v:rect style="width:10pt;height:10pt" fillcolor="red"><v:fill type="gradient" opacity="0" color2="blue" ${more}/></v:rect>`) as Shape).fill;
  const opacities = (own: Fill | undefined): number[] => (own?.type === 'gradient' ? own.stops.map(({ color }) => resolveColor(color)[3]) : []);
  expect([opacities(fill('')), opacities(fill('o:opacity2="0"'))]).toEqual([[1, 0], [0, 0]]);
});

test('gradients run from top to bottom unless they are turned', () => {
  const gradient = (attributes: string) => one(`<v:rect fillcolor="red"><v:fill color2="blue" type="gradient" ${attributes}/></v:rect>`).fill;
  expect(gradient('focus="100%"')).toMatchObject({ angle: 90, stops: [{ at: 0, color: { rgb: 'FF0000' } }, { at: 1, color: { rgb: '0000FF' } }] });
  expect(gradient('angle="90" focus="100%"')).toMatchObject({ angle: 0 });
  expect(gradient('focus="50%"')).toMatchObject({ stops: [{ at: 0 }, { at: 0.5, color: { rgb: '0000FF' } }, { at: 1 }] });
});

test('children of groups are in points', () => {
  const group = one<Group>('<v:group style="width:200pt;height:100pt;margin-left:9pt" coordorigin="100,100" coordsize="1000,1000"><v:rect style="left:600;top:100;width:500;height:500"/><v:line from="100,1100" to="1100,100"/></v:group>');
  expect(group.children.map(({ frame }) => frame)).toEqual([{ x: 100, y: 0, width: 100, height: 50 }, { x: 0, y: 0, width: 200, height: 100, flipV: true }]);
  expect(group).toMatchObject({ frame: { x: 0, y: 0 }, inner: { x: 0, y: 0, width: 200, height: 100 } });
});

test('in a group that is stretched, the height of a shape on its side goes across', () => { // the lines of PowerPoint's old organization charts
  const group = one<Group>('<v:group style="width:100pt;height:200pt" coordsize="100,100"><v:rect style="left:45;top:0;width:10;height:100;rotation:270"/></v:group>');
  expect(group.children[0]!.frame).toEqual({ x: 40, y: 50, width: 20, height: 100, rotation: 270 });
});

test('what is mirrored turns the other way than in DrawingML', () => {
  expect(one('<v:rect style="width:9pt;height:9pt;rotation:90;flip:x"/>').frame).toMatchObject({ rotation: 270, flipH: true });
  expect(one('<v:rect style="width:9pt;height:9pt;rotation:5898240fd"/>').frame).toMatchObject({ rotation: 90 });
});

test('half of a pair may be missing', () => {
  const group = one<Group>('<v:group style="width:10pt;height:10pt" coordorigin=",-10" coordsize="100,100"><v:rect style="left:10;top:0;width:10;height:10"/></v:group>');
  expect(group.children[0]!.frame).toEqual({ x: 1, y: 1, width: 1, height: 1 });
});

test('a shape without a type brings its path', () => {
  const { geometry } = one('<v:shape style="width:10pt;height:10pt" coordsize="100,100" path="m,l100,r,100xe"/>');
  expect(geometry).toMatchObject({ custom: { paths: [{ width: 10000, height: 10000, commands: [['moveTo', 0, 0], ['lineTo', 10000, 0], ['lineTo', 10000, 10000], ['close']] }] } });
});

test('a line through points has their box', () => {
  expect(one('<v:polyline points="10pt,20pt,30pt,20pt,30pt,60pt"/>')).toMatchObject({ frame: { width: 20, height: 40 }, geometry: { custom: { paths: [{ commands: [['moveTo', 0, 0], ['lineTo', 21600, 0], ['lineTo', 21600, 21600]] }] } } });
  expect(one(`<v:polyline points="${'0,0,30,60,'.repeat(100_000)}"/>`)).toMatchObject({ frame: { height: 45 } }); // however many there are
});

test('text on a path is WordArt: the look of the shape is that of its letters', () => {
  const shape = one('<v:shape type="#_x0000_t136" style="width:300pt;height:60pt;rotation:315" fillcolor="silver" stroked="f"><v:fill opacity=".5"/><v:textpath style="font-family:&quot;Calibri&quot;;font-size:1pt" string="DRAFT"/></v:shape>');
  expect(plainText(shape.text!)).toBe('DRAFT');
  expect(shape).toMatchObject({ frame: { rotation: 315 }, fill: { type: 'none' }, body: { warp: { preset: 'textPlain' } } });
  expect(shape.text!.blocks[0]).toMatchObject({ content: [{ props: { font: { latin: 'Calibri' }, color: { rgb: 'C0C0C0', changes: [['alpha', 0.5]] } } }] });
});

test('whether letters fill their form by themselves or with the room around them', () => {
  const body = (trim: string): unknown => one(`<v:shape type="#_x0000_t136" style="width:9pt;height:9pt"><v:textpath${trim} string="a"/></v:shape>`).body;
  expect(body('')).toMatchObject({ fullLines: true }); // Word's watermarks
  expect(body(' trim="t"')).not.toHaveProperty('fullLines');
});

test('depth is that of the binary drawings', () => {
  const depth = (attributes: string): string | undefined => one(`<v:rect style="width:9pt;height:9pt"><o:extrusion ${attributes}/></v:rect>`).scene3d;
  expect(depth('color="red"')).toBeUndefined(); // without on="t"
  expect(depth('on="t" backdepth="1in" color="red" metal="t"')).toMatch(/legacyObliqueTopRight.*extrusionH="887400" prstMaterial="legacyMetal".*FF0000/);
  expect(depth('on="t" type="perspective" viewpoint="-34.72222mm,34.72222mm" rotationangle="20,-10"')).toMatch(/legacyPerspectiveBottomLeft"><a:rot lat="20400000" lon="21000000"/);
  expect(depth('on="t" skewangle="45" lightposition="-50000,0,10000"')).toMatch(/legacyObliqueBottomLeft.*dir="t"/);
});

test('text boxes: insets, direction, and HTML as Excel writes it', () => {
  const shape = one('<v:shape type="#_x0000_t202" style="width:9pt;height:9pt;v-text-anchor:middle"><v:textbox inset="1mm,,0,0" style="layout-flow:vertical;mso-layout-flow-alt:bottom-to-top"><div style="text-align:center"><font face="Tahoma" size="160" color="#ff0000"><b>One</b> two</font></div><div/></v:textbox></v:shape>');
  expect(shape).toMatchObject({ textBox: true, body: { anchor: 'center', direction: 'rotated270', insetRight: 0, insetBottom: 0 } });
  expect(shape.body!.insetLeft).toBeCloseTo(72 / 25.4, 3);
  expect(shape.body!.insetTop).toBeUndefined();
  expect(shape.text!.blocks[0]).toMatchObject({ props: { align: 'center' }, content: [{ text: 'One', props: { bold: true, size: 8, font: { latin: 'Tahoma' }, color: { rgb: 'FF0000' } } }, { text: ' two' }] });
});

test('pictures, cropped and changed', () => {
  const picture = one<Picture>('<v:shape type="#_x0000_t75" style="width:9pt;height:9pt" alt="A cat"><v:imagedata r:id="rId1" cropleft="6554f" grayscale="t"/></v:shape>');
  expect(picture).toMatchObject({ type: 'picture', description: 'A cat', image: { media: 'image1.png', crop: { left: 0.10001 }, changes: [{ type: 'grayscale' }] } });
  expect(picture.line).toBeUndefined();
});

test('embedded objects are read, and written as they were', () => {
  const [found] = read('<v:shape id="_x0000_i1025" type="#_x0000_t75" style="width:90pt;height:45pt"><v:imagedata r:id="rId1"/></v:shape><o:OLEObject Type="Embed" ProgID="Equation.3" ShapeID="_x0000_i1025" DrawAspect="Content" ObjectID="_1" r:id="rId2"/>');
  const object = found!.drawing as ObjectFrame;
  expect(object).toMatchObject({ type: 'object', program: 'Equation.3', data: 'oleObject1.bin', image: { media: 'image1.png' }, frame: { width: 90, height: 45 } });

  const source = file(), media = new MediaReader(source), target = new Package();
  media.add('/word/media/image1.png');
  media.add('/word/embeddings/oleObject1.bin');
  target.set(PART, 'application/xml', '<x/>');
  const written = xml('w:object', null, writeVmlObject(object, 1, { package: target, source: PART, media: new MediaWriter(target, media.media, '/word') }));
  expect(target.relationships(PART).map(({ type }) => type)).toEqual(['image', 'oleObject']);
  const [again] = new VmlReader({ package: target, source: PART, media: new MediaReader(target) }).read(written);
  expect(again!.drawing).toEqual(object);
});

test('an Office XML file embedded in Word has a package relationship', () => {
  const target = new Package(), type = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  target.set(PART, 'application/xml', '<x/>');
  const media = new MediaWriter(target, { book: { type, data: new Uint8Array([4]) } }, '/word');
  writeVmlObject({ type: 'object', id: '1', data: 'book' }, 1, { package: target, source: PART, media });
  expect(target.relationships(PART).map(({ type }) => type)).toEqual(['package']);
});

test('text boxes that go on in others are parts of one text', () => {
  const box = (id: string, next = '') => `<v:shape id="${id}" type="#_x0000_t202"><v:textbox style="${next && `mso-next-textbox:#${next}`}"/></v:shape>`;
  expect(read(box('a', 'b') + box('b', 'c') + box('c')).map(({ drawing }) => (drawing as Shape).textFlow)).toEqual([{ id: 'a', part: 0 }, { id: 'a', part: 1 }, { id: 'a', part: 2 }]);
  expect((one(box('a', 'a')) as Shape).textFlow).toBeUndefined(); // as Word writes many
});

test('horizontal rules say how wide they are', () => {
  const [{ rule, element }] = read('<v:rect style="width:0;height:1.5pt" o:hr="t" o:hrpct="500" o:hralign="right"/>') as [ReturnType<typeof read>[0]];
  expect(rule).toEqual({ percent: 0.5, align: 'right' });
  expect(attribute(element, 'o:hr')).toBe('t');
});

test('an object without a picture names none', () => {
  const target = new Package(), written = writeVmlObject({ type: 'object', id: 'a' }, 2, { package: target, source: PART, media: new MediaWriter(target, {}, '/word') });
  expect(written.map(({ name, children }) => [name, children])).toEqual([['v:shape', []]]);
});
