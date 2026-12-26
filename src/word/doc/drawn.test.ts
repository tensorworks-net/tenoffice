import { expect, it } from 'vitest';
import type { Drawing, Group } from '../../core/drawing/model.ts';
import { ArtPictures } from '../../core/ole/art/index.ts';
import type { InlineDrawing } from '../model.ts';
import { Bytes } from './bytes.ts';
import { readDrawn } from './drawn.ts';
import { readPlc, writePlc } from './plc.ts';
import { text } from './testing.ts';

type Place = readonly [x: number, y: number, width: number, height: number];
const primitive = (kind: number, place: Place, look = new Bytes()): Uint8Array => new Bytes().u16(kind | 0x400, 12 + look.length, ...place).bytes(look.take()).take();
const RED = 0xff, WHITE = 0xffffff, NO_SHADOW = [0, 0, 0] as const;
const filled = (pattern = 1, width = 20, style = 0): Bytes => new Bytes().u32(0).u16(width, style).u32(RED, WHITE).u16(pattern);
const box = (place: Place, margin = 20): Uint8Array => primitive(2, place, filled().u16(...NO_SHADOW, 0, margin));
const drawn = (across: number, down: number, z: number, isLocked: boolean, ...primitives: readonly Uint8Array[]): Uint8Array =>
  primitives.reduce((to, one) => to.bytes(one), new Bytes().u16(0, 10 + primitives.reduce((sum, { length }) => sum + length, 0)).u8(across, down).u16(z, isLocked ? 1 : 0)).take();
// One object after the other at the positions 0, 1, 2… of the text, or of the headers.
const reader = (objects: readonly (readonly [boxes: number, data: Uint8Array])[], inHeaders = false): ReturnType<typeof readDrawn> => {
  const main = new Bytes(), entries = objects.map(([boxes, data]) => { const at = main.length; main.bytes(data); return new Bytes().u32(at).u16(boxes).take(); });
  const table = readPlc(writePlc([...objects.keys(), objects.length], entries), 6), none = readPlc(undefined, 6), pictures = new ArtPictures(undefined, new Uint8Array(), () => {});
  let ids = 0;
  return readDrawn({
    main: main.take(), tables: inHeaders ? [none, table] : [table, none], text: (isHeader, index) => text(`${isHeader ? 'header' : 'text'} ${index}`),
    host: { pictures, scheme: () => undefined, id: () => String(++ids) },
  });
};
const one = (...primitives: readonly Uint8Array[]): Drawing => reader([[0, drawn(2, 2, 0x2000, false, ...primitives)]])(false, 0)!.drawing;
const said = (made: InlineDrawing | undefined): unknown => made && 'text' in made.drawing && made.drawing.text?.blocks.map((block) => ('content' in block ? block.content[0]!.text : undefined))[0];

it('reads where an object is, and whether text is above it', () => {
  const at = reader([[0, drawn(1, 2, 0x2001, false, box([200, 400, 2000, 1000]))], [0, drawn(0, 1, 3, true, box([-100, 0, 2000, 1000]))]]);
  expect(at(false, 0)).toMatchObject({ drawing: { frame: { x: 0, y: 0, width: 100, height: 50 } }, anchor: { x: { relativeTo: 'page', offset: 10 }, y: { relativeTo: 'paragraph', offset: 20 }, wrap: 'none', z: 0x2001 } });
  expect(at(false, 0)!.anchor).not.toHaveProperty('behind');
  expect(at(false, 1)!.anchor).toEqual({ x: { relativeTo: 'margin', offset: -5 }, y: { relativeTo: 'page' }, wrap: 'none', behind: true, z: 3, locked: true });
  expect([at(false, 2), at(true, 0)]).toEqual([undefined, undefined]);
});
it('gives text boxes their texts by their order, whichever is asked for first', () => {
  const at = reader([[1, drawn(2, 2, 0, false, box([0, 0, 10, 10]))], [0, drawn(2, 2, 0, false, primitive(3, [0, 0, 10, 10], filled().u16(...NO_SHADOW, 0)))], [1, drawn(2, 2, 0, false, box([0, 0, 10, 10]))]], true);
  expect([at(true, 2), at(true, 0), at(true, 1)].map(said)).toEqual(['header 1', 'header 0', false]);
});
it('reads boxes with their line, fill and margins', () => {
  expect(one(box([0, 0, 200, 100], 40))).toMatchObject({
    textBox: true, geometry: { preset: 'rect' }, line: { width: 1, fill: { color: { rgb: '000000' } } }, fill: { type: 'solid', color: { rgb: 'FF0000' } }, body: { insetLeft: 2, insetTop: 2, insetRight: 2, insetBottom: 2 },
  });
  expect(one(primitive(3, [0, 0, 200, 100], filled(0, 0, 5).u16(...NO_SHADOW, 1)))).toMatchObject({ geometry: { preset: 'roundRect' }, line: { fill: { type: 'none' } }, fill: { type: 'none' } });
  expect(one(primitive(4, [0, 0, 200, 100], filled(8, 20, 1).u16(1, 40, 40)))).toMatchObject({ geometry: { preset: 'ellipse' }, line: { dash: 'dash' }, fill: { color: { rgb: 'FF8080' } }, effects: { outerShadow: {} } });
});
it('reads lines from where they begin, with arrows, and polylines', () => {
  const line = new Bytes().u32(0).u16(200, 0, 0, 100, 20, 0, 0, 2 | (1 << 2) | (2 << 4), ...NO_SHADOW);
  expect(one(primitive(1, [0, 0, 200, 100], line))).toMatchObject({ geometry: { preset: 'line' }, frame: { flipH: true }, line: { tail: { type: 'triangle', width: 'medium', length: 'large' } } });
  const polyline = one(primitive(6, [0, 0, 200, 100], filled().u16(0, 0, ...NO_SHADOW, (3 << 1) | 1, 0, 0, 200, 0, 200, 100)));
  expect(polyline).toMatchObject({ fill: { color: { rgb: 'FF0000' } }, geometry: { custom: { paths: [{ commands: [['moveTo', 0, 0], ['lineTo', 20000, 0], ['lineTo', 20000, 10000], ['close']] }] } } });
});
it('reads groups up to their end, and the text and line of a callout', () => {
  const group = one(primitive(0, [0, 0, 200, 100], new Bytes().u16(2)), box([0, 0, 50, 50]), primitive(4, [100, 50, 100, 50], filled().u16(...NO_SHADOW)), primitive(8, [0, 0, 0, 0])) as Group;
  expect(group.children.map(({ type, frame }) => [type, frame])).toMatchObject([['shape', { x: 0, width: 2.5 }], ['shape', { x: 5, y: 2.5, width: 5 }]]);
  const callout = one(primitive(7, [0, 0, 200, 100], new Bytes().zeros(8).bytes(box([0, 0, 50, 50])).bytes(primitive(6, [0, 0, 9, 9], filled().u16(0, 0, ...NO_SHADOW, 2 << 1, 0, 0, 9, 9)))));
  expect((callout as Group).children).toHaveLength(2);
});
it('leaves out what is damaged', () => {
  const cut = drawn(2, 2, 0, false, box([0, 0, 200, 100])).subarray(0, 40), long = drawn(2, 2, 0, false, primitive(6, [0, 0, 9, 9], filled().u16(0, 0, ...NO_SHADOW, 0xffff, 0, 0, 9, 9)));
  const at = reader([[1, long], [1, cut]]);
  expect([at(false, 0)?.drawing.type, at(false, 1)]).toEqual(['shape', undefined]);
});
