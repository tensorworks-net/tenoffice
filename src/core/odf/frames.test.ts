import { expect, test } from 'vitest';
import { parseTransform, readFrame, transformed, writeFrame } from './frames.ts';

test('a frame that is turned is turned about its middle', () => {
  const frame = { x: 10, y: 20, width: 100, height: 50, rotation: 30 };
  const back = readFrame(writeFrame(frame) as Record<string, string>);
  for (const key of ['x', 'y', 'width', 'height', 'rotation'] as const) expect(back[key]).toBeCloseTo(frame[key], 1);
});

test('a size below zero is a box on the other side, mirrored', () => {
  expect(readFrame({ 'svg:x': '50pt', 'svg:y': '60pt', 'svg:width': '-10pt', 'svg:height': '20pt' })).toEqual({ x: 40, y: 60, width: 10, height: 20, flipH: true });
});

test('a transformation that mirrors turns the box over', () => {
  expect(transformed({ x: 0, y: 0, width: 10, height: 10 }, parseTransform('scale(1 -1) translate(0pt 30pt)'))).toMatchObject({ width: 10, height: 10, flipV: true });
});
