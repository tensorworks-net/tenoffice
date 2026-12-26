import { expect, test } from 'vitest';
import type { Warning } from '../../../core/document/document.ts';
import { bytes, concat } from '../../../core/ole/records.ts';
import { writeCfb } from '../../../core/package/cfb.ts';
import { plainText } from '../../../core/text/text.ts';
import type { ObjectFrame } from '../../../core/drawing/model.ts';
import type { TimeNode } from '../../model.ts';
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
const withSlide = (...parts: readonly Uint8Array[]): Uint8Array => withPictures([], ...parts);
const withPictures = (pictures: readonly Uint8Array[], ...parts: readonly Uint8Array[]): Uint8Array => holder(3, [holder(O.Document, [
  atom(O.DocumentAtom, bytes('i4 i4 i4 i4', 5760, 4320, 4320, 5760)),
  holder(O.Environment, [
    holder(O.Pictures, pictures),
    holder(O.FontCollection, [holder(4022, [atom(O.Font, padded(60, [23, bytes('u1', 204)], [28, latin('Arial')]))])]),
    holder(O.Rulers, [holder(4017, [atom(O.RulerAtom, new Uint8Array(48))])]),
    holder(O.Styles, Array.from({ length: 9 }, () => atom(O.Style, concat([new Uint8Array(16), ...Array.from({ length: 6 }, () => character(24, 0)), ...Array.from({ length: 6 }, () => paragraph(0, 0))])))),
  ]),
  holder(O.List, [holder(O.MainMaster, [atom(O.SlideAtom, bytes('u4 u4', 0x80000000, 0)), page, scheme, shape(-3, look()), holder(O.Shapes, [6, 7, 8].map((kind) => shape(-3, atom(O.Placeholder, bytes('u1 u1 u2 u4', kind, 0, 0, kind)), look())))])], 11),
  holder(O.List, [holder(O.Slide, [
    atom(O.SlideAtom, bytes('u4 u4', 256, 0x80000000)), page, scheme,
    ...parts,
  ])], 10),
])]);
const presentation = withSlide(holder(O.Shapes, [
  shape(-2, look([48, bytes('i4', -30 * 16)]), text(4, words, [run(O.CharacterRun, 6, character(24, 0)), run(O.CharacterRun, 9, character(32, 1))], [run(O.ParagraphRun, 6, paragraph(0, 0)), run(O.ParagraphRun, 9, paragraph(1, 1))])),
  holder(O.Group, [holder(O.Shapes, [holder(O.Line, [atom(O.LineAtom, bytes('i4', 0, 100, 400, -100)), atom(O.Arrowheads, bytes('u1', 0, 1)), look()]), shape(0, look([12, bytes('u1', 1)]))])]),
]));
const drawn = (...shapes: readonly Uint8Array[]) => read(file(withSlide(holder(O.Shapes, shapes)))).slides[0]!.shapes;

test('shapes have their places, looks and texts', () => {
  const { width, height, slides, masterOrder } = read(file(presentation)), [first, group] = slides[0]!.shapes;
  expect([width, height, slides.length, masterOrder.length]).toEqual([720, 540, 1, 1]);
  expect(first).toMatchObject({
    type: 'shape', geometry: { preset: 'roundRect' }, frame: { x: 260, y: 220, width: 200, height: 50, rotation: 30 }, body: { anchor: 'center' },
    fill: { type: 'solid', color: { rgb: 'FF0000' } }, line: { width: 0.75, fill: { type: 'solid', color: { theme: 'accent1' } } },
  });
  expect(group).toMatchObject({ type: 'group', children: [{ geometry: { preset: 'line' }, frame: { x: 360, y: 257.5, width: 50, height: 25, flipV: true }, line: { tail: { type: 'triangle' } } }, { geometry: { preset: 'diamond' }, fill: { type: 'none' } }] });
});

// What each number means is as in PowerPoint's own picture of a slide with one of each.
test('fills: patterns, shades of one color and of two, a set of colors, what is behind', () => {
  const WHITE = bytes('u1', 0, 0, 0, 0), BLACK = bytes('u1', 0, 0, 0, 0xfe);
  const filled = (kind: number, first: number, amount = 0, shades = 0) => {
    const [found] = drawn(shape(-3, look([13, bytes('u1', kind)], [16, bytes('u1', first, 0, amount & 0xff, shades)], [24, kind === 4 ? WHITE : BLACK])));
    return found?.type === 'shape' ? found.fill : undefined;
  };
  expect(filled(4, 30)).toMatchObject({ type: 'pattern', preset: 'diagBrick', foreground: { rgb: 'FF0000' }, background: { theme: 'bg1' } });
  expect(filled(4, 99)).toMatchObject({ type: 'solid', color: { rgb: 'FF0000' } });
  expect(filled(5, 2, 7)).toMatchObject({ type: 'gradient', angle: 90, stops: [{ at: 0, color: { rgb: 'FF0000' } }, { at: 1, color: { changes: [['gamma', 0], ['shade', 0], ['invGamma', 0]] } }] });
  expect(filled(5, 1, -7)).toMatchObject({ type: 'gradient', angle: 0, stops: [{}, { color: { changes: [['gamma', 0], ['tint', 0], ['invGamma', 0]] } }] });
  expect(filled(5, 2, 0, 1)).toMatchObject({ stops: [{ color: { rgb: 'FF0000' } }, { color: { rgb: '000000' } }] });
  expect(filled(5, 2, 5, 2)).toMatchObject({ stops: [{ at: 0, color: { rgb: 'D6B19C' } }, { at: 0.3, color: { rgb: 'D49E6C' } }, { at: 0.7, color: { rgb: 'A65528' } }, { at: 1, color: { rgb: '663012' } }] });
  expect(drawn(shape(-3, look([13, bytes('u1', 2)])))).toMatchObject([{ backgroundFill: true }]);
});

test('shadows can be half transparent', () => {
  const shadowed = (kind: number) => drawn(shape(-3, look([28, bytes('u1', 0, kind, 255, 0, 0, 0xfe)], [36, bytes('i4 i4', 48, 48)]))).map((found) => (found.type === 'shape' ? found.effects?.outerShadow?.color : undefined));
  expect([shadowed(1), shadowed(2)]).toEqual([[{ rgb: 'FF0000' }], [{ rgb: 'FF0000', changes: [['alpha', 0.5]] }]]);
});

test('lines, arcs and freeforms are stored as they lie, the angle in their look is only for the record', () => {
  const turned = look([48, bytes('i4', -32 * 16)], [52, bytes('i4', 1)]), corners = bytes('i4', -400, 0, 400, 200);
  const [line, arc] = drawn(
    holder(O.Line, [atom(O.LineAtom, corners), atom(O.Arrowheads, bytes('u1', 3, 2)), turned]),
    holder(O.Arc, [atom(O.ArcAtom, concat([corners, bytes('i4 i4 i4 i4', 180 * 16, -90 * 16, 32 * 16, 0)])), turned]),
  );
  expect(line).toMatchObject({ frame: { x: 310, y: 270, width: 100, height: 25 }, line: { head: { type: 'diamond' }, tail: { type: 'oval' } } });
  expect(line?.frame).not.toHaveProperty('rotation');
  expect(line?.frame).not.toHaveProperty('flipH');
  expect(arc?.frame).toMatchObject({ rotation: 328 });
  expect(arc?.frame).not.toHaveProperty('flipH');
});

test('the box of a balloon has its tail in it', () => {
  const [up, down] = drawn(shape(13, look()), shape(13, look([52, bytes('i4', 2)])));
  expect([up?.frame, down?.frame]).toMatchObject([{ y: 220, height: 41.625 }, { y: 228.375, height: 41.625 }]);
});

test('pages say whether they show the date, the number, a header and the footer', () => {
  const shown = (...flags: readonly number[]) => {
    const { slides } = read(file(withSlide(holder(O.HeadersFooters, [atom(O.HeadersFootersAtom, bytes('u1', ...flags)), holder(O.String, [atom(O.RunData, latin('Us'))], 48)]), holder(O.Shapes, [shape(-3, look())]))));
    return slides[0]!.shapes.flatMap((found) => (found.type === 'shape' && found.placeholder ? [found.placeholder.type] : []));
  };
  expect(shown(0, 0, 0, 0, 0, 1, 0, 0)).toEqual(['slideNumber']);
  expect(shown(0, 0, 0, 0, 0, 0, 0, 1)).toEqual(['footer']);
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

// The numbers are those of files that PowerPoint 97 stored for both versions, and of three that PowerPoint 95 did.
const NONE_HEARD = -1;
const comes = (kind: number, effect: number, direction: number, order: number, { flags = 0, after = 0, pieces = 0 } = {}): Uint8Array =>
  atom(O.Build, bytes('i4', flags, kind, 0x07000000, effect, direction, after, pieces, order, NONE_HEARD), 42);
const goes = (effect: number, direction: number, speed: number): Uint8Array => atom(O.Transition, bytes('i4', effect, direction, speed, 0, 1, NONE_HEARD));

test('slides and shapes come in as they did', () => {
  const two = text(4, latin('One\rTwo '), [run(O.CharacterRun, 8, character(24, 0))], [run(O.ParagraphRun, 8, paragraph(0, 0))]);
  const line = holder(O.Line, [atom(O.LineAtom, bytes('i4', 0, 100, 400, -100)), look()]);
  const [slide] = read(file(withSlide(goes(9, 3, 1), holder(O.Shapes, [
    shape(-2, look(), two, comes(2, 12, 0, 2)),
    holder(O.Group, [comes(1, 10, 3, 1, { flags: 4 }), holder(O.List, [line, line], 15)]), // groups have their shapes in either list
    shape(0, look(), comes(0, 0, 0, 0)),
  ])))).slides;
  const [first, group, still] = slide!.shapes, effects: unknown[] = [];
  const find = (node: TimeNode): void => {
    if (node.preset) effects.push([node.preset.id, node.preset.subtype, node.nodeType, node.children?.[0]?.target]);
    node.children?.forEach(find);
  };
  find(slide!.timing!.root!);
  expect(slide!.transition).toEqual({ type: 'strips', options: { dir: 'rd' }, speed: 'medium' });
  expect(group).toMatchObject({ type: 'group', children: [{ geometry: { preset: 'line' } }, { geometry: { preset: 'line' } }] });
  expect(effects).toEqual([
    [22, 1, 'afterEffect', { shape: group!.id }], [2, 8, 'clickEffect', { shape: first!.id, paragraphs: [0, 0] }], [2, 8, 'clickEffect', { shape: first!.id, paragraphs: [1, 1] }],
  ]);
  expect(JSON.stringify(slide!.timing)).not.toContain(`"${still!.id}"`);
  expect(read(file(withSlide(goes(0, 2, 2)))).slides[0]!.transition).toBeUndefined();
});

test('embedded documents are found in the storage that is named', () => {
  const names = ['Object1', 'Chart', 'Some.Program.1', 'A chart'].map((name) => atom(O.String, latin(name)));
  const metafile = holder(O.Metafile, [holder(4037, [atom(O.MetafileAtom, bytes('i4', 8, 0, 0, 100, 100)), atom(O.MetafileData, bytes('u2 u2 u2 u4 u2 u4 u2', 1, 9, 0x300, 12, 0, 3, 0))])]);
  const embedded = shape(-3, look(), holder(O.ObjectOf, [holder(4053, [atom(O.PictureNumber, bytes('u4', 0))]), holder(O.Ole, [atom(O.OleAtom, bytes('i4', 1, 0, 0, 0, 5)), ...names])]));
  const stream = withPictures([metafile], holder(O.Shapes, [embedded]));
  const opened = (more: readonly (readonly [string, { readonly entries: readonly (readonly [string, Uint8Array])[] }])[], warnings: Warning[] = []) =>
    read(writeCfb({ entries: [['PowerPoint Document', stream], ...more] }), { onWarning: (warning) => warnings.push(warning) });
  const { slides, media } = opened([['Object1', { entries: [['CONTENTS', latin('inside')]] }]]), [object] = slides[0]!.shapes;
  expect(object).toMatchObject({ type: 'object', program: 'Some.Program.1', label: 'Chart' });
  expect(Buffer.from(media[(object as ObjectFrame).data!]!.data!).includes('inside')).toBe(true);
  const warnings: Warning[] = [], [picture] = opened([], warnings).slides[0]!.shapes;
  expect(picture?.type).toBe('picture');
  expect(warnings.map(({ message }) => message)).toEqual(['Some embedded documents are not in the file, only their pictures']);
});
