import { expect, test } from 'vitest';
import { PRESET_SHAPES } from '../drawing/geometry/preset-shapes.ts';
import { parseDefinition } from '../drawing/geometry/presets.ts';
import { resolveGeometry, resolveHandles } from '../drawing/geometry/shape.ts';
import type { Geometry } from '../drawing/model.ts';
import { flatten } from '../drawing/geometry/path.ts';
import { elements, parseXml, xml } from '../package/xml.ts';
import { readEnhanced, writeEnhanced } from './enhanced.ts';

const presets = { shape: (name: string) => parseDefinition(PRESET_SHAPES[name]!), warp: () => undefined };
const size = { width: 300, height: 120 };
const outline = (geometry: Geometry) => resolveGeometry(geometry, size.width, size.height, presets).paths.map(({ path, fill, stroke }) => ({ fill, stroke, lines: flatten(path).map(({ points }) => points) }));

// Along each line, how far the points at the same share of its points are apart
const distance = (a: ReturnType<typeof outline>, b: ReturnType<typeof outline>): number => {
  if (a.length !== b.length) return Infinity;
  let most = 0;
  a.forEach((path, i) => path.lines.forEach((line, j) => {
    const other = b[i]!.lines[j] ?? [];
    if (!other.length) most = Infinity;
    for (const point of line) most = Math.max(most, Math.min(...other.map((at) => Math.hypot(at[0] - point[0], at[1] - point[1]))));
  }));
  return most;
};

test.each([undefined, 20])('every preset, written with its formulas, is the same shape when read without its name (%s units to a point)', (perPoint) => {
  const wrong = Object.keys(PRESET_SHAPES).flatMap((preset) => {
    const written = writeEnhanced({ preset }, size, {}, perPoint);
    const { geometry } = readEnhanced({ ...written, attributes: { ...written.attributes, 'draw:type': 'non-primitive' } }, size);
    const apart = distance(outline({ preset }), outline(geometry));
    return apart < 3 ? [] : [`${preset} ${apart}`];
  });
  expect(wrong).toEqual([]);
});

test('lengths in the formulas of other shapes are in the units of the box: hundredths of a millimeter, or twips in text documents', () => {
  const of = (perPoint?: number) => writeEnhanced({ custom: { paths: [{ commands: [['moveTo', 0, 0], ['lineTo', 1_270_000, 'b'], ['close']] }] } }, size, {}, perPoint).attributes;
  expect([of()['svg:viewBox'], of()['draw:enhanced-path']]).toEqual(['0 0 10583 4233', 'M 0 0 L 3527.778 ?f0 Z N']);
  expect([of(20)['svg:viewBox'], of(20)['draw:enhanced-path']]).toEqual(['0 0 6000 2400', 'M 0 0 L 2000 ?f0 Z N']);
});

test('and with its name is the preset again', () => {
  const geometry = { preset: 'rightArrow', adjust: { adj1: 40000, adj2: 60000 } };
  expect(readEnhanced(writeEnhanced(geometry, size, { flipH: true }), size)).toEqual({ geometry, flipH: true });
});

test('what PowerPoint cannot read is said beside it, for LibreOffice', () => {
  const of = (preset: string) => writeEnhanced({ preset }, size, {}), { attributes } = of('cube'), smile = of('smileyFace');
  expect([/[GHIJK]/.test(attributes['draw:enhanced-path']!), /[HIJK]/.test(attributes['drawooo:enhanced-path']!)]).toEqual([false, true]);
  expect(of('rect').attributes).toMatchObject({ 'draw:enhanced-path': 'M 0 0 L ?f0 0 L ?f0 ?f1 L 0 ?f1 Z N', 'draw:glue-point-leaving-directions': '-360, -270, -180, -90' });
  expect(of('rect').attributes['drawooo:enhanced-path']).toBeUndefined();
  const formulas = [...elements(smile, 'draw:equation')].map((equation) => equation.attributes['draw:formula']!);
  expect(formulas.filter((formula) => /^\(-?[\d.]+\)$|width|height/.test(formula))).toEqual([]); // but in brackets where another one has it
  expect(formulas).toContain('if((-4653)-$0,(-4653),if($0-4653,4653,$0))');
});

test('connectors leave where they did, whoever says it', () => {
  const written = writeEnhanced({ preset: 'cube' }, size, {}), angles = (leaving?: string): number[] => {
    const { geometry } = readEnhanced({ ...written, attributes: { ...written.attributes, 'draw:type': 'non-primitive', ...(leaving && { 'draw:glue-point-leaving-directions': leaving }) } }, size);
    return resolveGeometry(geometry, size.width, size.height, presets).sites.map(({ angle }) => angle);
  };
  expect(angles()).toEqual(resolveGeometry({ preset: 'cube' }, size.width, size.height, presets).sites.map(({ angle }) => angle));
  expect(angles('270, 270, 180, 90, 0, 0')).toEqual(angles()); // as LibreOffice has it from old files
});

test("LibreOffice's own shapes are presets", () => {
  const read = (type: string, modifiers: string) => readEnhanced(parseXml(`<draw:enhanced-geometry xmlns:draw="urn:oasis:names:tc:opendocument:xmlns:drawing:1.0" draw:type="${type}" draw:modifiers="${modifiers}"/>`), { width: 100, height: 100 }).geometry;
  expect(read('round-rectangle', '5400')).toEqual({ preset: 'roundRect', adjust: { adj: 25000 } });
  expect(read('ellipse', '')).toEqual({ preset: 'ellipse' });
  expect(read('isosceles-triangle', '5400')).toEqual({ preset: 'triangle', adjust: { adj: 25000 } });
});

test('Fontwork is that whatever its type: of lines nobody knows, its letters fill the shape', () => { // tdf140321_phong.odp
  const read = (type: string) => readEnhanced(xml('draw:enhanced-geometry', { 'svg:viewBox': '0 0 21600 21600', 'draw:type': type, 'draw:text-path': 'true', 'draw:enhanced-path': 'M 0 0 L 21600 0 N M 0 21600 L 21600 21600 N' }), { width: 100, height: 50 }).warp;
  expect([read('non-primitive'), read('fontwork-plain-text'), read('fontwork-wave')].map((warp) => warp?.preset)).toEqual(['textPlain', 'textPlain', 'textWave1']);
});
test('formulas are worked out as they are written', () => {
  const at = (formula: string): number => {
    const { geometry } = readEnhanced(parseXml(`<draw:enhanced-geometry xmlns:draw="urn:oasis:names:tc:opendocument:xmlns:drawing:1.0" xmlns:svg="urn:oasis:names:tc:opendocument:xmlns:svg-compatible:1.0"
      svg:viewBox="0 0 1000 1000" draw:modifiers="200 30" draw:enhanced-path="M ?f0 0 L 0 0 N"><draw:equation draw:name="f0" draw:formula="${formula}"/><draw:equation draw:name="f1" draw:formula="$0 *2"/></draw:enhanced-geometry>`), { width: 1000, height: 1000 });
    return Math.round(resolveGeometry(geometry, 1000, 1000, presets).paths[0]!.path[0]![1]! * 10) / 10;
  };
  expect(at('?f1 -$1 +left')).toBe(370);
  expect(at('(width-$0 )/4*2')).toBe(400);
  expect(at('500+500*sin($1 *(pi/180))')).toBe(750);
  expect(at('if($0 -300,1,min(7,-?f1 ,abs(-3)))')).toBe(-400);
  expect(at('sqrt(3*3+4*4)*100/pi')).toBe(159.2);
  expect(at('atan2(1,1)*1000')).toBe(785.4);
});

test('where only the middle of a shape is stretched, its far sides are at its sides', () => { // SteelDesign.otp
  const element = parseXml(`<draw:enhanced-geometry xmlns:draw="urn:oasis:names:tc:opendocument:xmlns:drawing:1.0" xmlns:svg="urn:oasis:names:tc:opendocument:xmlns:svg-compatible:1.0" svg:viewBox="0 0 1000 1000"
    draw:path-stretchpoint-x="500" draw:path-stretchpoint-y="500" draw:modifiers="100" draw:enhanced-path="M ?f0 0 L ?f1 0 N"><draw:equation draw:name="f0" draw:formula="right-$0"/><draw:equation draw:name="f1" draw:formula="right"/></draw:enhanced-geometry>`);
  const { path } = resolveGeometry(readEnhanced(element, { width: 200, height: 100 }).geometry, 200, 100, presets).paths[0]!;
  expect(path.map(([, x]) => x)).toEqual([190, 200]);
});

test('handles that turn about a point: their angles are degrees', () => {
  const { geometry } = readEnhanced(parseXml(`<draw:enhanced-geometry xmlns:draw="urn:oasis:names:tc:opendocument:xmlns:drawing:1.0" xmlns:svg="urn:oasis:names:tc:opendocument:xmlns:svg-compatible:1.0"
    svg:viewBox="0 0 21600 21600" draw:modifiers="90 5400" draw:enhanced-path="M $1 $0 L 0 0 N"><draw:handle draw:handle-position="$1 $0" draw:handle-polar="10800 10800" draw:handle-radius-range-minimum="0" draw:handle-radius-range-maximum="10800"/></draw:enhanced-geometry>`), size);
  const [handle] = resolveHandles(geometry, 200, 100);
  expect([handle!.x, handle!.y].map(Math.round)).toEqual([100, 75]); // below the middle
  expect(handle!.handle).toMatchObject({ type: 'polar', radius: { adjust: 'adj2', max: 10800 }, angle: { adjust: 'adj1', min: 0, max: 360 } });
});

test('a command of a path that nobody knows is left out', () => {
  const geometry = (commands: unknown[]) => ({ type: 'custom', paths: [{ width: 9, height: 9, commands }] }) as unknown as Geometry;
  const known = [['moveTo', 0, 0], ['lineTo', 9, 9]];
  expect(writeEnhanced(geometry([...known, ['jumpTo', 1, 1], ['__proto__']]), size, {})).toEqual(writeEnhanced(geometry(known), size, {}));
});

test('angles as Word 2021 writes them, in 65536ths of a degree', () => { // its smiley: a full circle, which would be 65536 turns
  const { paths } = resolveGeometry(readEnhanced(xml('draw:enhanced-geometry', { 'svg:viewBox': '0 0 21600 21600', 'draw:enhanced-path': 'U 10800 10800 10800 10800 0 23592960 Z N' }), size).geometry, size.width, size.height, presets);
  const points = flatten(paths[0]!.path).flatMap((line) => line.points);
  expect([Math.min(...points.map(([x]) => x)), Math.max(...points.map(([x]) => x))].map(Math.round)).toEqual([0, 300]);
  const { geometry } = readEnhanced(xml('draw:enhanced-geometry', { 'svg:viewBox': '0 0 21600 21600', 'draw:enhanced-path': 'U 10800 10800 10800 10800 0 23592960 Z N' }), size);
  expect(JSON.stringify(geometry)).toContain('["arcTo",10800,10800,0,21600000]');
});
