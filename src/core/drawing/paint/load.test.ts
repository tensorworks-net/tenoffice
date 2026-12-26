import { expect, test } from 'vitest';
import { createChart } from '../../chart/create.ts';
import type { OfficeDocument } from '../../document/document.ts';
import type { DiagramFrame } from '../model.ts';
import { shownBy } from '../object-charts.ts';
import { OFFICE_THEME } from '../office-theme.ts';
import type { DrawingEnvironment } from './environment.ts';
import { imageItem } from './fill.ts';
import { loadPainters, needsPainters, paintingWith } from './load.ts';

const made = (content: unknown): OfficeDocument => ({ content }) as unknown as OfficeDocument;
const loaded = async (content: unknown): Promise<string[]> => Object.keys(await loadPainters(made(content))).sort();
const shape = (preset: string) => ({ type: 'shape', geometry: { preset } });

test('a document without drawings needs nothing', async () => {
  expect(await loaded([{ type: 'paragraph', text: 'chart' }, null, 1, new Uint8Array(9)])).toEqual([]);
});

test('rectangles and lines need no definitions, other shapes do', async () => {
  expect(await loaded([shape('rect'), shape('line')])).toEqual([]);
  expect(await loaded([shape('rect'), shape('roundRect')])).toEqual(['presets']);
  expect(await loaded([{ type: 'shape', body: { warp: { preset: 'textArchUp' } } }])).toEqual(['presets', 'warp']);
});

test('what paints drawings at all is for the documents of Word and the sheets that have some, and tables are those of slides', async () => {
  expect(await loaded([{ type: 'drawing', drawing: shape('rect') }])).toEqual(['drawings']);
  expect(await loaded({ backgroundFill: { type: 'gradient', stops: [] } })).toEqual(['drawings']);
  expect(await loaded([{ ...shape('rect'), backgroundFill: true }])).toEqual([]);
  const page = (type: string) => ({ background: { fill: { type } } });
  expect(await loaded({ section: page('solid') })).toEqual([]);
  for (const section of [page('image'), { laterPages: page('gradient') }, { headerRoom: { fill: { type: 'pattern' } } }]) expect(await loaded([{ props: { section } }])).toEqual(['drawings']);
  expect(await loaded([{ type: 'table', table: { rows: [] } }])).toEqual(['tables']);
  expect(await loaded([{ type: 'table', rows: [] }])).toEqual([]);
});

test('what stands in space needs a camera, also if the theme puts it there, but not if nothing has that style', async () => {
  const scene3d = '<a:scene3d/>', theme = { effects: [{}, {}, { scene3d }] }, styled = (index: number) => ({ ...shape('rect'), style: { effect: { index } } });
  expect(await loaded([{ ...shape('rect'), scene3d }])).toEqual(['space', 'stageOf']);
  expect(await loaded([{ ...shape('rect'), body: { scene3d } }])).toEqual(['space', 'stageOf']);
  expect(await loaded({ theme, shapes: [styled(3)] })).toEqual(['space', 'stageOf']);
  expect(await loaded({ theme, shapes: [styled(0), styled(2)] })).toEqual([]);
});

test('a drawing of a diagram needs a camera if the style has one for all of it', async () => {
  const styled = (camera: string) => ({
    content: [{ type: 'diagram', parts: { style: 's' }, shapes: [shape('rect')] }],
    media: { s: { type: 'application/vnd.openxmlformats-officedocument.drawingml.diagramStyle+xml', data: new TextEncoder().encode(`<dgm:styleDef><dgm:scene3d>${camera}</dgm:scene3d></dgm:styleDef>`) } },
  }) as unknown as OfficeDocument;
  expect(Object.keys(await loadPainters(styled('<a:camera prst="orthographicFront"/>')))).toEqual([]);
  expect(Object.keys(await loadPainters(styled('<a:camera prst="perspectiveRelaxed" zoom="92000"/>')))).toEqual(['space', 'stageOf']);
});

test('it is known at once whether an edit has brought in something new', async () => {
  const before = made([shape('rect')]), after = made([shape('rect'), shape('star5')]), painters = await loadPainters(before);
  expect(needsPainters(before, painters)).toBe(false);
  expect(needsPainters(after, painters)).toBe(true);
  expect(needsPainters(after, await loadPainters(after))).toBe(false);
  expect(await loadPainters(made([shape('star5')]))).toBe(await loadPainters(after));
});

test('charts are found in groups, and diagrams need shapes of all kinds unless they have been drawn', async () => {
  expect(await loaded([{ type: 'group', children: [{ type: 'chart', chart: {} }] }])).toEqual(['chartText', 'charts']);
  expect(await loaded([{ type: 'diagram' }, { type: 'chart', chart: {} }])).toEqual(['chartText', 'charts', 'diagrams', 'presets']);
  expect(await loaded([{ type: 'diagram', shapes: [shape('rect')] }])).toEqual([]);
});

test('a placeholder for a chart is not one', async () => {
  expect(await loaded([{ ...shape('rect'), placeholder: { type: 'chart' } }])).toEqual([]);
});

test('maps come with charts that are some, and what they need is unpacked by then', async () => {
  const series = [{ regions: { extra: '<cx:geography/>' } }], map = { type: 'chart', chart: { plots: [{ type: 'map' }], series } };
  expect(await loaded([map])).toEqual(['chartText', 'charts', 'maps']);
  expect(await loaded([{ type: 'chart', chart: { plots: [{ type: 'bar' }] } }])).toEqual(['chartText', 'charts']);
});

test('a diagram that is to be laid out needs a camera if the boxes of its style have edges', async () => {
  const style = (inside: string) => ({ type: 'application/vnd.openxmlformats-officedocument.drawingml.diagramStyle+xml', data: new TextEncoder().encode(`<dgm:styleDef>${inside}</dgm:styleDef>`) });
  const of = async (inside: string, more = {}): Promise<string[]> => Object.keys(await loadPainters({ ...made([{ type: 'diagram', ...more }]), media: { 1: style(inside) } })).sort();
  const flat = '<dgm:scene3d><a:camera prst="orthographicFront"/><a:lightRig rig="threePt" dir="t"/></dgm:scene3d><dgm:sp3d/>', solid = '<dgm:sp3d prstMaterial="plastic"><a:bevelT w="50800"/></dgm:sp3d>';
  expect(await of(flat)).toEqual(['diagrams', 'presets']);
  expect(await of(solid)).toEqual(['diagrams', 'presets', 'space', 'stageOf']);
  expect(await of(solid, { shapes: [shape('rect')] })).toEqual([]);
});

test('an embedded chart is a picture until it is edited, and has to be painted then', async () => {
  const chart = createChart('column', { series: [{ values: { values: [1] } }] }), object = { type: 'object', id: '1', ...shownBy(chart) };
  expect(await loaded([object])).toEqual([]);
  expect(await loaded([{ ...object, chart: { ...chart, title: {} } }])).toEqual(['chartText', 'charts']);
});

test('equations are found in the text of shapes', async () => {
  expect(await loaded([{ type: 'shape', text: { blocks: [{ content: [{ embed: { type: 'math', omml: '<m:oMath/>' }, props: {} }] }] } }])).toEqual(['equations', 'inEquations']);
});

test('what is kept of a file as it was is not shown, and not looked at', async () => {
  expect(await loaded({ kept: [{ type: 'chart' }], media: { a: shape('star5') } })).toEqual([]);
});

test('an edit that brings in a chart is seen, and the rest is not looked at again', async () => {
  let looks = 0;
  const old = new Proxy(shape('rect'), { ownKeys: (target) => { looks++; return Reflect.ownKeys(target); } });
  expect(await loaded([old])).toEqual([]);
  expect(await loaded([old, { type: 'chart', chart: {} }])).toEqual(['chartText', 'charts']);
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

test('letters that look like shapes are found in text and in styles, and plain ones are not', async () => {
  const word = (parts: object) => ({ kind: 'word', body: { blocks: [] }, styles: {}, ...parts }), effects = { glow: { radius: 1, color: { rgb: 'FF0000' } } };
  expect(await loaded(word({ body: { blocks: [{ content: [{ text: 'a', props: { bold: true, outline: true, color: { rgb: 'FF0000' } } }] }] } }))).toEqual([]);
  expect(await loaded(word({ body: { blocks: [{ content: [{ text: 'a', props: { effects } }] }] } }))).toEqual(['letters']);
  expect(await loaded(word({ body: { blocks: [{ content: [], mark: { outline: { width: 1 } } }] } }))).toEqual(['letters']);
  expect(await loaded(word({ styles: { Title: { type: 'paragraph', name: 'Title', character: { fill: { type: 'none' } } } } }))).toEqual(['letters']);
});

test('a Word style for tables is no table on a slide', async () => {
  const letter = { kind: 'word', body: { blocks: [] }, styles: { TableGrid: { type: 'table', name: 'Table Grid', table: { spacing: 1 } } } } as never;
  expect(await loadPainters(letter)).toEqual({});
});

test('borders of pages that are made of pictures are found in the sections', async () => {
  const section = (style: string) => ({ borders: { top: { style, width: 12 }, offsetFrom: 'page' } });
  expect([await loaded({ section: section('single') }), await loaded({ section: section('none') })]).toEqual([[], []]);
  expect([await loaded({ section: section('apples') }), await loaded([{ props: { section: section('apples') } }])]).toEqual([['borderArt'], ['borderArt']]);
});

test('an SVG that names colors of the theme is painted in those of its slide', () => {
  const data = new TextEncoder().encode('<svg><path class="MsftOfcThm_Accent2_Fill_v2"/></svg>'), box = { x: 0, y: 0, width: 10, height: 10 };
  const { themed } = paintingWith({}, { 'icon.svg': { type: 'image/svg+xml', data }, 'plain.svg': { type: 'image/svg+xml', data: data.slice(0, 5) } });
  const seen = (svg: string) => imageItem({ type: 'image', media: 'icon.png', svg }, box, { themed: themed!, colors: { theme: { ...OFFICE_THEME.colors, accent2: { rgb: '00FF00' } } } })?.image;
  expect([seen('icon.svg'), seen('plain.svg')]).toEqual(['icon.svg#MsftOfcThm_Accent2_Fill_v2=00FF00', 'plain.svg']);
});
