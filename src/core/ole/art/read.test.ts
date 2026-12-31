import { expect, test } from 'vitest';
import type { Drawing, Shape } from '../../drawing/model.ts';
import { DocumentError } from '../../error.ts';
import { bytes, concat, utf16, writeContainer, writeRecord } from '../records.ts';
import { ArtPictures } from './blips.ts';
import { focused } from './fill.ts';
import { writeMetro } from './metro-write.ts';
import { patternBitmap } from './patterns.ts';
import { artArray, readProperties, writeProperties, type ArtArray, type ArtProps } from './properties.ts';
import { readDrawings, type ArtHost } from './read.ts';
import { readShapes } from './shapes.ts';
import { recordAt } from '../records.ts';

const host = (more: Partial<ArtHost> = {}): ArtHost => ({
  pictures: new ArtPictures(), scheme: (index) => ({ theme: (['bg1', 'tx1', 'bg2', 'tx2', 'accent1'] as const)[index] ?? 'accent2' }),
  box: (shape) => {
    const anchor = shape.host.find(({ type }) => type === 0xf010);
    const [x, y, width, height] = Array.from(anchor?.data ?? []) as [number, number, number, number];
    return anchor && { x, y, width, height };
  },
  ...more,
});

const FLIP_H = 0x40, FLIP_V = 0x80, GROUP = 1, CHILD = 2, PATRIARCH = 4;
interface Made { readonly id?: number; readonly type?: number; readonly flags?: number; readonly props?: ArtProps; readonly anchor?: readonly number[]; readonly child?: readonly number[]; readonly text?: boolean }

const shape = ({ id = 1025, type = 1, flags = 0, props = {}, anchor, child, text }: Made): Uint8Array => writeContainer(0xf004, [
  writeRecord(0xf00a, bytes('u4', id, flags), { instance: type, version: 2 }), writeProperties(props),
  child && writeRecord(0xf00f, bytes('i4', ...child)), anchor && writeRecord(0xf010, Uint8Array.from(anchor)), text && writeRecord(0xf00d, new Uint8Array()),
]);
const group = (inner: readonly number[], flags: number, made: Made, ...children: Uint8Array[]): Uint8Array => {
  const own = writeContainer(0xf004, [
    writeRecord(0xf009, bytes('i4', ...inner)), writeRecord(0xf00a, bytes('u4', made.id ?? 1024, flags), { version: 2 }), writeProperties(made.props ?? {}),
    made.anchor && writeRecord(0xf010, Uint8Array.from(made.anchor)),
  ]);
  return writeContainer(0xf003, [own, ...children]);
};
const drawing = (...shapes: Uint8Array[]): Uint8Array => writeContainer(0xf002, [group([0, 0, 0, 0], GROUP | PATRIARCH, {}, ...shapes)]);
const read = (made: Made, more?: Partial<ArtHost>): Shape => readDrawings(readShapes(drawing(shape({ anchor: [10, 20, 100, 50], ...made }))), host(more))[0] as Shape;

test('properties of every kind are written and read', () => {
  const props: ArtProps = {
    fillType: 1, rotation: -45.5, fillColor: 0x08000004, wzName: 'Käse', fFilled: true, fLine: false, fShadow: true, metroBlob: Uint8Array.from([1, 2, 3]),
    pVertices: artArray(8, [bytes('i4', 0, 0), bytes('i4', 5, -5)]), pib: 3, fLayoutInCell: true,
  };
  expect(readProperties(recordAt(writeProperties(props), 0)!)).toEqual(props);
});

test('arrays may be announced without their header', () => {
  const content = concat([bytes('u2', 2, 2, 4), bytes('u2', 1, 2, 3, 4)]);
  const table = concat([bytes('u2 u4 u2 u4', 0x8145, content.length - 6, 0x8380, 6), content, utf16('ab', true)]);
  const props = readProperties(recordAt(writeRecord(0xf00b, table, { instance: 2, version: 3 }), 0)!);
  expect([props.pVertices?.count, props.wzName]).toEqual([2, 'ab']);
});

test('a shape without properties looks as the format says', () => {
  expect(read({})).toEqual({
    type: 'shape', id: '1025', frame: { x: 10, y: 20, width: 100, height: 50 }, geometry: { preset: 'rect' },
    fill: { type: 'solid', color: { rgb: 'FFFFFF' } }, line: { fill: { type: 'solid', color: { rgb: '000000' } }, width: 0.75 },
  });
});

test('a pattern is one of the presets, also in a document within another', () => {
  const bitmap = writeRecord(0xf01f, concat([new Uint8Array(17), patternBitmap('pct70').subarray(14)]), { instance: 0x7a8 }), props = { fillType: 1, fillColor: 0x0000ff, fillBlip: bitmap };
  const outer = new ArtPictures(), pictures = new ArtPictures(undefined, undefined, undefined, outer);
  expect(read({ props }, { pictures }).fill).toMatchObject({ type: 'pattern', preset: 'pct70', foreground: { rgb: 'FF0000' } });
  expect(Object.keys(outer.media)).toHaveLength(1);
  const own = bitmap.slice();
  own[own.length - 4] = 0x18;                                 // which is none of them
  expect(read({ props: { ...props, fillBlip: own } }).fill).toMatchObject({ type: 'image', tile: {}, changes: [{ type: 'duotone', colors: [{ rgb: 'FFFFFF' }, { rgb: 'FF0000' }] }] });
});

test('a shape that inherits says only what it has itself', () => {
  const { fill, line, geometry } = read({ props: { fillColor: 0x0000ff } }, { inherits: () => true, defaults: { lineWidth: 12700 } });
  expect([fill, line, geometry]).toEqual([{ type: 'solid', color: { rgb: 'FF0000' } }, undefined, undefined]);
});

test('a shape on its side has the box that it covers in its anchor', () => {
  expect(read({ props: { rotation: 90 } }).frame).toEqual({ x: 35, y: -5, width: 50, height: 100, rotation: 90 });
});

test('a mirrored shape was turned before, and is turned after in our model', () => {
  expect(read({ flags: FLIP_H, props: { rotation: 30 } }).frame).toMatchObject({ rotation: 330, flipH: true });
  expect(read({ flags: FLIP_H | FLIP_V, props: { rotation: 30 } }).frame).toMatchObject({ rotation: 30, flipH: true, flipV: true });
});

test('whether a mirrored shape is on its side goes by the angle in the file', () => {
  const box = { x: 0, y: 0, width: 40, height: 100 };
  expect(read({ props: { rotation: 45 }, flags: FLIP_H }, { box: () => box }).frame).toEqual({ x: -30, y: 30, width: 100, height: 40, rotation: 315, flipH: true });
  expect(read({ props: { rotation: 315 }, flags: FLIP_H }, { box: () => box }).frame).toEqual({ ...box, rotation: 45, flipH: true });
});

test('a gradient turns with its shape only if that is said', () => {
  expect(read({ props: { fillType: 7 } }).fill).toMatchObject({ type: 'gradient', rotateWithShape: false });
  expect(read({ props: { fillType: 7, fillShape: true } }).fill).toMatchObject({ rotateWithShape: false });
  expect(read({ props: { fillType: 7, fUseShapeAnchor: true } }).fill).toMatchObject({ rotateWithShape: true });
});

test('text in a shape that is upside down stays upright', () => {
  expect(read({ flags: FLIP_V, text: true }).body).toMatchObject({ rotation: 180 });
  expect(read({ flags: FLIP_V }).body).toBeUndefined();
});

test('in PowerPoint text is turned over with its shape', () => {
  const turned = (props: ArtProps, type = 1): unknown => { const { frame, body } = read({ type, flags: FLIP_V, text: true, props }, { turnsText: true }); return [frame?.flipV, body?.rotation]; };
  expect(turned({})).toEqual([true, undefined]);
  expect(turned({ cdirFont: 2 })).toEqual([true, 180]);
  // The old trapezoid is the new one upside down.
  expect(turned({ cdirFont: 2 }, 8)).toEqual([undefined, undefined]);
  expect(turned({}, 8)).toEqual([undefined, 180]);
});

test('children of groups are placed in the coordinates around the group', () => {
  const child = shape({ id: 1027, flags: CHILD, child: [1000, 1000, 2000, 1500] });
  const [found] = readDrawings(readShapes(drawing(group([1000, 1000, 3000, 2000], GROUP, { id: 1026, anchor: [10, 20, 100, 50] }, child))), host());
  expect(found).toMatchObject({ type: 'group', id: '1026', inner: { x: 10, y: 20, width: 100, height: 50 }, children: [{ id: '1027', frame: { x: 10, y: 20, width: 50, height: 25 } }] });
});

test('a line that is alone in a group is where the group says, though that has no width', () => {
  const child = shape({ id: 1027, type: 20, flags: CHILD, child: [900, 2000, 900, 2150] });
  const [found] = readDrawings(readShapes(drawing(group([900, 2000, 900, 2150], GROUP, { id: 1026, anchor: [10, 20, 0, 30] }, child))), host());
  expect(found).toMatchObject({ type: 'group', children: [{ frame: { x: 10, y: 20, width: 0, height: 30 } }] });
});

test('children with the anchor of shapes on the page are where that says', () => {
  const child = shape({ id: 1027, anchor: [30, 40, 20, 10] });
  const [found] = readDrawings(readShapes(drawing(group([0, 0, 9, 9], GROUP, { id: 1026, anchor: [10, 20, 100, 50] }, child))), host());
  expect(found).toMatchObject({ type: 'group', children: [{ frame: { x: 30, y: 40, width: 20, height: 10 } }] });
});

test('an arc that only says where its points are is joined as arcs are', () => {
  const box = [bytes('i4', -21600, 0), bytes('i4', 21600, 43200), bytes('i4', 0, 0), bytes('i4', 21600, 21600)];
  const { geometry } = read({ type: 19, props: { pVertices: artArray(8, [...box, ...box, bytes('i4', 0, 21600)]) } });
  const paths = geometry && 'custom' in geometry ? geometry.custom.paths : [];
  expect(paths).toHaveLength(2);
  expect(paths[0]).toMatchObject({ fill: 'none' });
  expect(paths[1]).toMatchObject({ stroke: false });
  expect(paths[1]!.commands.map(([name]) => name)).toEqual(['moveTo', 'arcTo', 'lineTo', 'close']);
});

test('points of an arc in two bytes have no sign when its circle would not fit otherwise', () => {
  const points = (type: 'i4' | 'u2', size: number): ArtArray => {
    const box = [bytes(type, 0, 0), bytes(type, 43200, 43200), bytes(type, 0, 21508), bytes(type, 21600, 0)];
    return artArray(size, [...box, ...box, bytes(type, 21600, 21600)]);
  };
  expect(read({ type: 19, props: { pVertices: points('u2', 4) } }).geometry).toEqual(read({ type: 19, props: { pVertices: points('i4', 8) } }).geometry);
});

test('colors of the scheme, of the shape itself and changed ones', () => {
  expect(read({ props: { fillColor: 0x08000004 } }).fill).toEqual({ type: 'solid', color: { theme: 'accent1' } });
  // half as light as the line's color
  expect(read({ props: { fillColor: 0x108001f2, lineColor: 0x0000ff } }).fill)
    .toEqual({ type: 'solid', color: { rgb: 'FF0000', changes: [['gamma', 0], ['shade', 128 / 255], ['invGamma', 0]] } });
});

test('an extrusion becomes the camera and the material that DrawingML has for old ones', () => {
  const { scene3d } = read({ props: { f3D: true, fillColor: 0x0000ff } });
  expect(scene3d).toContain('<a:camera prst="legacyObliqueTopRight"/>');
  expect(scene3d).toContain('<a:sp3d extrusionH="430200" prstMaterial="legacyMatte">');
  expect(scene3d).toContain('<a:extrusionClr><a:srgbClr val="FF0000"/></a:extrusionClr>');
  expect(read({ props: { f3D: false, c3DExtrudeBackward: 5 } }).scene3d).toBeUndefined();
});

test('the sides of a body have their own color if one is stated, whatever is said of its use', () => {
  const sides = (props: ArtProps) => /<a:extrusionClr><a:srgbClr val="(\w+)"/.exec(read({ props: { f3D: true, fillColor: 0x0000ff, ...props } }).scene3d ?? '')?.[1];
  expect([sides({ c3DExtrusionColor: 0x0066ff, fc3DUseExtrusionColor: false }), sides({}), sides({ fillType: 7 })]).toEqual(['FF6600', 'FF0000', undefined]);
});

test('the lights of an extrusion are the ones that PowerPoint 2021 makes of them', () => {
  const light = (props: ArtProps) => /rig="legacy(\w+)" dir="(\w+)"/.exec(read({ props: { f3D: true, ...props } }).scene3d ?? '')?.slice(1).join(' ');
  const strong = (ambient: number, key: number, fill: number): ArtProps => ({ c3DAmbientIntensity: ambient / 65_536, c3DKeyIntensity: key / 65_536, c3DFillIntensity: fill / 65_536 }), from = ([x, y]: readonly [number, number]): ArtProps => ({ c3DKeyX: x * 50_000, c3DKeyY: y * 50_000 });
  expect([light({}), light(strong(20_000, 38_000, 38_000)), light(strong(10_000, 44_000, 24_000)), light(strong(4_000, 52_000, 14_000))]).toEqual(['Flat3 b', 'Flat3 b', 'Normal3 b', 'Harsh3 b']);
  expect([light({ c3DAmbientIntensity: 0.1 }), light({ c3DKeyIntensity: 0.5 }), light({ c3DFillIntensity: 0.5 })]).toEqual(['Flat1 r', 'Flat1 r', 'Flat1 r']); // no light of old versions
  expect(([[0, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]] as const).map((place) => light(from(place)))).toEqual(['Flat1 t', 'Flat2 b', 'Flat3 l', 'Flat4 t', 'Flat3 t', 'Flat2 t', 'Flat3 r', 'Flat4 b']);
});

test('a color that refers to itself is no endless loop', () => {
  expect(read({ props: { fillColor: 0x100000f0 } }).fill?.type).toBe('solid');
});

test('the focus of a gradient says where the second color is', () => {
  const [red, blue] = [{ rgb: 'FF0000' }, { rgb: '0000FF' }], stops = [{ at: 0, color: red }, { at: 1, color: blue }];
  const spread = (focus: number) => focused(stops, focus).map(({ at, color }) => [at, 'rgb' in color && color.rgb]);
  expect(spread(1)).toEqual([[0, 'FF0000'], [1, '0000FF']]);
  expect(spread(0)).toEqual([[0, '0000FF'], [1, 'FF0000']]);
  expect(spread(0.5)).toEqual([[0, 'FF0000'], [0.5, '0000FF'], [1, 'FF0000']]);
  expect(spread(-0.5)).toEqual([[0, '0000FF'], [0.5, 'FF0000'], [1, '0000FF']]);
});

test('gradients turn the other way round and begin at the top', () => {
  expect(read({ props: { fillType: 7, fillAngle: 135, fillFocus: 100 } }).fill).toMatchObject({ angle: 315, scaled: true });
});

test('gradients of negative angles have their colors the other way round', () => {
  const colors = { fillType: 7, fillColor: 0x0000ff, fillBackColor: 0xff0000 }, red = { rgb: 'FF0000' }, blue = { rgb: '0000FF' };
  // As PowerPoint converts them itself
  expect(read({ props: { ...colors, fillAngle: -90, fillFocus: 100 } }).fill).toMatchObject({ angle: 0, stops: [{ at: 0, color: red }, { at: 1, color: blue }] });
  expect(read({ props: { ...colors, fillAngle: -45, fillFocus: 0 } }).fill).toMatchObject({ angle: 315, stops: [{ at: 0, color: blue }, { at: 1, color: red }] });
  // As it draws them
  expect(read({ props: { ...colors, fillAngle: -90, fillFocus: 50 } }).fill).toMatchObject({ stops: [{ at: 0, color: blue }, { at: 0.5, color: red }, { at: 1, color: blue }] });
  expect(read({ props: { ...colors, fillAngle: 90, fillFocus: 50 } }).fill).toMatchObject({ stops: [{ at: 0, color: red }, { at: 0.5, color: blue }, { at: 1, color: red }] });
});

test('freeforms whose coordinates have no size are as large as their points', () => {
  const props: ArtProps = {
    geoRight: 0, geoBottom: 0,
    pVertices: artArray(8, [bytes('i4', 0, 0), bytes('u4', 0x80000001, 0), bytes('u4', 0x80000001, 0x80000000), bytes('u4', 0, 0x80000000)]),
    pGuides: artArray(8, [bytes('u2', 0, 5000, 0, 0), bytes('u2', 0, 15000, 0, 0)]),
    pInscribe: artArray(16, [bytes('u4', 0, 0, 0x80000001, 0x80000000)]),
  };
  const { geometry } = read({ type: 0, props }), custom = geometry && 'custom' in geometry ? geometry.custom : undefined;
  expect(custom?.paths).toEqual([{ width: 15000, height: 5000, commands: [['moveTo', 0, 0], ['lineTo', 15000, 0], ['lineTo', 15000, 5000], ['lineTo', 0, 5000], ['close']] }]);
  expect(custom?.textRect).toEqual({ left: 0, top: 0, right: 'r', bottom: 'b' });
  // PowerPoint leaves no room around their text, whatever the file says.
  expect(read({ type: 0, props: { ...props, dxTextLeft: 91440, dyTextTop: 45720 }, text: true }).body).toMatchObject({ insetLeft: 0, insetTop: 0 });
  expect(read({ type: 1, props: { dxTextLeft: 91440, dyTextTop: 45720 }, text: true }).body).toMatchObject({ insetLeft: 7.2, insetTop: 3.6 });
});

test('freeforms with formulas become custom geometry', () => {
  const props: ArtProps = {
    geoRight: 100, geoBottom: 200, shapePath: 4,
    pVertices: artArray(8, [bytes('i4', 0, 0), bytes('i4', 100, 0), bytes('u4', 0x80000000, 200)]),
    pSegmentInfo: artArray(2, [bytes('u2', 0x4000), bytes('u2', 2), bytes('u2', 0x6001), bytes('u2', 0x8000)]),
    pGuides: artArray(8, [bytes('u2', 0x2001, 0x142, 1, 4)]), // width / 4
  };
  const { geometry } = read({ type: 0, props });
  expect(geometry && 'custom' in geometry && geometry.custom.paths).toEqual([{
    width: 10000, height: 20000, commands: [['moveTo', 0, 0], ['lineTo', 10000, 0], ['lineTo', 2500, 20000], ['close']],
  }]);
});

test('WordArt: the look of the shape is that of its letters', () => {
  const { text, body, fill } = read({ type: 144, props: { gtextUNICODE: 'One\r\nTwo', gtextFont: 'Impact', gtextSize: 40, fillColor: 0x0000ff, gtextFBold: true } });
  expect(body).toMatchObject({ warp: { preset: 'textArchUp' }, wrap: false });
  expect(fill).toEqual({ type: 'none' });
  expect(text?.blocks.map((block) => block.type === 'paragraph' && 'content' in block && block.content)).toEqual(['One', 'Two'].map((line) => [
    { text: line, props: { font: { latin: 'Impact', eastAsian: 'Impact' }, size: 40, bold: true, color: { rgb: 'FF0000' }, outline: expect.anything() } }]));
});

test('WordArt: the depth is that of the letters, not of a box around them', () => {
  const { scene3d, body } = read({ type: 144, props: { gtextUNICODE: 'One', f3D: true } });
  expect(scene3d).toBeUndefined();
  expect(body?.scene3d).toContain('legacyObliqueTopRight');
});

test('the color that is transparent is one of the picture before it is made lighter', () => {
  const picture = readDrawings(readShapes(drawing(shape({ type: 75, anchor: [0, 0, 9, 9], props: { pib: 1, pictureTransparent: 0xffffff, pictureBrightness: -0.06 } }))), host())[0];
  expect(picture?.type === 'picture' && picture.image.changes?.map(({ type }) => type)).toEqual(['recolor', 'luminance']);
});

test('connectors know what they join', () => {
  const rule = writeContainer(0xf005, [writeRecord(0xf012, bytes('u4', 2, 1025, 1026, 1027, 3, 1), { version: 1 })]);
  const inside = group([0, 0, 0, 0], GROUP | PATRIARCH, {}, shape({ id: 1025, anchor: [0, 0, 9, 9] }), shape({ id: 1026, anchor: [20, 0, 9, 9] }), shape({ id: 1027, type: 32, anchor: [9, 4, 9, 0] }));
  const found = readDrawings(readShapes(writeContainer(0xf002, [inside, rule])), host());
  expect(found[2]).toMatchObject({ connector: { start: { shape: '1025', site: 3 }, end: { shape: '1026', site: 1 } }, fill: { type: 'none' } });
});

test('numbers that are there twice are made unique', () => {
  const found = readDrawings(readShapes(drawing(shape({ id: 1025, anchor: [0, 0, 1, 1] }), shape({ id: 1025, anchor: [0, 0, 1, 1] }))), host());
  expect(found.map(({ id }) => id)).toEqual(['1025', '1026']);
});

test('groups that go on for ever and records cut short cost only themselves', () => {
  let nested = shape({ anchor: [0, 0, 1, 1] });
  for (let i = 0; i < 300; i++) nested = group([0, 0, 1, 1], GROUP, { anchor: [0, 0, 1, 1] }, nested);
  const warnings: string[] = [];
  expect(readShapes(drawing(nested, shape({ id: 7 })), ({ message }) => warnings.push(message)).shapes.map(({ id }) => id)).toEqual([1024, 7]);
  expect(warnings).toHaveLength(1);
  const whole = drawing(shape({ props: { wzName: 'cut' } }));
  for (let length = 0; length < whole.length; length++) readDrawings(readShapes(whole.subarray(0, length)), host());
});

test('the slant of a binary shadow follows the size of the output axis, including a negative scale', () => {
  // Two PowerPoint saves. The first has kx = 30°, the second kx = 45° and ky = -20°.
  const shadow = (props: ArtProps) => read({ props: { fShadow: true, shadowType: 2, shadowOriginY: 0.5, ...props } }).effects!.outerShadow!;
  expect(shadow({ shadowScaleXToX: 1.25, shadowScaleYToY: -0.5, shadowScaleYToX: 47297 / 65536 })).toMatchObject({
    scaleX: 1.25, scaleY: -0.5, skewX: expect.closeTo(30, 2),
  });
  expect(shadow({ shadowScaleXToX: -1.5, shadowScaleYToX: 1.5, shadowScaleXToY: -23853 / 65536 })).toMatchObject({
    scaleX: -1.5, skewX: 45, skewY: expect.closeTo(-20, 2),
  });
});

test('PowerPoint recognises the old double and perspective shadows only with their original highlight and projection', () => {
  const shadow = (props: ArtProps) => read({ props: { fShadow: true, ...props } }).effects!.outerShadow!;
  const double = { shadowType: 5, pictureDblCrMod: 0x103303f3, shadowHighlight: 0x106603f3, shadowOffsetX: 12700, shadowOffsetY: 12700, shadowSecondOffsetX: 0, shadowSecondOffsetY: 0 };
  expect(shadow(double)).toMatchObject({ preset: 17, distance: 1.41, direction: 45 });
  expect(shadow({ ...double, shadowType: 1 })).toMatchObject({ preset: 13 });
  expect(shadow({ ...double, shadowHighlight: 0xff00ff }).preset).toBeUndefined();
  expect(shadow({ ...double, pictureDblCrMod: 0 }).preset).toBeUndefined();
  const below = { shadowType: 2, shadowScaleYToX: -92680 / 65536, shadowScaleYToY: -1, shadowPerspectiveY: -16 / 65536, shadowOriginX: 0.5, shadowOriginY: 0.5 };
  expect(shadow(below).preset).toBe(16);
  expect(shadow({ ...below, shadowPerspectiveY: 0 })).toMatchObject({ scaleY: -1, skewX: expect.closeTo(-54.735, 2), align: 'br' });
});

test('what holds for all shapes does not frame, fill or shadow pictures', () => {
  const defaults = { fFilled: true, fLine: true, fShadow: true };
  const picture = read({ type: 75, props: { pib: 1 } }, { defaults });
  expect(picture.type).toBe('picture');
  expect([picture.fill, picture.line, picture.effects]).toEqual([undefined, undefined, undefined]);
  expect(read({ type: 75, props: { pib: 1, fShadow: true } }, { defaults }).effects?.outerShadow).toBeDefined();
  expect(read({ type: 1 }, { defaults }).effects?.outerShadow).toBeDefined();
});

// Of all 17 diagrams in files of PowerPoint the picture for older versions is larger than the diagram, by up to 15 points on one side.
test('what stands for a shape in older versions covers more than it, and the DrawingML knows its box', () => {
  const box = { x: 14, y: 24, width: 90, height: 40 }, glow = { glow: { radius: 5, color: { theme: 'accent1' } } } as const, plain = { type: 'shape', id: '1025', frame: box, geometry: { preset: 'rect' }, effects: glow } as const;
  const picture = { type: 'picture', id: '1025', frame: box, image: { type: 'image' }, effects: glow } as const;
  const frameOf = (known: Drawing, type: number, anchor: readonly number[]): unknown => read({ type, anchor, props: { metroBlob: writeMetro(known, {})! } }).frame;
  expect(frameOf(plain, 75, [10, 20, 100, 50])).toEqual(box);
  expect(frameOf({ ...plain, frame: { ...box, rotation: 40 } }, 75, [10, 18, 100, 50])).toEqual({ ...box, rotation: 40 });
  expect(frameOf(picture, 75, [10, 20, 100, 50])).toEqual(box);
  expect(frameOf(plain, 75, [40, 20, 100, 50])).toEqual({ ...box, x: 45, y: 25 }); // moved
  // Made larger, some at one corner only, or something that every version can draw: the old records are right.
  for (const [known, type, anchor] of [[plain, 75, [10, 20, 200, 50]], [picture, 75, [14, 24, 100, 50]], [plain, 1, [10, 20, 100, 50]]] as const) {
    const [x, y, width, height] = anchor;
    expect(frameOf(known, type, anchor)).toEqual({ x, y, width, height });
  }
});

test('the same package beside several shapes is read for each, and its pictures are there once', () => {
  const data = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10, ...new Uint8Array(20)]), known = { type: 'picture', id: '1', frame: { x: 0, y: 0, width: 9, height: 9 }, image: { type: 'image', media: 'a.png' } } as const satisfies Drawing;
  const metroBlob = writeMetro(known, { 'a.png': { type: 'image/png', data } })!, pictures = new ArtPictures(), one = (id: number, x: number): Uint8Array => shape({ id, type: 75, anchor: [x, 0, 9, 9], props: { metroBlob } });
  expect(readDrawings(readShapes(drawing(one(1025, 0), one(1026, 50))), host({ pictures }))).toMatchObject([
    { type: 'picture', id: '1025', frame: { x: 0 }, image: { media: 'image1.png' } }, { type: 'picture', id: '1026', frame: { x: 50 }, image: { media: 'image1.png' } },
  ]);
  expect(Object.keys(pictures.media)).toEqual(['image1.png']);
});

test('a picture that the DrawingML leaves out is the one of the old properties', () => {
  const picture = writeRecord(0xf01e, concat([new Uint8Array(17), Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10, 1, 2, 3])]), { instance: 0x6e0 }), frame = { x: 10, y: 20, width: 100, height: 50 };
  const beside = (known: Drawing): ArtProps => ({ metroBlob: writeMetro(known, {})! }), line = { fill: { type: 'solid', color: { rgb: 'BFBFBF' } }, width: 0.75 } as const;
  expect(read({ type: 75, props: { ...beside({ type: 'picture', id: '1025', frame, line, image: { type: 'image' } }), pib: picture } })).toMatchObject({ type: 'picture', line, image: { media: 'image1.png' } });
  const filled = beside({ type: 'shape', id: '1025', frame, geometry: { preset: 'rect' }, fill: { type: 'image', opacity: 0.5 } });
  expect(read({ type: 1, props: { ...filled, fillType: 3, fillBlip: picture } }).fill).toMatchObject({ type: 'image', opacity: 0.5, media: 'image1.png' });
});

test('of text that is not there nothing is said about how it lies', () => {
  const props = { cdirFont: 2 };
  expect(read({ type: 1, props }, { turnsText: true }).body).toBeUndefined();
  expect(read({ type: 1, props, text: true }, { turnsText: true }).body).toEqual({ rotation: 180 });
});

test('a lock of the text says nothing about an object, which has none', () => {
  const props = { fLockText: true, fLockAspectRatio: true }, OLE = 0x10;
  expect(read({ type: 1, props }).locks).toEqual(['aspect', 'text']);
  expect(read({ type: 1, flags: OLE, props }).locks).toEqual(['aspect']);
});

test('a thousand pictures that lie in one another are not a thousand times as much', () => {
  let nested = new Uint8Array(1e5);
  const offsets: number[] = [];
  for (let i = 0; i < 1000; i++) nested = writeRecord(0xf01e, [new Uint8Array(16).fill(i % 250, 0, 1).fill(i >> 2, 1, 2), Uint8Array.of(0xff), nested], { instance: 0x6e0 });
  for (let i = 0; i < 1000; i++) offsets.push(i * 25);
  const entries = offsets.map((offset) => { const entry = new Uint8Array(36); new DataView(entry.buffer).setUint32(28, offset, true); return writeRecord(0xf007, entry, { instance: 6, version: 2 }); });
  const store = recordAt(writeRecord(0xf001, entries, { instance: 1000, version: 15 }), 0)!, pictures = new ArtPictures(store, nested, undefined, undefined, nested.length);
  expect(pictures.id(1000)).toBe('image1.png');
  expect(() => { for (let i = 1; i < 1000; i++) pictures.id(i); }).toThrow(DocumentError);
});

test('a control has no line and no fill, whatever it says, and neither has a shape that may not have them', () => {
  const props = { fLine: true, fFilled: true, lineColor: 0x08000001 }, NONE = { type: 'none' }, bare = { fill: NONE, line: { fill: NONE } };
  expect(read({ type: 201, props })).toMatchObject(bare);
  expect(read({ type: 1, props: { ...props, fLineOK: false, fFillOK: false } })).toMatchObject(bare);
  expect(read({ type: 201, props: { ...props, fLineOK: true } }).line?.fill?.type).toBe('solid');
});

test('where the old properties count, DrawingML that says something else of fill or line is not looked at', () => { // napierone 0044-doc.doc, 0348-doc.doc
  const frame = { x: 10, y: 20, width: 100, height: 50 }, black = { fill: { type: 'solid', color: { rgb: '000000' } }, width: 0.75 } as const;
  const known = { type: 'shape', id: '1025', frame, geometry: { preset: 'rect' }, fill: { type: 'solid', color: { rgb: 'FFFFFF' } }, line: black, effects: { softEdge: { radius: 4 } } } as const satisfies Drawing;
  const beside = (props: ArtProps, goesByOld = true): boolean => read({ type: 1, props: { ...props, metroBlob: writeMetro(known, {})! } }, { goesByOld }).effects !== undefined;
  expect([beside({}), beside({ lineWidth: 9525, fillColor: 0xffffff })]).toEqual([true, true]);
  for (const props of [{ fFilled: false }, { fillColor: 0xf1d9c6 }, { fLine: false }, { lineWidth: 31750 }, { lineColor: 0xff }, { fFitShapeToText: true }]) expect([beside(props), beside(props, false)]).toEqual([false, true]);
});
