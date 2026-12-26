import { expect, test } from 'vitest';
import { readMeasure } from './measures.ts';

const between = (x1: number, y1: number, x2: number, y2: number, look = {}): ReturnType<typeof readMeasure> =>
  readMeasure({ 'svg:x1': `${x1}pt`, 'svg:y1': `${y1}pt`, 'svg:x2': `${x2}pt`, 'svg:y2': `${y2}pt` }, { 'draw:line-distance': '20pt', 'draw:guide-distance': '4pt', 'draw:guide-overhang': '5pt', ...look });

test('a measure stands above what it measures, or below', () => {
  expect(between(100, 200, 300, 200)).toMatchObject({ frame: { x: 100, y: 175, width: 200, height: 21 }, body: { anchor: 'bottom', insetBottom: 16 } });
  expect(between(100, 200, 300, 200, { 'draw:placing': 'below' })).toMatchObject({ frame: { x: 100, y: 204, width: 200, height: 21 }, body: { insetBottom: 5 } });
  expect(between(100, 200, 300, 200, { 'draw:start-guide': '30pt' })).toMatchObject({ frame: { y: 175, height: 51 } });
});

test('its words are never upside down, on the side where the line is', () => {
  // From the right to the left, above is below
  expect(between(300, 200, 100, 200)).toMatchObject({ frame: { x: 100, y: 204, width: 200, height: 21 }, body: { insetBottom: 5 } });
  expect(between(300, 200, 100, 200).frame.rotation).toBeUndefined();
  // Down and up: read from the bottom to the top
  for (const [from, to] of [[100, 300], [300, 100]] as const) expect(between(200, from, 200, to).frame).toMatchObject({ width: 200, height: 21, rotation: 270 });
  expect([between(200, 100, 200, 300), between(200, 300, 200, 100)].map(({ frame }) => frame.x + frame.width / 2)).toEqual([214.5, 185.5]);
});
