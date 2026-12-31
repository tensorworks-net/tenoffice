import { expect, test } from 'vitest';
import type { Warning } from '../../core/document/document.ts';
import { applyAll, type Edit, type Path } from '../../core/document/op.ts';
import { DocumentError } from '../../core/error.ts';
import { fixedFonts } from '../../core/fonts/fixed-fonts.ts';
import { plainText } from '../../core/text/text.ts';
import { blankBoard } from '../board.ts';
import * as edit from '../edit/index.ts';
import { pages } from '../layout/index.ts';
import type { VisioDocument } from '../model.ts';
import { read, write } from '../files.ts';
import { dataOf, element, everything, fileOf, label, type Given } from './testing.ts';
import { readDrawing } from './read.ts';
import { writeDrawing } from './write.ts';

const PAGE: Path = ['pages', 0];
const open = (...elements: readonly Given[]): VisioDocument => readDrawing(dataOf(fileOf(elements)));
const saved = (drawing: VisioDocument, warnings: Warning[] = []) => JSON.parse(new TextDecoder().decode(writeDrawing(drawing, { onWarning: (warning) => warnings.push(warning) }))) as Given & { readonly elements: readonly Given[] };
const after = (drawing: VisioDocument, ...edits: readonly ((drawing: VisioDocument) => Edit<unknown>)[]): VisioDocument => edits.reduce((now, make) => applyAll(now, edit.settled(now, make(now)).ops), drawing);
const nth = (...at: readonly number[]) => edit.selectShapes([...PAGE, ...at.flatMap((i) => ['shapes', i])]);
// What of an element is different, but for its version.
const changed = (before: Given, now: Given): Given => Object.fromEntries(Object.entries(now).filter(([key, value]) => !['version', 'versionNonce', 'updated'].includes(key) && JSON.stringify(before[key]) !== JSON.stringify(value)));

test('fixed arrow ends are numbered after the existing points of a shape', () => {
  const startBinding = { elementId: 'box', mode: 'inside' };
  const drawing = open(element('arrow', 'a', { x: 10, y: 15, startBinding }), element('rectangle', 'box'), element('arrow', 'b', { x: 35, y: 5, startBinding }));
  const page = drawing.pages[0]!, rows = Object.keys(page.shapes[1]!.sections['Connection']!.rows);
  expect(rows.slice(-2)).toEqual(['board1', 'board2']);
  expect(page.connects).toMatchObject(['board1', 'board2'].map((name) => ({ toCell: `Connections.${name}.X`, toPart: 100 + rows.indexOf(name) })));
});

test('everything there is comes back as it was, and can be seen', async () => {
  const data = dataOf(everything()), drawing = await read(data);
  expect(drawing.pages[0]!.board).toEqual({ color: 'FFFFFF' });
  expect(new TextDecoder().decode(await write(drawing, 'excalidraw'))).toBe(new TextDecoder().decode(data));
  const [page] = [...pages(drawing, { fonts: fixedFonts() })];
  expect(page!.width).toBeGreaterThan(500);
  // By way of Visio's own file as well
  const back = await read(await write(drawing));
  expect(back.pages[0]!.shapes).toHaveLength(drawing.pages[0]!.shapes.length);
});

test('a shape that is moved changes where it is, takes its text and its arrows along, and nothing else', () => {
  const box = element('rectangle', 'a', { boundElements: [{ type: 'text', id: 't' }, { id: 'l', type: 'arrow' }], customData: { mine: 1 } }), text = label('t', 'a', 'Text', { x: 30, y: 12.5 }), other = element('ellipse', 'b', { x: 300, boundElements: [{ id: 'l', type: 'arrow' }] });
  const arrow = element('arrow', 'l', { x: 105, y: 25, width: 190, height: 0, points: [[0, 0], [190, 0]], startBinding: { elementId: 'a', focus: 0, gap: 5 }, endBinding: { elementId: 'b', focus: 0, gap: 5 } }), all = [box, text, other, arrow];
  const { elements } = saved(after(open(...all), (now) => edit.moveShapes(now, nth(0), [0, 75])));
  expect(changed(box, elements[0]!)).toEqual({ y: 100 });
  expect(elements[0]).toMatchObject({ version: 4, updated: 1700000000001 });
  expect(changed(text, elements[1]!)).toEqual({ y: 112.5 });
  expect(elements[2]).toEqual(other);
  expect(changed(arrow, elements[3]!)).toMatchObject({ points: [[0, 0], [expect.any(Number), expect.any(Number)]] });
  expect(elements[3]).toMatchObject({ startBinding: arrow['startBinding'], endBinding: arrow['endBinding'] });
});

test('the look of a shape changes by itself', () => {
  const box = element('rectangle', 'a', { backgroundColor: '#a5d8ff', strokeColor: 'red' }), { elements } = saved(after(open(box), (now) => edit.setLook(now, nth(0), { fill: { type: 'solid', color: { rgb: 'FFC9C9' } } }), (now) => edit.rotateShapes(now, nth(0), 90)));
  expect(changed(box, elements[0]!)).toEqual({ backgroundColor: '#ffc9c9', angle: expect.closeTo(Math.PI / 2, 6) });
});

test('how rough the lines are is part of the look', () => {
  const box = element('rectangle', 'a', { roughness: 1 }), rough = (roughness: number) => changed(box, saved(after(open(box), (now) => edit.setLook(now, nth(0), { roughness }))).elements[0]!);
  expect([rough(0), rough(1), rough(2)]).toEqual([{ roughness: 0 }, {}, { roughness: 2 }]);
});

test('the same changes give the same bytes', () => {
  const one = after(open(element('rectangle', 'a'), element('ellipse', 'b')), (now) => edit.moveShapes(now, nth(1), [10, 10]), (now) => edit.insertShapes(now, PAGE, [{ outline: 'rect', x: 0, y: 0, width: 75, height: 75, text: 'New' }]));
  expect(writeDrawing(one)).toEqual(writeDrawing(structuredClone(one)));
});

test('new shapes become elements with all that Excalidraw asks for', () => {
  const drawing = after(blankBoard(), (now) => edit.insertShapes(now, PAGE, [
    { outline: 'rect', x: 0, y: 0, width: 75, height: 75, text: 'Box' }, { outline: 'diamond', x: 150, y: 0, width: 75, height: 75 }, { outline: 'text', x: 0, y: 150, width: 75, height: 15, text: 'Alone' },
  ]), (now) => edit.connectShapes(now, PAGE, { shape: now.pages[0]!.shapes[0]!.id }, { shape: now.pages[0]!.shapes[1]!.id }, { text: 'to' })), { elements, ...file } = saved(drawing);
  expect(file).toMatchObject({ type: 'excalidraw', version: 2, appState: { viewBackgroundColor: '#ffffff' }, files: {} });
  expect(elements.map(({ type }) => type)).toEqual(['rectangle', 'text', 'diamond', 'text', 'arrow', 'text']);
  const [box, text, diamond, alone, arrow, to] = elements;
  expect(box).toMatchObject({ x: 0, y: 0, width: 100, height: 100, strokeColor: '#1e1e1e', backgroundColor: 'transparent', roughness: 1, strokeWidth: 2, index: 'a0', boundElements: [{ type: 'text', id: text!['id'] }, { type: 'arrow', id: arrow!['id'] }] });
  expect(text).toMatchObject({ containerId: box!['id'], text: 'Box', originalText: 'Box', fontFamily: 5, fontSize: 20, textAlign: 'center', verticalAlign: 'middle', lineHeight: 1.25, autoResize: true });
  expect(alone).toMatchObject({ containerId: null, text: 'Alone', verticalAlign: 'top' });
  expect(arrow).toMatchObject({ startBinding: { elementId: box!['id'], mode: 'orbit' }, endBinding: { elementId: diamond!['id'] } });
  expect(to).toMatchObject({ containerId: arrow!['id'] });
  expect(saved(readDrawing(writeDrawing(drawing))).elements).toEqual(elements);
});

test('new shapes look as the file says that the next one does', () => {
  const appState = { viewBackgroundColor: '#ffffff', currentItemRoughness: 0, currentItemFontFamily: 2, currentItemStrokeWidth: 1, currentItemStrokeColor: '#e03131', currentItemFontSize: 16 }, add = (now: VisioDocument) => edit.insertShapes(now, PAGE, [{ outline: 'rect', x: 0, y: 0, width: 75, height: 75, text: 'New' }, { from: [0, 0], to: [75, 75] }]);
  const drawing = after(readDrawing(dataOf(fileOf([element('rectangle', 'a')], { appState }))), add), file = saved(drawing), [old, box, text, line] = file.elements;
  expect(old).toEqual(element('rectangle', 'a'));
  expect(box).toMatchObject({ roughness: 0, strokeWidth: 1, strokeColor: '#e03131' });
  expect(text).toMatchObject({ fontFamily: 2, fontSize: 16, lineHeight: 1.15, strokeColor: '#e03131' });
  expect(line).toMatchObject({ roughness: 0, strokeWidth: 1 });
  expect(file['appState']).toEqual(appState);
  // What is no look is as if it were not there
  const wrong = { currentItemRoughness: -1, currentItemFontFamily: 'x', currentItemStrokeWidth: null, currentItemStrokeColor: 'none', currentItemFontSize: 0 };
  expect(readDrawing(dataOf(fileOf([], { appState: wrong }))).styles).toEqual(blankBoard().styles);
});

test('saved corner preferences apply only to newly drawn shapes and lines', () => {
  const appState = { currentItemRoundness: 'round', currentItemArrowType: 'sharp' };
  const before = element('rectangle', 'old', { roundness: null });
  const place = { x: 0, y: 0, width: 72, height: 54 }, line = { from: [0, 0], to: [72, 54] } as const;
  const drawing = after(readDrawing(dataOf(fileOf([before], { appState }))), (now) => edit.insertShapes(now, PAGE, [
    place, { ...place, outline: 'diamond' }, { ...place, outline: 'ellipse' }, line, { ...line, look: { ends: { end: 12 } } },
    { ...place, look: { rounding: 0 } }, { ...place, outline: 'text', text: 'Title' }, { ...place, look: { rounding: 6 } },
  ]));
  const file = saved(drawing);
  expect(file['appState']).toEqual(appState);
  expect(file.elements[0]).toEqual(before);
  expect(file.elements.slice(1).map((item) => [item['type'], item['roundness']])).toEqual([
    ['rectangle', { type: 3 }], ['diamond', { type: 2 }], ['ellipse', { type: 2 }], ['line', { type: 2 }],
    ['arrow', null], ['rectangle', null], ['text', null], ['rectangle', { type: 3, value: 8 }],
  ]);
  expect(edit.viewAt(drawing, [...PAGE, 'shapes', 2])!.number('Rounding')).toBeCloseTo(1.25 / 8);
  const straight = after(drawing, (now) => edit.insertShapes(now, PAGE, [{ ...line, look: { rounding: 0 } }]));
  expect(saved(straight).elements.at(-1)).toMatchObject({ type: 'line', roundness: null });
  expect(saved(readDrawing(writeDrawing(drawing))).elements).toEqual(file.elements);
});

test('sharp shapes can be drawn with rounded arrows and an explicit route wins over that default', () => {
  const before = blankBoard({ roundness: 'sharp', arrowType: 'round' });
  const file = saved(before), drawing = readDrawing(writeDrawing(before));
  expect(file['appState']).toMatchObject({ currentItemRoundness: 'sharp', currentItemArrowType: 'round' });
  const arrow = { from: [0, 0], to: [72, 0], look: { ends: { end: 12 } } } as const;
  const items = saved(after(drawing, (now) => edit.insertShapes(now, PAGE, [
    { x: 0, y: 0, width: 72, height: 72 }, arrow, { ...arrow, route: 'straight' }, { ...arrow, route: 'corners' },
  ]))).elements;
  expect(items.map((item) => item['roundness'])).toEqual([null, { type: 2 }, null, null]);
  const elbow = after(blankBoard({ roundness: 'round', arrowType: 'elbow' }), (now) => edit.insertShapes(now, PAGE, [arrow]));
  expect(saved(elbow).elements[0]).toMatchObject({ type: 'arrow', elbowed: true, roundness: null });
  const malformed = { currentItemRoundness: 3, currentItemArrowType: 'square' };
  const restored = readDrawing(dataOf(fileOf([], { appState: malformed })));
  expect(restored.pages[0]!.board).toEqual(blankBoard().pages[0]!.board);
  expect(saved(restored)['appState']).toEqual(malformed);
});

test('a new board says what is drawn on it next', () => {
  const plain = saved(blankBoard({ color: 'FDF8F6', roughness: 0, font: 'Liberation Sans' }));
  expect(plain['appState']).toEqual({ gridSize: 20, viewBackgroundColor: '#fdf8f6', currentItemRoughness: 0, currentItemFontFamily: 9 });
  expect(readDrawing(dataOf(plain)).styles).toEqual(blankBoard({ roughness: 0, font: 'Liberation Sans' }).styles);
  expect(saved(blankBoard())['appState']).toEqual({ gridSize: 20, viewBackgroundColor: '#ffffff' });
});

test('freehand strokes and lines, both ways', () => {
  const path = [['M', 0, 0], ['L', 30, 45], ['L', 60, 0]] as const, drawing = after(blankBoard(), (now) => edit.insertShapes(now, PAGE, [{ path, name: 'Freehand', x: 75, y: 75, width: 60, height: 45 }, { path, x: 0, y: 0, width: 60, height: 45 }])), { elements } = saved(drawing);
  expect(elements[0]).toMatchObject({ type: 'freedraw', x: 100, y: 100, points: [[0, 0], [40, 60], [80, 0]], simulatePressure: true });
  expect(elements[1]).toMatchObject({ type: 'line', x: 0, y: 0, points: [[0, 0], [40, 60], [80, 0]], polygon: false });
  expect(open(...elements).pages[0]!.shapes[0]!.name).toBe('Freehand');
});

test('what Excalidraw has no word for comes as near as it can, and a warning says so', () => {
  const warnings: Warning[] = [], drawing = after(blankBoard(), (now) => edit.insertShapes(now, PAGE, [{ path: [['M', 0, 0], ['L', 75, 0], ['L', 75, 75], ['Z'], ['M', 0, 30], ['L', 30, 75]], x: 0, y: 0, width: 75, height: 75, text: 'Three' }]));
  const { elements } = saved(drawing, warnings);
  expect(elements.map(({ type, polygon }) => [type, polygon])).toEqual([['line', true], ['line', false], ['text', undefined]]);
  expect(elements[0]).toMatchObject({ width: 100, height: 100 });
  expect(new Set(elements.map(({ groupIds }) => String(groupIds))).size).toBe(1);
  expect(warnings.length).toBeGreaterThan(0);
});

test('groups, also in each other, and frames with what is in them', () => {
  const drawing = readDrawing(dataOf(everything())), { shapes } = drawing.pages[0]!, outer = shapes.find(({ type }) => type === 'group')!;
  expect(outer.shapes!.map(({ type }) => type)).toEqual(['group', 'shape']);
  const at = shapes.indexOf(outer), { elements } = saved(after(drawing, (now) => edit.ungroupShapes(now, nth(at))));
  expect(elements.filter(({ id }) => /^g\d$/.test(String(id))).map(({ groupIds }) => groupIds)).toEqual([['inner'], ['inner'], []]);
  const frame = shapes.findIndex((shape) => shape.name?.startsWith('Frame')), moved = saved(after(drawing, (now) => edit.moveShapes(now, nth(frame), [75, 0]))).elements;
  expect(moved.filter(({ id }) => /^f1/.test(String(id))).map(({ id, x, frameId }) => [id, x, frameId])).toEqual([['f1c', -80, 'f1'], ['f1d', 60, 'f1'], ['f1', -100, null]]);
});

test('copies are elements of their own', () => {
  const drawing = after(open(element('rectangle', 'a', { boundElements: [{ type: 'text', id: 't' }], customData: { kept: true } }), label('t', 'a', 'Text')), (now) => edit.duplicateShapes(now, nth(0))), { elements } = saved(drawing), ids = elements.map(({ id }) => id);
  expect(new Set(ids).size).toBe(4);
  expect(elements[2]).toMatchObject({ customData: { kept: true }, boundElements: [{ type: 'text', id: ids[3] }] });
  expect(elements[3]).toMatchObject({ containerId: ids[2], text: 'Text' });
});

test('shapes that are deleted leave no trace in others', () => {
  const file = everything(), drawing = readDrawing(dataOf(file)), { elements } = saved(after(drawing, (now) => edit.deleteShapes(now, nth(0)))), arrow = elements.find(({ id }) => id === 'a1')!;
  expect(elements.some(({ id }) => id === 'r1' || id === 'r1t')).toBe(false);
  expect(arrow['startBinding']).toBeNull();
  expect(arrow['endBinding']).toMatchObject({ elementId: 'e1' });
});

test('a text that is written anew is broken where it has to be', () => {
  const words = 'some words that are too many for one line', drawing = open(element('rectangle', 'a', { boundElements: [{ type: 'text', id: 't' }] }), label('t', 'a', 'Text')), { elements } = saved(after(drawing, (now) => edit.replaceAll(now, undefined, { text: 'Text' }, { text: words })));
  expect(elements[1]).toMatchObject({ originalText: words, containerId: 'a' });
  expect(String(elements[1]!['text']).split('\n').length).toBeGreaterThan(3);
  expect(plainText(open(...elements).pages[0]!.shapes[0]!.text!)).toBe(words);
});

test('the pictures of a drawing stay, and new ones get a name by what is in them', () => {
  const { files, elements } = saved(after(readDrawing(dataOf(everything())), (now) => edit.insertPicture(now, PAGE, { type: 'image/svg+xml', data: new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/>') }, { x: 0, y: 0, width: 30, height: 30 })));
  const id = String(elements.at(-1)!['fileId']);
  expect(Object.keys(files as Given)).toEqual(['picture', 'unused', id]);
  expect((files as Record<string, Given>)[id]).toMatchObject({ id, mimeType: 'image/svg+xml' });
  expect((files as Record<string, Given>)['picture']).toEqual((everything()['files'] as Given)['picture']);
});

test('files that are none, or damaged, or ask for too much', () => {
  const reading = (data: unknown) => (): VisioDocument => readDrawing(typeof data === 'string' ? new TextEncoder().encode(data) : dataOf(data));
  for (const wrong of ['', '{', 'null', '[]', '{"type":"excalidrawlib"}', '{"a":1}', `{"type":"excalidraw","elements":${'['.repeat(100_000)}`]) expect(reading(wrong), wrong.slice(0, 40)).toThrow(DocumentError);
  for (const elements of [undefined, null, 7, 'x']) expect(saved(readDrawing(dataOf(fileOf(elements as never)))).elements).toEqual([]);
  for (const elements of [[null, [], 'x', 7, {}], [element('arrow', 'a', { points: null, startBinding: { elementId: 'a' } })], [element('rectangle', 'a', { x: 1e300, width: '7' })], [element('text', 't', { containerId: 't', text: null, originalText: {} })],
    [element('rectangle', '__proto__', { groupIds: ['__proto__', 'constructor'], frameId: '__proto__', boundElements: [{ id: 'constructor' }, null, 7] })], [element('image', 'i', { fileId: 'constructor', crop: { width: 0 } })], [element('line', 'l', { points: [[0, 0], [NaN, 1], ['x']] })],
    [element('frame', 'f', { frameId: 'f' }), element('frame', 'g', { frameId: 'f' })], [element('freedraw', 'p', { points: [], pressures: [1] })], [element('rectangle', 'a'), element('rectangle', 'a')]]) {
    const file = fileOf(elements as never), drawing = readDrawing(dataOf(file));
    expect(new TextDecoder().decode(writeDrawing(drawing)), JSON.stringify(elements)?.slice(0, 100)).toBe(new TextDecoder().decode(dataOf(file)));
    expect([...pages(drawing, { fonts: fixedFonts() })]).toHaveLength(1);
  }
});

test('what a shape says it was may be anything', () => {
  const drawing = open(element('rectangle', 'a')), [shape] = drawing.pages[0]!.shapes;
  for (const own of ['', '{', '7', '{"shape":"1","at":0,"element":7}', '{"shape":"1","at":-1,"element":{}}', '{"shape":"1","at":0,"element":{"type":"arrow"},"held":["Begin "]}', '{"shape":"1","at":0,"element":{"type":"image","fileId":"x"},"media":"x"}'])
    expect(saved({ ...drawing, own, pages: [{ ...drawing.pages[0]!, shapes: [{ ...shape!, own }] }] }).elements, own).toHaveLength(1);
});
