import { describe, expect, test } from 'vitest';
import { adjusted } from '../edit/adjust.ts';
import { customGeometry, parseOldFormula, parseOldPath } from './old-geometry.ts';
import { resolveHandles } from './shape.ts';
import { readOldShape, readOldWarp, writeOldShape, writeOldWarp } from './old-shapes.ts';

describe('old shape types', () => {
  test('are presets, whose adjustments count from elsewhere', () => {
    // Pairs that Word and Excel wrote for the same shape. The old numbers are coarser: 1 of them is up to 10 of the new.
    const pairs: readonly [type: number, old: number[], width: number, height: number, preset: string, theirs: Record<string, number>][] = [
      [13, [18614], 1160060, 320723, 'rightArrow', { adj1: 50000, adj2: 50000 }],
      [55, [2189], 2105025, 1543050, 'chevron', { adj: 122593 }],
      [105, [16903, 20426, 16200], 1189990, 517525, 'curvedDownArrow', { adj1: 25000, adj2: 50000, adj3: 25000 }],
      [104, [], 1762125, 685800, 'curvedUpArrow', { adj1: 51389, adj2: 102778, adj3: 33333 }],
      [63, [6300, 24300], 1406769, 998806, 'wedgeEllipseCallout', { adj1: -20833, adj2: 62500 }],
      [184, [5644], 1143000, 1143000, 'moon', { adj: 26129 }],
    ];
    for (const [type, old, width, height, preset, theirs] of pairs) {
      const { geometry } = readOldShape(type, old, { width, height })!;
      expect(geometry).toMatchObject({ preset });
      const { adjust } = geometry as { adjust?: Record<string, number> };
      if (!adjust) continue; // the same as the preset's own
      for (const [name, value] of Object.entries(theirs)) expect(Math.abs(adjust[name]! - value), `${preset} ${name}`).toBeLessThanOrEqual(10);
    }
  });
  test('without adjustments have the old defaults, not those of the preset', () => {
    expect(readOldShape(61)).toEqual({ geometry: { preset: 'wedgeRectCallout', adjust: { adj1: -43750, adj2: 70000 } } });
    expect(readOldShape(2)).toEqual({ geometry: { preset: 'roundRect' } });
  });
  test('of which the preset is upside down say so', () => {
    expect(readOldShape(8)).toEqual({ geometry: { preset: 'trapezoid' }, upsideDown: true });
  });
  test('without a preset are drawn out', () => {
    const arc = readOldShape(19, [-5898240, 5898240])!.geometry;
    expect('custom' in arc && arc.custom.paths[0]).toEqual({ width: 21600, height: 21600, fill: 'none', commands: [['moveTo', 0, 0], ['arcTo', 21600, 21600, -5400000, 10800000]] });
  });
  test('come back from presets', () => {
    const size = { width: 300, height: 120 };
    for (const [type, adjust] of [[13, [14000, 3000]], [105, [16903, 20426, 16200]], [43, [1, 2, 3, 4, 5, 6, 7, 8]], [95, [11796480, 5400]], [89, [9000, 18000, 6000]]] as const) {
      const { geometry } = readOldShape(type, adjust, size)!;
      const back = writeOldShape(geometry as { preset: string }, size)!;
      expect(back.type).toBe(type);
      back.adjust.forEach((value, i) => expect(Math.abs(value - adjust[i]!)).toBeLessThanOrEqual(1));
    }
    expect(writeOldShape({ preset: 'rect' })).toEqual({ type: 1, adjust: [] });
    expect(writeOldShape({ preset: 'gear6' })).toBeUndefined();
  });
  test('WordArt is a warp', () => {
    expect(readOldWarp(136)).toEqual({ preset: 'textPlain', adjust: { adj: 50000 } });
    expect(readOldWarp(144, [-11730944])).toEqual({ preset: 'textArchUp', adjust: { adj: 10860000 } });
    expect([29, 30, 31].map((type) => readOldWarp(type)?.preset)).toEqual(['textArchUpPour', 'textCanDown', 'textArchUp']); // tdf153000: not what their names say
    expect(writeOldWarp({ preset: 'textArchUp', adjust: { adj: 10860000 } })?.type).toBe(144); // and never written
    expect(writeOldWarp({ preset: 'textWave1', adjust: { adj1: 13005, adj2: 0 } })).toEqual({ type: 156, adjust: [2809, 10800] });
  });
});

describe('old outlines', () => {
  const outline = (path: string, more = {}) => customGeometry({ path: parseOldPath(path), ...more });

  test('VML paths: coordinates left out are 0', () => {
    expect(parseOldPath('m@0,l,,,21600@0,21600r,-5xe')).toEqual([['m', '@0', 0], ['l', 0, 0, 0, 21600, '@0', 21600], ['r', 0, -5], ['x'], ['e']]);
    expect(parseOldPath('m,l21600,nfe')).toEqual([['m', 0, 0], ['l', 21600, 0], ['nf'], ['e']]);
  });
  test('each part that ends is a path with its own fill and line', () => {
    expect(outline('m,l21600,21600nfem10,10r5,5xnse', { box: { x: 0, y: 0, width: 21600, height: 10800 } }).paths).toEqual([
      { width: 21600, height: 10800, fill: 'none', commands: [['moveTo', 0, 0], ['lineTo', 21600, 21600]] },
      { width: 21600, height: 10800, stroke: false, commands: [['moveTo', 10, 10], ['lineTo', 15, 15], ['close']] },
    ]);
  });
  test('formulas are worked out when nothing can be dragged', () => {
    const { paths, guides } = outline('m@0,l@1@2e', { adjust: [5400], formulas: ['val #0', 'sum width 0 @0', 'if @1 @3 1', 'prod height 1 3'].map(parseOldFormula) });
    expect(guides).toBeUndefined();
    expect(paths[0]!.commands).toEqual([['moveTo', 5400, 0], ['lineTo', 16200, 7200]]);
  });
  test('and are guides when an adjustment has a handle', () => {
    const geometry = outline('m@0,l@1,21600e', { adjust: [5400], formulas: ['val #0', 'sum width 0 @0'].map(parseOldFormula), handles: [{ x: '#0', y: 'topLeft', xRange: [0, 10800] }] });
    expect(geometry).toEqual({
      adjust: { adj1: 5400 },
      guides: [['g0', '+- 21600 0 adj1'], ['g1', '*/ adj1 w 21600']],
      handles: [{ x: 'g1', y: 0, type: 'xy', horizontal: { adjust: 'adj1', min: 0, max: 10800 } }],
      paths: [{ width: 21600, height: 21600, commands: [['moveTo', 'adj1', 0], ['lineTo', 'g0', 21600]] }],
    });
  });
  test('a handle that turns about a point is dragged by its angle and its distance', () => {
    const geometry = { custom: outline('m@0,el@1,e', { adjust: [90 * 65536, 5400], formulas: ['val #0', 'val #1'].map(parseOldFormula), handles: [{ x: '#1', y: '#0', center: [10800, 10800], xRange: [0, 10800] }] }) };
    const [handle] = resolveHandles(geometry, 200, 100);
    expect([handle!.x, handle!.y].map(Math.round)).toEqual([100, 75]);   // below the middle
    expect(handle!.handle).toEqual({ x: handle!.handle.x, y: handle!.handle.y, type: 'polar', radius: { adjust: 'adj2', min: 0, max: 10800 }, angle: { adjust: 'adj1', min: 0, max: 360 * 65536 } });
    expect(adjusted(geometry, 200, 200, 0, [0, 100])).toEqual({ adj1: 180 * 65536, adj2: 10800 });
  });
  test('a handle without limits can be dragged anywhere', () => {
    const { handles } = outline('m@0,e', { adjust: [5400], formulas: ['val #0'].map(parseOldFormula), handles: [{ x: '#0', y: 'topLeft' }] });
    expect(handles).toMatchObject([{ horizontal: { min: -21600, max: 43200 } }]);
  });
  test('arcs in a box go from one direction to another, clockwise or not', () => {
    const arc = (command: string) => outline(`${command},,200,100,200,50,100,100e`, { box: { x: 0, y: 0, width: 20000, height: 20000 } }).paths[0]!.commands;
    expect(arc('wr')).toEqual([['moveTo', 200, 50], ['arcTo', 100, 50, 0, 5400000]]);
    expect(arc('ar')).toEqual([['moveTo', 200, 50], ['arcTo', 100, 50, 0, -16200000]]);
  });
  test('a small box is enlarged, so that what is computed can be whole numbers', () => {
    const { paths } = outline('m0,1qx2,3e', { box: { x: 0, y: 1, width: 10, height: 10 } });
    expect(paths[0]).toMatchObject({ width: 10000, height: 10000, commands: [['moveTo', 0, 0], ['cubicTo', 1105, 0, 2000, 895, 2000, 2000]] });
  });
  test('the text rectangle is a part of the shape', () => {
    expect(outline('m,e', { textRect: [0, 5400, 21600, 16200] })).toMatchObject({ textRect: { left: 0, top: 'g0', right: 'r', bottom: 'g1' }, guides: [['g0', '*/ 5400 h 21600'], ['g1', '*/ 16200 h 21600']] });
  });
  test('formulas that refer to each other end', () => {
    expect(outline('m@0@1e', { formulas: ['sum @1 1 0', 'sum @0 1 0'].map(parseOldFormula) }).paths[0]!.commands).toEqual([['moveTo', 2, 1]]);
  });
});

test('a single adjustment has the name that the preset gives it', () => {
  expect(readOldShape(34, [5400])?.geometry).toEqual({ preset: 'bentConnector3', adjust: { adj1: 25000 } });
  expect(writeOldShape({ preset: 'bentConnector3', adjust: { adj1: 25000 } })).toMatchObject({ type: 34, adjust: [5400] });
});
