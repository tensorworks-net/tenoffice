import { expect, test } from 'vitest';
import type { Drawing, Shape } from '../model.ts';
import { applyAll, type Edit } from '../../document/op.ts';
import { paragraph, richText, run } from '../../text/text.ts';
import { applyFormat, formatOf, setBody, setGeometry, setLook, setProperties } from './look.ts';

const red = { type: 'solid', color: { rgb: 'FF0000' } } as const, blue = { type: 'solid', color: { rgb: '0000FF' } } as const;
const frame = { x: 0, y: 0, width: 10, height: 10 };
const shape = (id: string, more: Partial<Shape> = {}): Shape => ({ type: 'shape', id, frame, ...more });
const on = (...shapes: Drawing[]) => ({ shapes });
const first = { drawings: [{ path: ['shapes', 0] }] };
const after = <D>(document: D, { ops }: Edit<unknown>): D => applyAll(document, ops);

test('a change of the line says only what is new', () => {
  const document = on(shape('1', { line: { width: 1, fill: red, dash: 'dash' } }));
  expect(setLook(document, first, { line: { width: 3, dash: null } }).ops).toEqual([{ path: ['shapes', 0, 'line', 'width'], set: 3 }, { path: ['shapes', 0, 'line', 'dash'], set: undefined }]);
  expect(setLook(document, first, { line: { width: 1 } }).ops).toEqual([]);
  expect(setLook(on(shape('1')), first, { line: { width: 3, fill: blue } }).ops).toHaveLength(2);
  expect(after(on(shape('1')), setLook(on(shape('1')), first, { line: { width: 3, fill: blue } })).shapes[0]).toMatchObject({ line: { width: 3, fill: blue } });
});

test('null gives a property back to the style', () => {
  expect(after(on(shape('1', { fill: red, line: { width: 2 } })), setLook(on(shape('1', { fill: red, line: { width: 2 } })), first, { fill: null, line: null })).shapes[0]).toEqual(shape('1'));
});

test('one effect is added to those that the style gives', () => {
  const glow = { radius: 5, color: { rgb: 'FFFF00' } }, softEdge = { radius: 2 };
  const lookOf = () => ({ effects: { glow } });
  expect(setLook(on(shape('1')), first, { effects: { softEdge } }, { lookOf }).ops).toEqual([{ path: ['shapes', 0, 'effects'], set: { glow, softEdge } }]);
  expect(setLook(on(shape('1')), first, { effects: { glow: null } }, { lookOf }).ops).toEqual([{ path: ['shapes', 0, 'effects'], set: {} }]);
  expect(setLook(on(shape('1', { effects: { glow } })), first, { effects: { softEdge } }, { lookOf }).ops).toEqual([{ path: ['shapes', 0, 'effects', 'softEdge'], set: softEdge }]);
});

test('a group is colored by coloring what is in it', () => {
  const document = on({ type: 'group', id: '9', frame, inner: frame, children: [shape('1'), { type: 'group', id: '8', frame, inner: frame, children: [shape('2')] }] });
  expect(setLook(document, first, { fill: red }).ops.map(({ path }) => path.join('/'))).toEqual(['shapes/0/children/0/fill', 'shapes/0/children/1/children/0/fill']);
});

test('another shape keeps its text; connectors and locked shapes stay what they are', () => {
  const text = richText('x');
  const document = on(shape('1', { text }), shape('2', { connector: {} }), shape('3', { locks: ['shapeType'] }));
  const all = { drawings: [0, 1, 2].map((i) => ({ path: ['shapes', i] })) };
  expect(setGeometry(document, all, { preset: 'star5' }).ops).toEqual([{ path: ['shapes', 0, 'geometry'], set: { preset: 'star5' } }]);
});

test('a picture that is a rectangle again says nothing of its shape', () => {
  const document = on({ type: 'picture', id: '1', image: { type: 'image' }, geometry: { preset: 'star5' } });
  expect(setGeometry(document, { drawings: [{ path: ['shapes', 0] }] }, { preset: 'rect' }).ops).toEqual([{ path: ['shapes', 0, 'geometry'], set: undefined }]);
});

test('the box of the text comes into being with its first property', () => {
  expect(setBody(on(shape('1')), first, { anchor: 'center' }).ops).toEqual([{ path: ['shapes', 0, 'body'], set: { anchor: 'center' } }]);
  expect(setBody(on(shape('1', { body: { wrap: false } })), first, { anchor: 'center', wrap: null }).ops).toHaveLength(2);
  expect(setBody(on(shape('1', { connector: {} })), first, { anchor: 'center' }).ops).toEqual([]); // nothing is written on a line
});

test('what is decorative has no alternative text, and the other way round', () => {
  const described = on(shape('1', { description: 'A tree', title: 'Tree' }));
  expect(after(described, setProperties(described, first, { decorative: true })).shapes[0]).toEqual(shape('1', { decorative: true }));
  const plain = on(shape('1', { decorative: true }));
  expect(after(plain, setProperties(plain, first, { description: 'A tree' })).shapes[0]).toEqual(shape('1', { description: 'A tree' }));
});

test('the format painter takes everything that is look, and leaves what is content', () => {
  const link = { url: 'https://example.com' };
  const source = shape('1', { fill: red, line: { width: 3 }, body: { anchor: 'center', wrap: false }, text: { blocks: [paragraph([run('a', { bold: true, language: 'de' })], { align: 'center', level: 2 })] } });
  const target = shape('2', { effects: { softEdge: { radius: 1 } }, geometry: { preset: 'star5' }, text: { blocks: [paragraph([run('b', { italic: true, link }), run('c')], { align: 'right', level: 1 })] } });
  const document = on(target);
  expect(after(document, applyFormat(document, first, formatOf(source)!)).shapes[0]).toEqual(shape('2', {
    fill: red, line: { width: 3 }, geometry: { preset: 'star5' }, body: { anchor: 'center' },
    text: { blocks: [{ ...paragraph([run('b', { link, bold: true }), run('c', { bold: true })], { level: 1, align: 'center' }), mark: { bold: true } }] },
  }));
});
