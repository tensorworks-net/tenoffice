import { expect, test } from 'vitest';
import type { Warning } from '../../../core/document/document.ts';
import { bytes, concat } from '../../../core/ole/records.ts';
import { writeCfb } from '../../../core/package/cfb.ts';
import { plainText } from '../../../core/text/text.ts';
import { read } from '../read.ts';
import { O } from './records.ts';

// The records of PowerPoint 95, as its files have them.
const atom = (type: number, data: Uint8Array, instance = 0): Uint8Array => concat([bytes('u4 u4 u4 u4', type, 0, data.length, instance), data]);
const holder = (type: number, parts: readonly Uint8Array[], instance = 0): Uint8Array => { const data = concat(parts); return concat([bytes('u4 u4 u4 u4', type, 0xffff, data.length, instance), data]); };
const padded = (length: number, ...parts: readonly (readonly [at: number, data: Uint8Array])[]): Uint8Array => { const data = new Uint8Array(length); for (const [at, part] of parts) data.set(part, at); return data; };
const latin = (text: string): Uint8Array => Uint8Array.from(text, (character) => character.charCodeAt(0));

const RED = bytes('u1', 255, 0, 0, 0xfe), ACCENT = bytes('u1', 0, 0, 0, 4);
const look = (...more: readonly (readonly [number, Uint8Array])[]): Uint8Array => atom(O.Look, padded(56, [0, bytes('u1', 0)], [4, ACCENT], [13, bytes('u1', 1)], [20, RED], [28, bytes('u1', 1)], ...more));

const character = (size: number, style: number): Uint8Array => padded(24, [0, bytes('u2', 0)], [4, bytes('u2', size)], [8, bytes('u2', style)], [10, bytes('u1', 0, 0, 0, 1)]);
const paragraph = (level: number, align: number): Uint8Array => padded(52, [24, bytes('u1', level)], [28, bytes('u1', align)], [32, bytes('i4', 100)]);
const run = (type: number, length: number, data: Uint8Array): Uint8Array => concat([bytes('u4 u4 u4 u4 u4', length, type, 0, data.length, 0), data]);

function text(kind: number, characters: Uint8Array, looks: readonly Uint8Array[], levels: readonly Uint8Array[]): Uint8Array {
  return holder(O.Text, [holder(4002, [atom(O.TextAtom, padded(36, [0, bytes('u4 u4', kind, 4)], [8, bytes('u1', 0x10)])), atom(O.RulerNumber, bytes('u4', 0)), holder(4064, [
    atom(O.RunData, characters, 53), holder(O.Runs, [atom(O.RunData, concat(looks))], 47), holder(O.Runs, [atom(O.RunData, concat(levels))], 48),
  ])])]);
}

const rect = bytes('i4', -800, -400, 800, 0), shape = (type: number, ...parts: readonly Uint8Array[]): Uint8Array => holder(O.Shape, [atom(O.ShapeAtom, concat([bytes('i4 u4 u4', type, 0, 0), rect, new Uint8Array(12)])), ...parts]);
const words = concat([latin('First\rSecond '), Uint8Array.of(0xc4, 0xe9)]);
const scheme = holder(O.SchemeOf, [atom(O.Scheme, concat([bytes('u4', 8), ...Array.from({ length: 8 }, (_, i) => bytes('u1', i * 16, 0, 0, 0))]))]);
const page = atom(O.PageAtom, padded(24, [16, bytes('u1', 1, 1)]));

const file = (stream: Uint8Array): Uint8Array => writeCfb({ entries: [['PowerPoint Document', stream]] });
const presentation = holder(3, [holder(O.Document, [
  atom(O.DocumentAtom, bytes('i4 i4 i4 i4', 5760, 4320, 4320, 5760)),
  holder(O.Environment, [
    holder(O.FontCollection, [holder(4022, [atom(O.Font, padded(60, [23, bytes('u1', 204)], [28, latin('Arial')]))])]),
    holder(O.Rulers, [holder(4017, [atom(O.RulerAtom, new Uint8Array(48))])]),
    holder(O.Styles, Array.from({ length: 9 }, () => atom(O.Style, concat([new Uint8Array(16), ...Array.from({ length: 6 }, () => character(24, 0)), ...Array.from({ length: 6 }, () => paragraph(0, 0))])))),
  ]),
  holder(O.List, [holder(O.MainMaster, [atom(O.SlideAtom, bytes('u4 u4', 0x80000000, 0)), page, scheme, shape(-3, look()), holder(O.Shapes, [])])], 11),
  holder(O.List, [holder(O.Slide, [
    atom(O.SlideAtom, bytes('u4 u4', 256, 0x80000000)), page, scheme,
    holder(O.Shapes, [
      shape(-2, look([48, bytes('i4', 30 * 16)]), text(4, words, [run(O.CharacterRun, 6, character(24, 0)), run(O.CharacterRun, 9, character(32, 1))], [run(O.ParagraphRun, 6, paragraph(0, 0)), run(O.ParagraphRun, 9, paragraph(1, 1))])),
      holder(O.Group, [holder(O.Shapes, [holder(O.Line, [atom(O.LineAtom, bytes('i4', 0, 100, 400, -100)), atom(O.Arrowheads, bytes('u1', 0, 1)), look()]), shape(0, look([12, bytes('u1', 1)]))])]),
    ]),
  ])], 10),
])]);

test('shapes have their places, looks and texts', () => {
  const { width, height, slides, masterOrder } = read(file(presentation)), [first, group] = slides[0]!.shapes;
  expect([width, height, slides.length, masterOrder.length]).toEqual([720, 540, 1, 1]);
  expect(first).toMatchObject({
    type: 'shape', geometry: { preset: 'roundRect' }, frame: { x: 260, y: 220, width: 200, height: 50, rotation: 30 }, body: { anchor: 'center' },
    fill: { type: 'solid', color: { rgb: 'FF0000' } }, line: { width: 0.75, fill: { type: 'solid', color: { theme: 'accent1' } } },
  });
  expect(group).toMatchObject({ type: 'group', children: [{ geometry: { preset: 'line' }, frame: { x: 360, y: 257.5, width: 50, height: 25, flipV: true }, line: { tail: { type: 'triangle' } } }, { geometry: { preset: 'diamond' }, fill: { type: 'none' } }] });
});

test('characters are read by the font, and only what differs from the style is kept', () => {
  const [shape] = read(file(presentation)).slides[0]!.shapes, body = shape?.type === 'shape' ? shape.text : undefined;
  expect(body && plainText(body)).toBe('First\nSecond Дй');
  expect(body?.blocks).toMatchObject([{ props: {}, content: [{ props: {} }] }, { props: { level: 1, align: 'center' }, content: [{ props: { bold: true, size: 32 } }] }]);
});

test('any damage is a refusal or a warning', () => {
  for (let at = 0; at < presentation.length; at += 31) {
    const damaged = presentation.slice(), warnings: Warning[] = [];
    damaged[at] = 255 - damaged[at]!;
    try { read(file(damaged), { onWarning: (warning) => warnings.push(warning) }); } catch (error) { expect((error as Error).name).toBe('DocumentError'); }
  }
  expect(() => read(file(presentation.subarray(0, 40)))).toThrow();
});
