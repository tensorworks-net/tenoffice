import { expect, test } from 'vitest';
import { readDepth } from './depth.ts';
import type { Coordinate, Drawing, Frame, Group, Insets, Shape } from '../../drawing/model.ts';
import { frameInParent } from '../../drawing/geometry/transform.ts';
import { paragraph, richText, run } from '../../text/text.ts';
import { fromEmu } from '../../units.ts';
import { bytes, concat, findRecord, recordAt, records, writeRecord } from '../records.ts';
import { ArtPictures, ArtPictureStore, patternBits } from './blips.ts';
import { bitsOfPattern, patternBitmap, presetOfPattern } from './patterns.ts';
import { readDrawings, type ArtHost } from './read.ts';
import { readShape, readShapes } from './shapes.ts';
import { closeGroup, fillGroup } from './frames.ts';
import { DASHES } from './line.ts';
import { bodyOf, fillOf, lineOf, NO_CENTER, propertiesOf } from './properties-of.ts';
import { withoutTheme } from './themed.ts';
import { ArtNumbers, writeDrawings, writeGroupContainer, writeSingle, type ArtWriteHost } from './write.ts';
import { writeGraphic } from '../../drawing/ooxml/drawing.ts';
import { Package } from '../../package/opc.ts';
import { parseXml, xml } from '../../package/xml.ts';
import { writeMetro, writePart } from './metro-write.ts';
import type { ArtProps } from './properties.ts';
import { PATTERNS } from '../../drawing/paint/patterns.ts';
import type { Media } from '../../document/document.ts';

const THEME = ['bg1', 'tx1', 'accent1'] as const;
const PNG = Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 16, 0, 0, 0, 8, 8, 2, 0, 0, 0]);
const BMP: Media = { type: 'image/bmp', data: patternBitmap('zigZag') };
const EMF = concat([bytes('u4', 1, 108, 0, 0, 95, 95, 0, 0, 2540, 2540, 0x464d4520), new Uint8Array(64)]);
const media: Record<string, Media> = { 'image1.png': { type: 'image/png', data: PNG }, 'image2.bmp': BMP, 'image3.emf': { type: 'image/x-emf', data: EMF } };

// Written with anchors in EMU, and read again.
function again(drawings: readonly Drawing[], options: Partial<ArtWriteHost> & Pick<ArtHost, 'plain' | 'knows'> & { readonly separate?: boolean } = {}): { readonly drawings: Drawing[]; readonly media: Record<string, Media> } {
  const host: ArtWriteHost = {
    pictures: new ArtPictureStore(media), numbers: new ArtNumbers(), colors: {},
    scheme: (color) => { const index = 'theme' in color ? THEME.indexOf(color.theme as 'bg1') : -1; return index < 0 ? undefined : index; },
    records: (_, { x, y, width, height }, child) => (child ? [] : [writeRecord(0xf010, bytes('i4', ...[x, y, width, height].map(fromEmu)))]), ...options,
  };
  const { container } = writeDrawings(drawings, host), group = writeGroupContainer(host, { ...(options.separate && { picturesAt: 100 }) });
  const pictures = new ArtPictures(recordAt(group.container, 0), options.separate ? concat([new Uint8Array(100), group.pictures]) : undefined);
  const reader: ArtHost = {
    pictures, scheme: (index) => ({ theme: THEME[index]! }), plain: options.plain ?? true, turnsText: options.turnsText ?? false, ...(options.knows && { knows: options.knows }),
    box: ({ host: [anchor] }) => {
      const view = anchor && new DataView(anchor.data.buffer, anchor.data.byteOffset), [x, y, width, height] = [0, 4, 8, 12].map((at) => (view?.getInt32(at, true) ?? 0) / 12700) as [number, number, number, number];
      return { x, y, width, height };
    },
  };
  return { drawings: readDrawings(readShapes(container), reader), media: pictures.media };
}

const FRAME = { x: 10, y: 20, width: 200, height: 100 };
const full: Shape = {
  type: 'shape', id: '1025', name: 'One', description: 'Alt', frame: { ...FRAME, rotation: 80, flipH: true }, geometry: { preset: 'roundRect', adjust: { adj: 30000 } },
  fill: { type: 'gradient', stops: [{ at: 0, color: { rgb: 'FF0000' } }, { at: 0.5, color: { rgb: '00FF00' } }, { at: 1, color: { theme: 'accent1' } }], angle: 45, scaled: true, rotateWithShape: true },
  line: { fill: { type: 'solid', color: { theme: 'tx1' } }, width: 2.25, dash: 'lgDash', cap: 'square', join: 'bevel', compound: 'double', tail: { type: 'triangle', width: 'large', length: 'small' } },
  effects: { outerShadow: { color: { rgb: '808080', changes: [['alpha', 0.5]] }, blur: 4, distance: 5, direction: 45, align: 'tl', rotateWithShape: false } },
  body: { insetLeft: 1, insetTop: 2, insetRight: 3, insetBottom: 4, anchor: 'center', wrap: false, direction: 'rotated270', fit: { type: 'shape' } }, blackWhite: 'gray', locks: ['aspect', 'text'],
};

test('a shape is read as it was written', () => {
  expect(again([full]).drawings).toEqual([full]);
});

test('a binary shadow carries the old offset pair or scaled matrix even without a DrawingML copy', () => {
  const shape = (preset: number): Shape => ({
    type: 'shape', id: '1025', frame: FRAME, effects: { outerShadow: { preset, color: { rgb: '783215' }, blur: 0, distance: 12, direction: 0 } },
  });
  const props = (preset: number) => propertiesOf(shape(preset), { pictures: new ArtPictureStore({}), colors: {} }).props;
  expect(props(13)).toMatchObject({ shadowType: 1, shadowHighlight: 0x106603f3, shadowOffsetX: 152400, shadowSecondOffsetX: 304800 });
  expect(props(18)).toMatchObject({ shadowType: 5, pictureDblCrMod: 0x103303f3, shadowOffsetX: 152400, shadowSecondOffsetX: -152400 });
  expect(props(7)).toMatchObject({ shadowType: 2, shadowScaleYToX: expect.closeTo(0.86603, 4), shadowScaleYToY: -0.5, shadowOriginY: 0.5 });
  for (const preset of [11, 12, 13, 15, 16, 17, 18]) {
    const [saved] = again([shape(preset)]).drawings;
    expect(saved).toMatchObject({ effects: { outerShadow: { preset: preset === 18 ? 17 : preset, distance: 12, direction: 0 } } });
  }
});

test('a large fade around a point is written as one that LibreOffice shows', () => {
  const typeOf = (focus: Insets, width?: number) => {
    const { fillType, fillAngle } = fillOf({ type: 'gradient', path: 'circle', focus, stops: [{ at: 0, color: { rgb: '000000' } }, { at: 1, color: { rgb: 'FFFFFF' } }] }, { pictures: new ArtPictureStore({}), colors: {} }, width);
    return fillAngle === undefined ? [fillType] : [fillType, fillAngle];
  };
  const middle = { left: 0.5, top: 0.5, right: 0.5, bottom: 0.5 }, above = { left: 0.5, top: 0, right: 0.5, bottom: 1 }, corner = { left: 1, top: 1, right: 0, bottom: 0 };
  expect([typeOf(middle), typeOf(corner, 700)]).toEqual([[5], [5]]);
  expect([typeOf(middle, 960), typeOf(above, 960), typeOf(corner, NO_CENTER)]).toEqual([[6], [7, 0], [7, 225]]); // down, and to the upper left
});

test('a fade of many colors has the two that come closest to it for programs that do not read the list', () => {
  const host = { pictures: new ArtPictureStore({}), colors: {} }, pair = (stops: readonly (readonly [at: number, rgb: string])[]) => {
    const { fillColor, fillBackColor, fillShadeColors } = fillOf({ type: 'gradient', stops: stops.map(([at, rgb]) => ({ at, color: { rgb } })) }, host);
    expect(fillShadeColors?.count).toBe(stops.length);
    return [fillColor, fillBackColor].map((color) => color!.toString(16).padStart(6, '0'));
  };
  expect(pair([[0, 'FFFFFF'], [0.4, '808080'], [1, '000000']])).toEqual(['ffffff', '000000']); // nearly straight: the ends
  const [from, to] = pair([[0, 'FFFFFF'], [0.2, '0000FF'], [0.6, 'FFFFFF'], [0.9, 'FF0000'], [1, 'FFFFFF']]) as [string, string]; // blue, green, red
  expect([from.slice(0, 2) > from.slice(4), to.slice(0, 2) < to.slice(4)]).toEqual([true, true]); // from a light blue to a light red
});

test("dashes of one's own have the nearest known ones beside them, for programs that read only these", () => {
  const dashing = (dash: readonly number[]) => lineOf({ fill: { type: 'solid', color: { rgb: '000000' } }, dash }, { pictures: new ArtPictureStore({}), colors: {} });
  expect(dashing([3, 7])).toMatchObject({ lineDashing: DASHES.indexOf('dash'), lineDashStyle: { count: 2 } });
  expect([[1, 1], [9, 3, 1, 3], [1, 2, 3, 4, 5]].map((dash) => dashing(dash).lineDashing)).toEqual([DASHES.indexOf('sysDot'), DASHES.indexOf('lgDashDot'), DASHES.indexOf('dash')]);
});

test('the depth of old shapes comes back', () => {
  const color = 0x0000ff;
  for (const props of [{}, { c3DSkewAngle: -45, c3DKeyX: -50_000 }, { c3DSkewAmount: 0, c3DExtrudeBackward: 100_000 }, { c3DSkewAngle: 90, fc3DMetallic: true }, { c3DRenderMode: 1, c3DXRotationAngle: 25, c3DYRotationAngle: -25 },
    { fc3DParallel: false }, { fc3DParallel: false, c3DXViewpoint: 0, c3DYViewpoint: 1_250_000, fc3DUseExtrusionColor: true, c3DExtrusionColor: color, c3DSpecularAmt: 1 }]) {
    const scene3d = readDepth({ f3D: true, fillColor: color, ...props }, () => undefined);
    expect(again([{ ...full, scene3d }]).drawings[0]).toMatchObject({ scene3d });
    const letters: Shape = { ...full, geometry: { preset: 'rect' }, body: { warp: { preset: 'textArchUp' }, wrap: false, fromWordArt: true, ...(scene3d && { scene3d }) }, text: richText('a') };
    expect(again([letters]).drawings[0]).toMatchObject({ body: { scene3d } });
  }
});

test('bodies are seen from where PowerPoint shows them from', () => {
  // Turned like this, WordArt shows its lower and right sides.
  expect(readDepth({ f3D: true, fc3DParallel: false, c3DXRotationAngle: 18, c3DYRotationAngle: 18 }, () => undefined)).toContain('<a:rot lat="20520000" lon="1080000" rev="0"/>');
});

test('colors that come back the way they went are written with a focus', () => {
  const [red, blue] = [{ rgb: 'FF0000' }, { rgb: '0000FF' }], fill = { type: 'gradient', angle: 90, stops: [{ at: 0, color: blue }, { at: 0.4, color: red }, { at: 1, color: blue }] } as const;
  expect(again([{ ...full, fill }]).drawings[0]).toMatchObject({ fill });
  expect(fillOf(fill, { pictures: new ArtPictureStore({}), colors: {} })).toMatchObject({ fillColor: 0xff0000, fillBackColor: 0x0000ff, fillFocus: 40 });
});

test('WordArt stands as it did when it is mirrored or turned', () => {
  const seen = (frame: { readonly rotation?: number; readonly flipV?: boolean; readonly flipH?: boolean }, rotation?: number): number => {
    const body = { warp: { preset: 'textArchUp' }, wrap: false, fromWordArt: true, ...(rotation && { rotation }) } as const;
    const [found] = again([{ type: 'shape', id: '1', geometry: { preset: 'rect' }, frame: { ...FRAME, ...frame }, body, text: richText('a') }]).drawings;
    return ((found?.frame?.rotation ?? 0) + (found?.frame?.flipV ? 180 : 0) + (found?.type === 'shape' ? found.body?.rotation ?? 0 : 0)) % 360;
  };
  expect([seen({}), seen({ rotation: 30, flipH: true, flipV: true }), seen({ rotation: 30, flipV: true }), seen({ rotation: 30, flipH: true }), seen({ rotation: 30 }, 180)]).toEqual([0, 210, 210, 30, 210]);
});

const typed = (_: Drawing, { x, y, width, height }: Frame): Uint8Array[] => [writeRecord(0xf010, bytes('i4', ...[x, y, width, height].map(fromEmu))), writeRecord(0xf00d, new Uint8Array())];

test('text stands as it did in shapes that are mirrored or turned', () => {
  const seen = (frame: Partial<typeof FRAME & { rotation: number; flipV: boolean; flipH: boolean }>, rotation?: number) => {
    const [found] = again([{ type: 'shape', id: '1', geometry: { preset: 'homePlate' }, frame: { ...FRAME, ...frame }, body: { ...(rotation && { rotation }) }, text: richText('a') }], { records: typed }).drawings;
    const { rotation: turn = 0, flipH = false, flipV = false } = found!.frame!, body = found!.type === 'shape' ? found!.body?.rotation ?? 0 : 0;
    return { shape: [flipV ? (turn + 180) % 360 : turn, flipH !== flipV], text: (turn + (flipV ? 180 : 0) + body) % 360 }; // mirrored upside down is mirrored sideways and turned
  };
  expect(seen({ rotation: 180 }, 180)).toEqual({ shape: [180, false], text: 0 });
  expect(seen({ rotation: 180 })).toEqual({ shape: [180, false], text: 180 });
  expect(seen({ flipV: true })).toEqual({ shape: [180, true], text: 180 });
  expect(seen({ flipV: true }, 180)).toEqual({ shape: [180, true], text: 0 });
  expect(seen({ rotation: 30, flipH: true })).toEqual({ shape: [30, true], text: 30 });
});

test('in PowerPoint text that is turned over is written as that', () => {
  for (const preset of ['homePlate', 'trapezoid']) for (const flipV of [false, true]) for (const rotation of [0, 180]) {
    const shape: Drawing = { type: 'shape', id: '1', geometry: { preset }, frame: { ...FRAME, ...(flipV && { flipV }) }, body: { ...(rotation && { rotation }) }, text: richText('a') };
    const [found] = again([shape], { records: typed, turnsText: true }).drawings;
    expect([found?.frame, found?.type === 'shape' && (found.body?.rotation ?? 0)]).toEqual([shape.frame, rotation]);
  }
  const upright: Drawing = { type: 'shape', id: '1', frame: { ...FRAME }, body: { rotation: 180, direction: 'rotated90' }, text: richText('a') };
  const [found] = again([upright], { records: typed, turnsText: true }).drawings;
  expect(found).toMatchObject({ frame: { rotation: 180, flipH: true, flipV: true }, body: { direction: 'rotated90' } }); // which is the same
});

test('the coordinates of a group are what the boxes of its children cover', () => {
  const child = (id: string, frame: Frame): Shape => ({ type: 'shape', id, geometry: { preset: 'rect' }, frame });
  const group: Group = {
    type: 'group', id: '1', frame: { x: 100, y: 100, width: 200, height: 100, rotation: 90, flipH: true }, inner: { x: 0, y: 0, width: 400, height: 200 },
    children: [child('2', { x: 0, y: 0, width: 100, height: 40, rotation: 90 }), child('3', { x: 200, y: 100, width: 40, height: 40 })],
  };
  const closed = closeGroup(group);
  expect(closed.inner).toEqual({ x: 30, y: -30, width: 210, height: 170 }); // the first is on its side
  const middles = ({ children, ...rest }: Group) => children.map(({ frame }) => frameInParent(frame!, rest)).map(({ x, y, width, height, rotation = 0 }) => [x + width / 2, y + height / 2, rotation].map(Math.round));
  expect(middles(closed)).toEqual(middles(group));
  expect(closeGroup(closed)).toEqual(closed);
});

test.each([30, 60, 90, 145])('a nested group turned %i degrees keeps its position in a stretched parent', (rotation) => {
  const label: Shape = { type: 'shape', id: '4', frame: { x: 120, y: 80, width: 57, height: 32 }, geometry: { preset: 'rect' } };
  const nested: Group = {
    type: 'group', id: '3', frame: { x: 40, y: 20, width: 170, height: 140, rotation, flipH: true },
    inner: { x: 0, y: 0, width: 250, height: 175 }, children: [label],
  };
  const group: Group = {
    type: 'group', id: '2', frame: { x: 140, y: 190, width: 600, height: 125, rotation: 30, flipV: true },
    inner: { x: 0, y: 0, width: 280, height: 180 }, children: [nested],
  };
  function place(outer: Group) {
    const inner = outer.children[0] as Group;
    return frameInParent(inner.children[0]!.frame!, { frame: frameInParent(inner.frame!, outer), inner: inner.inner });
  }
  const closed = closeGroup(group), before = place(group), after = place(closed);
  for (const key of ['x', 'y', 'width', 'height'] as const) expect(after[key]).toBeCloseTo(before[key], 6);
  expect(closeGroup(closed)).toEqual(closed);
});

test('a group that stands for a chart keeps its box, which a shape fills that is not seen', () => {
  const box = { x: 0, y: 0, width: 200, height: 100 }, bar: Shape = { type: 'shape', id: '2', geometry: { preset: 'rect' }, frame: { x: 50, y: 20, width: 10, height: 80 } };
  const group: Group = { type: 'group', id: '1', frame: FRAME, inner: box, children: [bar] }, filled = fillGroup(group);
  expect(filled.children).toMatchObject([{ frame: box, fill: { type: 'none' } }, bar]);
  expect(fillGroup(filled)).toEqual(filled);
});

test('the upcoming shape numbers include a new cluster for a background and the extra shapes in a group', () => {
  const numbers = new ArtNumbers(), first = numbers.drawing();
  for (let i = 0; i < 1024; i++) first.next();
  first.next(false); // a background gets a number even though it does not count towards the shape total
  const label: Shape = { type: 'shape', id: '0', frame: FRAME, text: richText('label'), textFrame: FRAME };
  const target: Shape = { type: 'shape', id: '0', frame: FRAME };
  const nested: Group = { type: 'group', id: '0', frame: FRAME, inner: FRAME, children: [target] };
  const group: Group = { ...nested, children: [label, nested], background: { fill: { type: 'solid', color: { rgb: 'FF0000' } } } };
  expect(fillGroup(group).children).toMatchObject([{}, { textBox: true, text: label.text }, nested]);
  const ids = numbers.upcoming([group]), actual = new Map<Drawing, number>();
  writeDrawings([group], { numbers, pictures: new ArtPictureStore({}), colors: {}, records: (drawing, _, __, id) => { actual.set(drawing, id); return []; } });
  expect(ids.get(target)).toBe(3 * 1024 + 6);
  expect(ids.get(target)).toBe(actual.get(target));
});

test('text is turned by its body, whether or not that says how lines run', () => {
  expect(bodyOf({ rotation: 90, direction: 'horizontal' }).txflTextFlow).toBe(3);
  expect(bodyOf({ direction: 'horizontal' }).txflTextFlow).toBe(0);
  expect(bodyOf({ wrap: true }).txflTextFlow).toBeUndefined();
  // PowerPoint 2021 shows the flows 2, 3 and 5 as text that is not turned
  expect((['rotated90', 'rotated270', 'eastAsian', 'mongolian', 'stacked'] as const).map((direction) => bodyOf({ direction }, true))).toEqual([{ cdirFont: 1 }, { cdirFont: 3 }, { txflTextFlow: 1 }, { txflTextFlow: 1 }, { txflTextFlow: 1 }]);
});

test('text that has a place of its own in a diagram gets a box of its own', () => {
  const arrow: Shape = { type: 'shape', id: '3', geometry: { preset: 'homePlate' }, frame: { ...FRAME, rotation: 180 }, text: richText('upright'), textFrame: { x: 20, y: 30, width: 50, height: 10, rotation: 180 } };
  const [group] = again([{ type: 'group', id: '2', frame: FRAME, inner: FRAME, children: [arrow] }]).drawings, [shape, text] = group?.type === 'group' ? group.children : [];
  expect(shape).toMatchObject({ geometry: { preset: 'homePlate' }, frame: { rotation: 180 } });
  expect(text).toMatchObject({ textBox: true, frame: { x: 20, y: 30, width: 50, height: 10 }, fill: { type: 'none' } });
  expect(text?.frame?.rotation).toBeUndefined();
});

test('theme colors that are darker or lighter keep their theme', () => {
  const color = { theme: 'accent1', changes: [['gamma', 0], ['shade', 0.6], ['invGamma', 0]] } as const;
  expect(again([{ ...full, fill: { type: 'solid', color } }]).drawings[0]).toMatchObject({ fill: { type: 'solid', color } });
});

test('groups in groups keep where everything is', () => {
  const child = (id: string, x: number): Shape => ({ type: 'shape', id, frame: { x, y: 0, width: 50, height: 25 }, geometry: { preset: 'ellipse' }, fill: { type: 'none' }, line: { fill: { type: 'none' } } });
  const inner = { type: 'group', id: '1026', frame: { x: 0, y: 0, width: 100, height: 50 }, inner: { x: 0, y: 0, width: 200, height: 100 }, children: [child('1027', 0), child('1028', 150)] } as const;
  const [found] = again([{ type: 'group', id: '1025', frame: FRAME, inner: { x: 0, y: 0, width: 100, height: 50 }, children: [inner] }]).drawings;
  expect(found).toMatchObject({ frame: FRAME, children: [{ frame: { x: 10, y: 20, width: 200, height: 100 }, children: [{ frame: { x: 10, y: 20, width: 50, height: 25 } }, { frame: { x: 160, y: 20 } }] }] });
});

test.each([false, true])('pictures of every kind, beside the shapes or in a stream of their own (%s)', (separate) => {
  const pictures = Object.keys(media).map((id, i): Drawing => ({ type: 'picture', id: `${1025 + i}`, frame: FRAME, image: { type: 'image', media: id, crop: { left: 0.25, top: 0, right: 0, bottom: 0.5 } } }));
  const found = again([...pictures, { ...pictures[0]!, id: '1030' }], { separate });
  expect(Object.values(found.media).map(({ type, data }) => [type, Array.from(data)])).toEqual(Object.values(media).map(({ type, data }) => [type, Array.from(data)]));
  expect(found.drawings.map((drawing) => drawing.type === 'picture' && drawing.image.media)).toEqual(['image1.png', 'image2.bmp', 'image3.emf', 'image1.png']);
  expect(found.drawings[0]).toMatchObject(pictures[0]!.type === 'picture' ? { image: { crop: { left: 0.25, top: 0, right: 0, bottom: 0.5 } } } : {});
});

test('patterns go through bitmaps, with white for the foreground', () => {
  for (const preset of Object.keys(PATTERNS)) {
    const bits = patternBits({ type: 'image/bmp', data: patternBitmap(preset) });
    expect([preset, bits]).toEqual([preset, bitsOfPattern(preset)]);
    expect(PATTERNS[presetOfPattern(bits!)!]).toBe(PATTERNS[preset]);
  }
  const fill = { type: 'pattern', preset: 'zigZag', foreground: { rgb: 'FF0000' }, background: { theme: 'bg1' } } as const;
  expect(again([{ ...full, fill }]).drawings[0]).toMatchObject({ fill });
  expect(again([{ ...full, line: { fill, width: 6 } }]).drawings[0]).toMatchObject({ line: { fill, width: 6 } });
});

test('shapes can be filled with what is behind the slide, and keep their color for where there is no such thing', () => {
  const fill = { type: 'solid', color: { theme: 'accent1' } } as const;
  const [found, group] = again([{ ...full, fill, backgroundFill: true }, { ...full, id: '1026', fill: { type: 'group' } }]).drawings;
  expect(found).toMatchObject({ backgroundFill: true, fill });
  expect(group).toMatchObject({ fill: { type: 'none' } }); // the group has none
  expect(group).not.toHaveProperty('backgroundFill');
});

test('shapes that the old types do not have are written as freeforms', () => {
  const [found] = again([{ ...full, frame: FRAME, geometry: { preset: 'heptagon' } }]).drawings as Shape[];
  const path = found?.geometry && 'custom' in found.geometry && found.geometry.custom.paths[0];
  expect(path && path.commands.map(([name]) => name).join(' ')).toBe('moveTo lineTo lineTo lineTo lineTo lineTo lineTo close');
});

test('a freeform keeps the coordinates it was drawn in, and needs no DrawingML beside it', () => {
  const site = (x: Coordinate, y: Coordinate) => ({ angle: 0, x, y }), corners = [['moveTo', 0, 2900], ['lineTo', 46400, 0], ['lineTo', 23300, 25700], ['close']] as const;
  const custom = {
    guides: [['g0', '*/ 29 h 257'], ['g1', '*/ 233 w 464']] as const, sites: [site(0, 'g0'), site('g1', 'b')], paths: [{ width: 46400, height: 25700, commands: corners }],
  };
  const beside: Drawing[] = [];
  const options = { metro: (drawing: Drawing) => { beside.push(drawing); return drawing; }, enough: { scheme: (index: number) => ({ theme: THEME[index]! }), text: () => true } };
  expect(again([{ ...full, geometry: { custom } }], options).drawings).toMatchObject([{ geometry: { custom } }]);
  expect(beside).toEqual([]);
  // Points between whole coordinates
  const fine = { custom: { paths: [{ width: 3, height: 2, commands: [['moveTo', 0, 0], ['lineTo', 1.5, 2], ['lineTo', 3, 0]] as const }] } };
  expect(again([{ ...full, geometry: fine }]).drawings).toMatchObject([{ geometry: { custom: { paths: [{ width: fromEmu(200), commands: [['moveTo', 0, 0], ['lineTo', fromEmu(100), fromEmu(100)], ['lineTo', fromEmu(200), 0]] }] } } }]);
});

test('saying the usual needs no DrawingML, saying anything else does', () => {
  const beside: Drawing[] = [], options = { metro: (drawing: Drawing) => { beside.push(drawing); return drawing; }, enough: { scheme: (index: number) => ({ theme: THEME[index]! }), text: () => true } };
  again([{ ...full, locks: ['text', 'aspect'], body: { ...full.body, columns: 1, columnGap: 0, columnsRtl: false, upright: false, verticalOverflow: 'overflow' } }], options);
  expect(beside).toEqual([]);
  const columns: Shape = { ...full, body: { ...full.body, columns: 2 } };
  again([columns], options);
  expect(beside).toEqual([columns]);
});

test('WordArt is written as WordArt', () => {
  const text = richText([paragraph([run('Hello', { size: 40, bold: true, color: { rgb: 'FF0000' }, font: { latin: 'Impact', eastAsian: 'Impact' } })], { align: 'center' })]);
  const [found] = again([{ type: 'shape', id: '1025', frame: FRAME, text, body: { warp: { preset: 'textArchUp' } } }]).drawings as Shape[];
  expect(found).toMatchObject({ text, body: { warp: { preset: 'textArchUp' } }, line: { fill: { type: 'none' } } });
});

test('WordArt filled by whole lines stays so, though DrawingML cannot say it', () => {
  const text = richText([paragraph([run('Hello', { size: 40 })], { align: 'center', lineHeight: 'fonts' })]), body = { warp: { preset: 'textPlain' }, fromWordArt: true, fullLines: true } as const;
  const both = (fullLines: boolean) => again([{ type: 'shape', id: '1025', frame: FRAME, text, body: { ...body, fullLines } }], { metro: (drawing) => drawing, plain: false }).drawings[0];
  expect(both(true)).toMatchObject({ body, text: { blocks: [{ props: { lineHeight: 'fonts' } }] } });
  expect((both(false) as Shape).body?.fullLines).toBeUndefined();
});

test('connectors keep their ends', () => {
  const connector: Shape = { ...full, id: '1027', frame: FRAME, geometry: { preset: 'straightConnector1' }, connector: { start: { shape: '1025', site: 2 }, end: { shape: '1026', site: 0 } } };
  expect(again([{ ...full }, { ...full, id: '1026' }, connector]).drawings[2]).toMatchObject({ connector: connector.connector });
});

test('with DrawingML beside the shapes nothing is lost', () => {
  const rich: Shape = {
    ...full, frame: FRAME, geometry: { preset: 'heptagon' }, style: { line: { index: 0 }, fill: { index: 2, color: { theme: 'accent3' } }, effect: { index: 0 }, font: { role: 'none' } }, effects: { glow: { radius: 5, color: { theme: 'accent6' } } },
    text: richText([paragraph('Text')]), locks: ['aspect'],
  };
  expect(again([rich], { metro: (drawing) => drawing, plain: false }).drawings).toEqual([rich]);
});

// What Office demands of the package ([MS-OI29500] 3.1.4), and that PowerPoint calls a connector `p:sp`.
test('the DrawingML beside a shape says of which kind it is, and that it counts', () => {
  const line: Shape = { type: 'shape', id: '1025', name: 'Line', frame: FRAME, geometry: { preset: 'line' }, connector: {}, line: { fill: { type: 'solid', color: { theme: 'accent1' } }, width: 2 }, effects: { glow: { radius: 5, color: { theme: 'accent6' } } } };
  for (const [drawing, type, relationship, name] of [[line, 'DrsConnector', 'connectorXml', 'p:sp'], [{ ...full, id: '1025' }, 'DrsShape', 'shapeXml', 'p:sp']] as const) {
    const file = Package.read(writeMetro(drawing, media)!), [main, down] = file.relationships(''), root = parseXml(file.data(main!.target)!);
    expect([main!.type, root.name, file.type(main!.target)]).toEqual([relationship, name, `application/vnd.ms-office.${type}+xml`]);
    expect([down!.type, file.type(down!.target), parseXml(file.data(down!.target)!)]).toMatchObject(['downRev', 'application/vnd.ms-office.DrsDownRev+xml', { name: 'a:downRevStg', attributes: { shapeCheckSum: '', shapeId: '1025', ver: '1' } }]);
  }
  const [connector] = again([line], { metro: (drawing) => drawing, plain: false }).drawings;
  expect(connector).toMatchObject({ connector: {}, geometry: line.geometry, effects: line.effects });
  expect(connector).not.toHaveProperty('extra');
});

// Word has one for a whole group, and says no size in that of a shape.
test('the DrawingML of a group is for the shapes in it too, and what it does not say stays', () => {
  const inside: Shape = { ...full, id: '1026', frame: { x: 10, y: 20, width: 50, height: 40 }, geometry: { preset: 'heptagon' }, effects: { glow: { radius: 5, color: { theme: 'accent1' } } } };
  const group: Drawing = { type: 'group', id: '1025', frame: FRAME, inner: FRAME, children: [inside] }, turned: Shape = { ...full, frame: { ...FRAME, rotation: 30 } };
  const word = (drawing: Drawing): ArtProps => ({
    metroBlob: writePart({ part: '/drs/e2oDoc.xml', relationship: 'graphicFrameDoc', uri: 'http://schemas.microsoft.com/office/2006/relationships/graphicFrameDoc' }, media, (context) => xml('wp:e2oholder', null, writeGraphic(drawing, context).graphic)),
  });
  expect(again([group], { plain: false, props: (drawing) => (drawing === group ? word(group) : undefined) }).drawings).toMatchObject([{ children: [{ geometry: inside.geometry, effects: inside.effects }] }]);
  const empty: Drawing = { ...group, children: [] };
  expect(again([empty], { plain: false, props: () => word(empty) }).drawings).toMatchObject([{ type: 'group', children: [] }]);
  expect(again([turned], { plain: false, props: word }).drawings).toMatchObject([{ frame: turned.frame, geometry: turned.geometry }]);
});

// PowerPoint shows the picture of a chart that was pasted from Word: 0033-ppt.ppt
test('what another program has put beside a shape is not read if the host does not know it', () => {
  const props = { metroBlob: writeMetro({ ...full, geometry: { preset: 'heptagon' } }, media)! }, shapeOf = (knows: (name: string) => boolean) =>
    again([full], { plain: false, props: () => props, knows: ({ name }) => knows(name) }).drawings[0];
  expect(shapeOf((name) => name === 'p:sp')).toMatchObject({ geometry: { preset: 'heptagon' } });
  expect(shapeOf((name) => name !== 'p:sp')).toMatchObject({ geometry: full.geometry });
});

test('numbers of shapes go on in another cluster when one is full', () => {
  const numbers = new ArtNumbers(), first = numbers.drawing(), second = numbers.drawing();
  const ids = Array.from({ length: 1025 }, () => first.next());
  expect([ids[0], ids[1023], ids[1024], second.next()]).toEqual([1024, 2047, 2048, 3072]);
  const { data } = recordAt(numbers.record(), 0)!, view = new DataView(data.buffer, data.byteOffset);
  expect(Array.from({ length: data.length / 4 }, (_, i) => view.getUint32(i * 4, true))).toEqual([4096, 4, 1026, 2, 1, 1024, 1, 1, 2, 1]);
});

test('a drawing says how many shapes it has', () => {
  const host: ArtWriteHost = { pictures: new ArtPictureStore({}), numbers: new ArtNumbers(), colors: {}, records: () => [] };
  const { data } = findRecord(records(recordAt(writeDrawings([full], host).container, 0)!), 0xf008)!;
  expect(Array.from(data)).toEqual([2, 0, 0, 0, 1, 4, 0, 0]);
});

test('one shape alone, with its picture behind it', () => {
  const host: ArtWriteHost = { pictures: new ArtPictureStore(media), numbers: new ArtNumbers(), colors: {}, records: () => [writeRecord(0xf010, bytes('i4', 0))] };
  const written = writeSingle({ type: 'picture', id: '7', frame: { x: 0, y: 0, width: 12, height: 6 }, image: { type: 'image', media: 'image3.emf' } }, host, 1026);
  const [container, entry, ...more] = records(written), pictures = new ArtPictures();
  expect(readShape(container!)).toMatchObject({ id: 1026, type: 75, props: { pib: 1 } });
  expect(pictures.media[pictures.add(entry!)!]).toEqual(media['image3.emf']);
  expect(more).toEqual([]);
});
test('a metafile that comes from such a file is written with the bytes it came with, but not once it was changed', () => {
  const first = new ArtPictureStore(media), blipOf = (store: ArtPictureStore): Uint8Array => store.write(0).pictures;
  first.add('image3.emf');
  const came = blipOf(first);
  came.fill(7, 8, 24);                     // its identifier, which nobody checks
  const pictures = new ArtPictures(), medium = pictures.media[pictures.add(recordAt(came, 0)!)!]!, written = (one: Media): Uint8Array => { const store = new ArtPictureStore({ one }); store.add('one'); return blipOf(store); };
  expect(medium).toEqual(media['image3.emf']);
  expect(written(medium)).toEqual(came);
  expect(written({ ...medium, data: medium.data.slice() }).slice(8, 24)).not.toEqual(came.slice(8, 24));
});

test('a GIF is kept as PNG, and pictures of a kind that there is no place for are told', () => {
  const gif: Media = { type: 'image/gif', data: Uint8Array.from(atob('R0lGODlhAQABAIAAAP///wAAACwAAAAAAQABAAACAkQBADs='), (character) => character.charCodeAt(0)) }, lost: string[] = [];
  const store = new ArtPictureStore({ gif, svg: { type: 'image/svg+xml', data: new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"/>') } }, (type) => lost.push(type));
  expect([store.add('gif'), store.add('svg'), store.add('gif'), store.size, lost]).toEqual([1, undefined, 1, 1, ['image/svg+xml']]);
  const kept = new ArtPictures(recordAt(concat([writeRecord(0xf000, concat([store.write().store!]), { version: 15 })]), 0));
  expect(kept.media[kept.id(1)!]).toMatchObject({ type: 'image/png' });
});
test('where a drawing of Word is, is said in the table for newer properties', () => {
  const [group] = records(writeDrawings([{ type: 'shape', id: '1', geometry: { preset: 'rect' }, frame: { x: 0, y: 0, width: 9, height: 9 } } as Shape], {
    pictures: new ArtPictureStore({}), numbers: new ArtNumbers(), colors: {}, props: () => ({ posh: 2, posrelh: 1, fAllowOverlap: true, fBehindDocument: true }), records: () => [],
  }).container);
  const shape = records(records(findRecord(records(group!), 0xf003) ?? group!)[1]!);
  const ids = (type: number): number[] => { const { data } = findRecord(shape, type)!, view = new DataView(data.buffer, data.byteOffset); return Array.from({ length: data.length / 6 }, (_, i) => view.getUint16(i * 6, true) & 0x3fff); };
  expect(ids(0xf122)).toEqual([911, 912, 959]);
  expect(ids(0xf00b)).toContain(959);
});

test('a drawing for a file without themes has their colors, but a diagram stays what it was drawn from', () => {
  const color = { theme: 'accent1' } as const, colors = { theme: { accent1: { rgb: '112233' } } } as never, theme = { fills: [], lines: [], effects: [] } as never;
  const diagram = { type: 'diagram', id: '2', parts: {}, content: { points: [{ id: 'a', level: 0, look: { fill: { type: 'solid', color } } }] } } as unknown as Drawing;
  const group = { type: 'group', id: '1', children: [{ type: 'shape', id: '3', fill: { type: 'solid', color } }, diagram] } as unknown as Drawing;
  expect(withoutTheme(group, theme, colors)).toMatchObject({ children: [{ fill: { color: { rgb: '112233' } } }, diagram] });
});

test('a picture is found by its number, also by one whose upper half is full of ones', () => {
  const host: ArtWriteHost = { pictures: new ArtPictureStore(media), numbers: new ArtNumbers(), colors: {}, records: () => [] };
  writeDrawings([{ type: 'picture', id: '1', frame: FRAME, image: { type: 'image', media: 'image1.png' } }], host);
  const pictures = new ArtPictures(recordAt(writeGroupContainer(host, {}).container, 0));
  expect([pictures.id(1), pictures.id(0xffff0001)]).toEqual([expect.any(String), pictures.id(1)]);
  expect([pictures.id(2), pictures.id(0xffff0002)]).toEqual([undefined, undefined]);
});

test('a texture says how large it is where its picture is shown larger or smaller', () => {
  const png = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='), (character) => character.charCodeAt(0));
  const host = () => ({ pictures: new ArtPictureStore({ 'image1.png': { type: 'image/png', data: png } }), colors: {} });
  expect(fillOf({ type: 'image', media: 'image1.png', tile: { scaleX: 0.5, scaleY: 2 } }, host())).toMatchObject({ fillDztype: 1, fillWidth: 4763, fillHeight: 19050 }); // of 0.75 points
  expect(fillOf({ type: 'image', media: 'image1.png', tile: {} }, host())).not.toHaveProperty('fillWidth');
});
