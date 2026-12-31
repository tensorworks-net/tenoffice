import { expect, test } from 'vitest';
import { elements, xml, type XmlElement } from '../package/xml.ts';
import { parseTransform, readFrame, transformed, writeFrame } from './frames.ts';
import { readBody, writeBody } from './look.ts';

test('frame columns leave the gap between them, with no extra inset at the edges', () => {
  const children: XmlElement[] = [];
  writeBody({ columns: 3, columnGap: 12 }, {}, children);
  const indents = [...elements(children[0], 'style:column')].map(({ attributes }) => [attributes['fo:start-indent'], attributes['fo:end-indent']]);
  expect(indents).toEqual([['0pt', '6pt'], ['6pt', '6pt'], ['6pt', '0pt']]);
  const columns = xml('style:columns', { 'fo:column-count': 3 }, children[0]!.children);
  expect(readBody({ attributes: {}, themed: () => undefined }, {}, columns)).toMatchObject({ columns: 3, columnGap: 12 });
});

test('an impossible column count is bounded on both input and output', () => {
  const columns = xml('style:columns', { 'fo:column-count': '2147483647' }), children: XmlElement[] = [];
  expect(readBody({ attributes: {}, themed: () => undefined }, {}, columns).columns).toBe(45);
  writeBody({ columns: 2_147_483_647 }, {}, children);
  expect(children[0]!.children).toHaveLength(45);
});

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
