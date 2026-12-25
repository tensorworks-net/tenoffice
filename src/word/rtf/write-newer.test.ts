import { expect, test } from 'vitest';
import { createChart } from '../../core/chart/create.ts';
import type { Drawing, Shape } from '../../core/drawing/model.ts';
import { isParagraph, type Embed, type RichText } from '../../core/text/text.ts';
import { createDocument } from '../create.ts';
import type { InlineDrawing, WordDocument } from '../model.ts';
import { read } from './read.ts';
import { write } from './write.ts';

const frame = { x: 0, y: 0, width: 200, height: 100 };
const documentOf = (drawing: Drawing): WordDocument => createDocument([{ type: 'paragraph', props: {}, content: [{ embed: { type: 'drawing', drawing } as Embed, props: {} }] }]);
const fileOf = (drawing: Drawing): string => new TextDecoder('latin1').decode(write(documentOf(drawing)));
const drawingIn = (file: string): Drawing | undefined => read(Uint8Array.from(file, (letter) => letter.charCodeAt(0))).body.blocks.filter(isParagraph)
  .flatMap(({ content }) => content.flatMap(({ embed }) => (embed?.type === 'drawing' ? [(embed as InlineDrawing).drawing] : [])))[0];
// As programs see it that do not know of DrawingML.
const withoutNewer = (file: string): string => file.replace(/\{\\sp\{\\sn metroBlob\}\{\\sv \{\\\*\\svb [^}]*\}\}\}/g, '');
const letters = (text: RichText | undefined): string => (text?.blocks ?? []).filter(isParagraph).map(({ content }) => content.map(({ text: own = '' }) => own).join('')).join('|');

const text: RichText = { blocks: [{ type: 'paragraph', props: {}, content: [{ text: 'in it', props: {} }] }] };
const accent = { theme: 'accent1' } as const;
const styled: Shape = {
  type: 'shape', id: '1', frame, geometry: { preset: 'ellipse' }, text,
  style: { line: { index: 1, color: accent }, fill: { index: 1, color: accent }, effect: { index: 0, color: accent }, font: { role: 'minor', color: { theme: 'lt1' } } },
};

test('a shape that has its looks from the theme keeps them, and older programs see the same', () => {
  const file = fileOf(styled), shape = drawingIn(file) as Shape, older = drawingIn(withoutNewer(file)) as Shape;
  expect(shape).toMatchObject({ type: 'shape', geometry: { preset: 'ellipse' }, style: styled.style, frame });
  expect([shape.fill, shape.textFlow, letters(shape.text)]).toEqual([undefined, undefined, 'in it']);
  expect(older).toMatchObject({ fill: { type: 'solid', color: accent }, line: { fill: { type: 'solid' } } });
  expect(older.text?.blocks.filter(isParagraph)[0]?.content[0]?.props.color).toMatchObject({ theme: expect.stringMatching(/lt1|bg1/) });
});

test('what the properties of RTF say is not repeated', () => {
  expect(fileOf({ type: 'shape', id: '1', frame, geometry: { preset: 'rect' }, fill: { type: 'solid', color: { rgb: 'FF0000' } }, text })).not.toContain('metroBlob');
  expect(fileOf({ type: 'shape', id: '1', frame, geometry: { preset: 'rect' }, effects: { glow: { radius: 5, color: accent } }, text })).toContain('metroBlob');
});

test('a chart stays one, and older programs see it drawn', () => {
  const chart = createChart('column', { series: [{ name: { values: ['Sold'] }, values: { values: [1, 2, 3] } }], categories: { values: ['a', 'b', 'c'] } }), file = fileOf({ type: 'chart', id: '1', frame, chart });
  expect(drawingIn(file)).toMatchObject({ type: 'chart', frame, chart: { series: [{}] } });
  const older = drawingIn(withoutNewer(file));
  expect(older?.type === 'group' && older.children.length).toBeGreaterThan(5);
});

test('shapes of a group find their texts and looks again', () => {
  const [left, right] = [0, 100].map((x, i): Shape => ({ ...styled, id: String(i + 2), frame: { x, y: 0, width: 100, height: 100 }, text: { blocks: [{ type: 'paragraph', props: {}, content: [{ text: `box ${i}`, props: {} }] }] } }));
  const group = drawingIn(fileOf({ type: 'group', id: '1', frame, inner: frame, children: [left!, right!] }));
  expect(group).toMatchObject({ type: 'group', children: [{ style: styled.style, frame: { x: 0 } }, { style: styled.style, frame: { x: 100 } }] });
  expect(group?.type === 'group' && group.children.map((child) => child.type === 'shape' && letters(child.text))).toEqual(['box 0', 'box 1']);
});
