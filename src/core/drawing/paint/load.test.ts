import { expect, test } from 'vitest';
import type { OfficeDocument } from '../../document/document.ts';
import type { DiagramFrame } from '../model.ts';
import type { DrawingEnvironment } from './environment.ts';
import { loadPainters, paintingWith } from './load.ts';

const loaded = async (content: unknown): Promise<string[]> => Object.keys(await loadPainters({ content } as unknown as OfficeDocument)).sort();
const shape = (preset: string) => ({ type: 'shape', geometry: { preset } });

test('a document without drawings needs nothing', async () => {
  expect(await loaded([{ type: 'paragraph', text: 'chart' }, null, 1, new Uint8Array(9)])).toEqual([]);
});

test('rectangles and lines need no definitions, other shapes do', async () => {
  expect(await loaded([shape('rect'), shape('line')])).toEqual([]);
  expect(await loaded([shape('rect'), shape('roundRect')])).toEqual(['presets']);
  expect(await loaded([{ type: 'shape', text: { warp: { preset: 'textArchUp' } } }])).toEqual(['presets']);
});

test('charts are found in groups, and diagrams need shapes of all kinds unless they have been drawn', async () => {
  expect(await loaded([{ type: 'group', children: [{ type: 'chart', chart: {} }] }])).toEqual(['charts']);
  expect(await loaded([{ type: 'diagram' }, { type: 'chart', chart: {} }])).toEqual(['charts', 'diagrams', 'presets']);
  expect(await loaded([{ type: 'diagram', shapes: [shape('rect')] }])).toEqual([]);
});

test('equations are found in the text of shapes', async () => {
  expect(await loaded([{ type: 'shape', text: { blocks: [{ content: [{ embed: { type: 'math', omml: '<m:oMath/>' }, props: {} }] }] } }])).toEqual(['equations']);
});

test('what is kept of a file as it was is not shown, and not looked at', async () => {
  expect(await loaded({ kept: [{ type: 'chart' }], media: { a: shape('star5') } })).toEqual([]);
});

test('an edit that brings in a chart is seen, and the rest is not looked at again', async () => {
  let looks = 0;
  const old = new Proxy([shape('rect')], { ownKeys: (target) => { looks++; return Reflect.ownKeys(target); } });
  expect(await loaded([old])).toEqual([]);
  expect(await loaded([old, { type: 'chart', chart: {} }])).toEqual(['charts']);
  expect(looks).toBe(1);
});

test('a diagram is laid out again when its size or its words change, and not when it is moved', () => {
  let times = 0;
  const { diagram } = paintingWith({ diagrams: () => { times++; return []; } }, {}), layOut = (one: DiagramFrame): number => { diagram!(one, {} as DrawingEnvironment); return times; };
  const first: DiagramFrame = { type: 'diagram', id: '1', frame: { x: 0, y: 0, width: 100, height: 50 }, parts: {}, content: { points: [] } };
  expect(layOut(first)).toBe(1);
  expect(layOut({ ...first, frame: { x: 30, y: 9, width: 100, height: 50 } })).toBe(1);
  expect(layOut({ ...first, frame: { x: 30, y: 9, width: 90, height: 50 } })).toBe(2);
  expect(layOut({ ...first, content: { points: [] } })).toBe(3);
});
