import { describe, expect, test } from 'vitest';
import { fixedFonts } from '../../../fonts/fixed-fonts.ts';
import { pathBounds, union } from '../../../paint/bounds.ts';
import { rectPath, type GroupItem, type Item, type PathItem, type Scene } from '../../../paint/scene.ts';
import { richText } from '../../../text/text.ts';
import { loadPresets } from '../../geometry/presets.ts';
import type { Frame, Shape } from '../../model.ts';
import { OFFICE_THEME } from '../../office-theme.ts';
import { paintDrawing } from '../drawing.ts';
import { paintingWith } from '../load.ts';
import { painters } from '../testing.ts';
import type { DrawingEnvironment } from '../environment.ts';
import { asListStyle, shapeParagraphs } from '../paragraphs.ts';
import { viewOf } from './camera.ts';
import { colorIn } from './light.ts';
import { depthOf } from './scene.ts';
import { sidesOf } from './solid.ts';
import { spaceOf } from './space.ts';

const environment: DrawingEnvironment = {
  ...paintingWith(painters, {}),
  fonts: fixedFonts(), theme: OFFICE_THEME, colors: { theme: OFFICE_THEME.colors }, presets: await loadPresets(),
  paragraphs: (text, { defaults, box }) => shapeParagraphs(text, { styles: [asListStyle({ size: 10 }), asListStyle(defaults)], box }, environment),
};
const box: Frame = { x: 0, y: 0, width: 100, height: 100 }, BLUE = [79, 129, 189] as const;
const placed = (camera: string, solid = '', light = 'rig="threePt" dir="t"'): string => `<a:scene3d><a:camera prst="${camera}"/><a:lightRig ${light}/></a:scene3d>${solid}`;
const body = (attributes: string, inside = ''): string => `<a:sp3d ${attributes}>${inside}</a:sp3d>`, BEVEL = body('', '<a:bevelT/>');
const flat = (scene: Scene): Item[] => scene.flatMap((item) => (item.type === 'group' ? [item, ...flat(item.items)] : [item]));
const paint = (scene3d: string, props: Partial<Shape> = {}): Item[] =>
  flat(paintDrawing({ type: 'shape', id: '1', frame: box, fill: { type: 'solid', color: { rgb: '4F81BD' } }, scene3d, ...props }, environment));
const paths = (items: readonly Item[]): PathItem[] => items.filter((item) => item.type === 'path');
const colors = (items: readonly Item[]): unknown[] => paths(items).map(({ fill }) => (fill?.type === 'solid' ? fill.color.slice(0, 3) : fill?.type));
const LIGHT_ON_FACES = { threePt: [106, 106, 106], balanced: [100, 100, 100], soft: [96, 96, 96], harsh: [80, 80, 80], flood: [82, 82, 82], contrasting: [96, 96, 96], morning: [83, 81, 73], sunrise: [81, 75, 64], sunset: [82, 66, 51], chilly: [95, 95, 100], freezing: [63, 71, 83], flat: [96, 96, 96], twoPt: [101, 101, 101], glow: [99, 99, 99], brightRoom: [100, 100, 100], legacyFlat1: [177, 177, 177], legacyNormal1: [157, 157, 157], legacyHarsh1: [154, 154, 154], legacyFlat2: [70, 70, 70], legacyFlat3: [72, 72, 72], legacyFlat4: [69, 69, 69], legacyNormal2: [44, 44, 44], legacyNormal3: [48, 48, 48], legacyNormal4: [43, 43, 43], legacyHarsh2: [20, 20, 20], legacyHarsh3: [24, 24, 24], legacyHarsh4: [20, 20, 20] };
const RED = { line: { fill: { type: 'solid', color: { rgb: 'FF0000' } }, width: 2 } } as const;

describe('light', () => {
  const lit = (scene3d: string, normal: readonly [number, number, number]): number[] => colorIn(spaceOf(scene3d, box)!.light(normal), [...BLUE, 1]).slice(0, 3).map(Math.round);

  test('makes of a face what it is in pictures of PowerPoint', () => {
    const found = lit(placed('orthographicFront', BEVEL), [0, 0, 1]);
    expect(found.every((value, i) => Math.abs(value - [86, 140, 202][i]!) <= 5), String(found)).toBe(true);
  });

  // The middle, seven degrees around it, of half spheres in pictures of PowerPoint 2021, whose color is 606060.
  test('has the color of the time of day', () => {
    const face = (rig: string): number[] => colorIn(spaceOf(placed('orthographicFront', BEVEL, `rig="${rig}" dir="t"`), box)!.light([0, 0, 1]), [96, 96, 96, 1]).slice(0, 3);
    for (const [rig, there] of Object.entries(LIGHT_ON_FACES)) expect(face(rig).every((value, i) => Math.abs(value - there[i]!) <= 8), `${rig} ${face(rig).map(Math.round)}`).toBe(true);
  });

  test('is taken by powder with white in it, and goes through what is clear', () => {
    const seen = (material: string) => colorIn(spaceOf(placed('orthographicFront', body(`prstMaterial="${material}"`, '<a:bevelT/>')), box)!.light([0, 0, 1]), [0, 0, 0, 1]);
    expect(Math.abs(seen('powder')[0] - 179)).toBeLessThan(6);
    expect([seen('clear'), seen('translucentPowder'), seen('metal')].map(([, , , alpha]) => Math.round(alpha * 100))).toEqual([10, 70, 100]);
  });

  test('leaves flat material and what is in flat light as they are', () => {
    expect(lit(placed('orthographicFront', body('prstMaterial="flat"', '<a:bevelT/>')), [0, 0, 1])).toEqual(BLUE);
    expect(lit(placed('orthographicFront', BEVEL, 'rig="flat" dir="t"'), [0, 0, 1])).toEqual(BLUE);
  });

  test('on a material with dark edges is weaker the more a side turns away, and not on what looks at the viewer', () => {
    const share = (material: string, normal: readonly [number, number, number]) => spaceOf(placed('orthographicFront', body(`prstMaterial="${material}"`, '<a:bevelT/>')), box)!.light(normal).share[0];
    expect(share('dkEdge', [0, 0, 1])).toBeCloseTo(share('warmMatte', [0, 0, 1]));
    expect(share('dkEdge', [0, -0.8, 0.6]) / share('warmMatte', [0, -0.8, 0.6])).toBeCloseTo(0.84, 1);
    expect(share('dkEdge', [0, -0.98, 0.2]) / share('warmMatte', [0, -0.98, 0.2])).toBeCloseTo(0.36, 1);
  });

  test('from both sides leaves a face as it is and makes the edges at the sides bright', () => {
    const space = spaceOf(placed('orthographicFront', body('prstMaterial="metal"', '<a:bevelT/>'), 'rig="contrasting" dir="t"'), box)!, [face, left, right, above] = ([[0, 0, 1], [-0.7, 0, 0.7], [0.7, 0, 0.7], [0, -0.7, 0.7]] as const).map((normal) => colorIn(space.light(normal), [...BLUE, 1])[0]);
    expect(face).toBeCloseTo(BLUE[0], 0);
    expect(left).toBeCloseTo(right!);
    expect(left).toBeGreaterThan(above! + 50);
  });

  test('comes from where it is said to', () => {
    const above = (from: string): number => lit(placed('orthographicFront', BEVEL, `rig="threePt" dir="${from}"`), [0, -0.7, 0.7])[0]!;
    expect(above('t')).toBeGreaterThan(above('b'));
  });

  test('turns with the shape', () => {
    const at = (rotation: number, normal: readonly [number, number, number]) => spaceOf(placed('orthographicFront', BEVEL), { ...box, rotation })!.light(normal).share[0];
    expect(at(90, [1, 0, 0])).toBeCloseTo(at(0, [0, -1, 0]));
  });
});

describe('a body', () => {
  const oblique = viewOf(depthOf(placed('obliqueTopRight', body('extrusionH="127000"')))!, box), directions = (sides: ReturnType<typeof sidesOf>) => sides.map(({ normals: [[x, y]] }) => [Math.round(x) + 0, Math.round(y) + 0]).sort();

  test('shows the sides that are turned to the viewer', () => {
    expect(directions(sidesOf([rectPath(box)], 10, oblique))).toEqual([[0, -1], [1, 0]]);
  });

  test('shows through a hole the sides across it', () => {
    const found = sidesOf([[...rectPath(box), ...rectPath({ x: 40, y: 40, width: 20, height: 20 })]], 10, oblique).filter(({ corners: [[x, y]] }) => x > 1 && x < 99 && y > 1 && y < 99);
    expect(directions(found)).toEqual([[0, -1], [1, 0]]);
    expect(found.some(({ corners }) => corners.some(([, y]) => Math.round(y) === 60))).toBe(true); // the lower one, that looks up
  });

  test('has its sides behind the face, in the color of the line', () => {
    const sides = (more = ''): unknown[] => colors(paint(placed('obliqueTopRight', body('extrusionH="508000" prstMaterial="matte"', more), 'rig="flat" dir="t"'), RED)).slice(0, 3);
    expect([sides(), sides('<a:extrusionClr><a:srgbClr val="00FF00"/></a:extrusionClr>')[0]]).toEqual([[[255, 0, 0], [255, 0, 0], BLUE], [0, 255, 0]]);
  });

  test('is behind its face where it cannot be seen', () => {
    expect(paths(paint(placed('orthographicFront', body('extrusionH="508000" prstMaterial="flat"'))))).toHaveLength(1);
  });

  test('has a contour around it', () => {
    const [around] = paths(paint(placed('orthographicFront', body('contourW="25400"', '<a:contourClr><a:srgbClr val="00FF00"/></a:contourClr>'))));
    expect(around).toMatchObject({ fill: { color: [0, 255, 0, 1] }, stroke: { width: 4 } });
  });

  test('of wires has nothing but its edges', () => {
    const found = paths(paint(placed('obliqueTopRight', body('extrusionH="508000" prstMaterial="legacyWireframe"'))));
    expect(found).toHaveLength(1);
    expect(found[0]!.path.filter(([kind]) => kind === 'M')).toHaveLength(6); // front, back and four edges between them
  });

  test('has something like its sides below them if they are round, for the edges of pixels', () => {
    const [below, ...sides] = paths(paint(placed('obliqueTopRight', body('extrusionH="508000"')), { geometry: { preset: 'ellipse' } }));
    expect(sides.length).toBeGreaterThan(10);
    expect(pathBounds(below!.path)).toEqual(sides.slice(0, -1).map(({ path }) => pathBounds(path)).reduce(union));
  });

  test('has no text for who sees its back', () => {
    const behind = (solid: string) => paint(`<a:scene3d><a:camera prst="orthographicFront"><a:rot lat="0" lon="10800000" rev="0"/></a:camera></a:scene3d>${solid}`, { text: richText('a') }).filter(({ type }) => type === 'text');
    expect([behind(body('extrusionH="12700"')).length, behind('').length]).toEqual([0, 1]);
  });
});

describe('a body from an old file', () => {
  const old = placed('legacyObliqueTopRight', body('extrusionH="508000" prstMaterial="legacyMatte"'), 'rig="legacyHarsh3" dir="b"');

  test('has a dark face, one side in the light, in the color of the line, and no line', () => {
    const [one, other, face, ...more] = colors(paint(old, RED)) as number[][], sides = [one![0]!, other![0]!].sort((a, b) => a - b);
    expect([face!.map((value, i) => Math.round((value / BLUE[i]!) * 10) / 10), more]).toEqual([[0.3, 0.3, 0.3], []]);
    expect(sides[0]).toBeLessThan(20);
    expect(sides[1]).toBeGreaterThan(200);
  });

  test('is seen from ten inches away in perspective', () => {
    const { at } = viewOf(depthOf('<a:scene3d><a:camera prst="legacyPerspectiveFront"><a:rot lat="0" lon="18000000" rev="0"/></a:camera><a:lightRig rig="legacyFlat3" dir="b"/></a:scene3d>')!, box);
    const [nearer, farther] = [0, 100].map((x) => at(x, 100, 0)[1] - at(x, 0, 0)[1]).sort((a, b) => b - a) as [number, number], away = 9e6 / 12700, side = 50 * Math.sin(Math.PI / 3);
    expect([nearer, farther].map(Math.round)).toEqual([(100 * away) / (away - side), (100 * away) / (away + side)].map(Math.round));
  });
});

describe('a beveled edge', () => {
  test('the reverse of a turned body has its own bevel', () => {
    const turned = '<a:scene3d><a:camera prst="orthographicFront"><a:rot lat="0" lon="10800000" rev="0"/></a:camera></a:scene3d>';
    const bevels = body('', '<a:bevelT w="127000" h="127000"/><a:bevelB w="25400" h="38100" prst="angle"/>');
    expect(spaceOf(placed('orthographicFront', bevels), box)!.bevel).toEqual({ preset: 'circle', width: 10, height: 10 });
    expect(spaceOf(turned + bevels, box)!.bevel).toEqual({ preset: 'angle', width: 2, height: 3 });
    expect(paths(paint(turned + BEVEL)).some(({ fill }) => fill?.type === 'linear')).toBe(false);
    expect(paths(paint(turned + bevels)).some(({ fill }) => fill?.type === 'linear')).toBe(true);
  });

  const edges = (props: Partial<Shape>, bevel = '<a:bevelT w="127000" h="127000"/>') => paths(paint(placed('orthographicFront', body('', bevel)), props)).filter(({ fill }) => fill?.type === 'linear');

  test('is lighter where the light comes from', () => {
    const [above, , below] = edges({}).map(({ fill }) => (fill?.type === 'linear' ? fill.stops[1]!.color[2] : 0));
    expect(above!).toBeGreaterThan(below! + 20);
  });

  test('is no wider than half of the shape', () => {
    const inner = edges({}, '<a:bevelT w="12700000" h="127000"/>').map(({ path }) => pathBounds(path));
    expect(inner.every(({ width, height }) => Math.min(width, height) <= 51)).toBe(true);
  });

  test('has the slopes of its kind, sharp where they are', () => {
    const slopes = (preset: string): number => { const [edge] = edges({}, `<a:bevelT w="254000" h="254000" prst="${preset}"/>`); return edge?.fill?.type === 'linear' ? new Set(edge.fill.stops.map(({ color }) => Math.round(color[2]))).size : 0; };
    expect(slopes('angle')).toBe(1);
    expect(slopes('hardEdge')).toBeGreaterThan(5);
  });

  test('is not there on a shape that is only a line', () => {
    expect(edges({ frame: { ...box, height: 0 } })).toEqual([]);
    expect(edges({}, '<a:bevelT w="0" h="127000"/>')).toEqual([]);
  });

  test('begins at the outside of the line', () => {
    const own = edges(RED), outside = own.filter(({ path }) => pathBounds(path).y < -0.9);
    expect(own).toHaveLength(8);                             // four of the face and four of the line on them
    expect(outside).toHaveLength(6);                         // above, and the ends of those at the sides
  });

  test('leaves an open line as it is, but for the light', () => {
    expect(paths(paint(placed('orthographicFront', BEVEL), { fill: { type: 'none' }, geometry: { preset: 'line' }, ...RED }))).toMatchObject([{ stroke: { width: 2 } }]);
  });
});

describe('a camera that is near', () => {
  const near = placed('perspectiveLeft');

  test('sees the nearer side of a shape larger', () => {
    const [{ path }] = paths(paint(near)) as [PathItem], heights = [0, 1].map((right) => path.filter(([kind, x]) => kind !== 'Z' && (x! > 50) === (right === 1)).map((command) => command[2]!)).map((ys) => Math.max(...ys) - Math.min(...ys));
    expect(Math.abs(heights[0]! - heights[1]!)).toBeGreaterThan(5);
  });

  test('keeps text, by the matrix that comes closest if the fonts have no outlines', () => {
    const items = paint(near, { text: richText('a') });
    expect(items.filter((item) => item.type === 'text')).toHaveLength(1);
    expect(items.some((item): item is GroupItem => item.type === 'group' && item.items[0]?.type === 'text' && item.transform !== undefined)).toBe(true);
  });
});
