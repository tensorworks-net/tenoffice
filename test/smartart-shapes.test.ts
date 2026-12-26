// What is changed on the shapes that SmartArt is drawn as, and not on what it says, is still there after saving, in each of
// Office's formats: by a program that goes through all texts, or all shapes, of a document.
import { describe, expect, test } from 'vitest';
import { applyAll, get, type Op, type Path } from '../src/core/document/op.ts';
import { drawnShapes } from '../src/core/drawing/diagram-shapes.ts';
import { insertDiagram, removePoints, resetDiagram, selectPoints, setColors } from '../src/core/drawing/edit/diagram/index.ts';
import type { DiagramFrame, Drawing, Group, Shape } from '../src/core/drawing/model.ts';
import { embedded, paragraph, plainText, richText } from '../src/core/text/text.ts';
import { createSheet, createWorkbook } from '../src/sheets/create.ts';
import { xlsb } from '../src/sheets/xlsb/index.ts';
import { xlsx } from '../src/sheets/xlsx/index.ts';
import { createPresentation } from '../src/slides/create.ts';
import { pptx } from '../src/slides/pptx/index.ts';
import { createDocument } from '../src/word/create.ts';
import { docx } from '../src/word/docx/index.ts';
import type { InlineDrawing } from '../src/word/model.ts';

const list = { ...createDocument(), drawings: [] as Drawing[] }, points = ['One', 'Two', 'Three'].map((text) => ({ id: `{${text}}`, level: 0, text: richText(text) }));
const { drawings: [drawing], media } = applyAll(list, insertDiagram(list, ['drawings'], { x: 0, y: 0, width: 400, height: 200 }, { layout: 'process1' }, points).ops) as typeof list;

interface AnyFormat { read?(data: Uint8Array): unknown; write?(document: never): unknown }
const inWorkbook = { ...createWorkbook({ sheets: [createSheet('1', 'Sheet1', undefined, { drawings: [{ anchor: { from: { cell: 'B2', dx: 0, dy: 0 }, width: 400, height: 200 }, drawing: drawing! }] })] }), media };
const FORMATS: readonly (readonly [name: string, format: AnyFormat, path: Path, document: object])[] = [
  ['docx', docx, ['body', 'blocks', 0, 'content', 0, 'embed', 'drawing'], { ...createDocument(richText([paragraph([embedded({ type: 'drawing', drawing } as InlineDrawing)])])), media }],
  ['pptx', pptx, ['slides', 0, 'shapes', 0], { ...createPresentation(), slides: [{ ...createPresentation().slides[0]!, shapes: [drawing!] }], media }],
  ['xlsx', xlsx, ['sheets', 0, 'drawings', 0, 'drawing'], inWorkbook], ['xlsb', xlsb, ['sheets', 0, 'drawings', 0, 'drawing'], inWorkbook],
];
const saved = async (format: AnyFormat, document: unknown): Promise<object> => await format.read!(await format.write!(document as never) as Uint8Array) as object;
const shapesOf = (drawing: Drawing): Shape[] => ((drawing.type === 'group' ? drawing.children : drawnShapes(drawing as DiagramFrame)) ?? []) as Shape[];
const textsOf = (drawing: Drawing): string[] => shapesOf(drawing).flatMap(({ text }) => (text && plainText(text) ? [plainText(text)] : []));
const said = (drawing: Drawing): string[] => (drawing as DiagramFrame).content!.points.map(({ text }) => plainText(text));

describe.each(FORMATS)('%s', (_, format, path, made) => {
  const file = saved(format, made), at = async (...changes: ((shapes: Path, before: readonly Shape[]) => Op)[]): Promise<{ before: Shape[]; after: Drawing; document: object }> => {
    const start = await file, before = shapesOf(get(start, path) as Drawing), document = await saved(format, applyAll(start, changes.map((change) => change([...path, 'shapes'], before))));
    return { before, after: get(document, path) as Drawing, document };
  };
  // The shapes are a box for each point, and arrows between them.
  const box = (shapes: readonly Shape[], text: string): number => shapes.findIndex((shape) => shape.text && plainText(shape.text) === text);

  test('a text', async () => {
    const { after, before } = await at((shapes, all) => ({ path: [...shapes, box(all, 'Two'), 'text'], delta: [{ retain: 1 }, { insert: 'hree and t', props: { bold: true } }] } as Op));
    expect([after.type, said(after), textsOf(after)]).toEqual(['diagram', ['One', 'Three and two', 'Three'], ['One', 'Three and two', 'Three']]);
    const { id, frame } = before[box(before, 'Two')]!, shape = shapesOf(after)[box(before, 'Two')]!;
    expect([shape.id.split('/')[1], shape.frame]).toEqual([id.split('/')[1], frame]);
  });

  test('a text on an arrow, which is in no outline, stays there when the diagram is laid out anew', async () => {
    const { after, document } = await at((shapes) => ({ path: [...shapes, 1, 'text'], set: richText('so') } as Op));
    expect([after.type, said(after), textsOf(after)]).toEqual(['diagram', ['One', 'Two', 'Three'], ['One', 'so', 'Two', 'Three']]);
    const changed = applyAll(document, [{ path: [...path, 'content', 'points', 2, 'text'], delta: [{ insert: 'And t' }, { delete: 1 }] } as Op]);
    expect(textsOf(get(await saved(format, changed), path) as Drawing)).toEqual(['One', 'so', 'Two', 'And three']);
  });

  test('a text, though the file that the shapes are from is not there', async () => {
    const { after } = await at((shapes, all) => ({ path: [...shapes, box(all, 'Two'), 'text'], delta: [{ insert: 'Not t' }, { delete: 1 }] } as Op), (shapes) => ({ path: [...shapes.slice(0, -1), 'parts', 'drawing'], set: undefined }));
    expect([after.type, textsOf(after)]).toEqual(['group', ['One', 'Not two', 'Three']]);
  });

  test('a size of letters, which is said to be chosen, or PowerPoint would find one that fits', async () => {
    const { after, document } = await at((shapes, all) => ({ path: [...shapes, box(all, 'Two'), 'text'], delta: [{ retain: 3, props: { size: 9 } }] } as Op));
    const data = new TextDecoder().decode((document as { media: Record<string, { data: Uint8Array }> }).media[(after as DiagramFrame).parts.data!]!.data);
    expect(data.match(/<dgm:pt [^>]*><dgm:prSet[^>]*custT="1"[^>]*>/g)).toEqual([expect.stringContaining('{Two}')]);
  });

  test('how its text stands, which stays when the diagram is laid out anew', async () => {
    const { document } = await at((shapes, all) => ({ path: [...shapes, box(all, 'Two'), 'body', 'anchor'], set: 'bottom' } as Op)), anchors = (one: Drawing): unknown[] => shapesOf(one).filter(({ text }) => text && plainText(text)).map(({ body }) => body?.anchor);
    expect(anchors(get(document, path) as Drawing)).toEqual(['center', 'bottom', 'center']);
    const changed = applyAll(document, [{ path: [...path, 'content', 'points', 2, 'text'], delta: [{ insert: 'And t' }, { delete: 1 }] } as Op]);
    expect(anchors(get(await saved(format, changed), path) as Drawing)).toEqual(['center', 'bottom', 'center']);
  });

  test('a look, which stays when the diagram is laid out anew', async () => {
    const { after, document, before } = await at((shapes, all) => ({ path: [...shapes, box(all, 'Two'), 'fill'], set: { type: 'solid', color: { rgb: 'FF0000' } } } as Op));
    expect([after.type, shapesOf(after)[box(before, 'Two')]!.fill]).toEqual(['diagram', { type: 'solid', color: { rgb: 'FF0000' } }]);
    const less = get(await saved(format, applyAll(document, removePoints(document, selectPoints(path, 0)).ops)), path) as Drawing, shapes = shapesOf(less);
    expect([textsOf(less), shapes[box(shapes, 'Two')]!.fill]).toEqual([['Two', 'Three'], { type: 'solid', color: { rgb: 'FF0000' } }]);
  });

  test('a place and a size, which stay when it is laid out anew', async () => {
    const { after, document, before } = await at((shapes, all) => {
      const { frame } = all[box(all, 'Three')]!;
      return { path: [...shapes, box(all, 'Three'), 'frame'], set: { ...frame, y: frame!.y + 30, height: frame!.height / 2, rotation: 10 } } as Op;
    });
    const { frame: old } = before[box(before, 'Three')]!, { frame } = shapesOf(after)[box(before, 'Three')]!;
    expect([after.type, frame]).toMatchObject(['diagram', { rotation: 10 }]);
    expect([frame!.y - old!.y, frame!.height / old!.height]).toEqual([expect.closeTo(30, 1), expect.closeTo(0.5, 2)]);
    const changed = applyAll(document, [{ path: [...path, 'content', 'points', 0, 'text'], delta: [{ insert: 'N' }] } as Op]), again = shapesOf(get(await saved(format, changed), path) as Drawing), { frame: anew } = again[box(again, 'Three')]!;
    expect([anew!.y - frame!.y, anew!.height - frame!.height, anew!.rotation]).toEqual([expect.closeTo(0, 0), expect.closeTo(0, 0), 10]);
  });

  test('a shape that is gone: the others are ordinary shapes then', async () => {
    const { after } = await at((shapes, all) => ({ path: shapes, at: box(all, 'Two'), remove: 1, insert: [] }));
    expect([after.type, textsOf(after)]).toEqual(['group', ['One', 'Three']]);
    expect((after as Group).children).toHaveLength(4);
  });

  test('a description, and what SmartArt has no words for', async () => {
    const { after, before } = await at((shapes, all) => ({ path: [...shapes, box(all, 'One'), 'description'], set: 'The first' } as Op));
    expect([after.type, shapesOf(after)[box(before, 'One')]!.description]).toEqual(['diagram', 'The first']);
    const { after: hidden } = await at((shapes, all) => ({ path: [...shapes, box(all, 'One'), 'hidden'], set: true } as Op));
    expect([hidden.type, shapesOf(hidden)[box(before, 'One')]!.hidden]).toEqual(['group', true]);
  });

  test('what is typed into a point and into its shape at once', async () => {
    const { after } = await at((shapes, all) => ({ path: [...shapes, box(all, 'Two'), 'text'], delta: [{ insert: 'A' }] } as Op), () => ({ path: [...path, 'content', 'points', 1, 'text'], delta: [{ retain: 3 }, { insert: 'B' }] } as Op));
    expect([after.type, said(after), textsOf(after)]).toEqual(['diagram', ['One', 'ATwoB', 'Three'], ['One', 'ATwoB', 'Three']]);
  });

  test('other colors are no change to its shapes', async () => {
    const start = await file, document = await saved(format, applyAll(start, setColors(start, { diagram: { path }, points: [] }, 'accent2_1').ops)), { content } = get(document, path) as DiagramFrame;
    expect(content!.points.map(({ look }) => look)).toEqual([undefined, undefined, undefined]);
  });

  test('when all is reset, the shapes are as they were at first', async () => {
    const start = await file, one = selectPoints(path, 0), looks = (document: unknown) => shapesOf(get(document, path) as Drawing).map(({ fill, style, frame }) => [fill, style?.font, frame]);
    const red = await saved(format, applyAll(start, [{ path: [...path, 'shapes', 0, 'fill'], set: { type: 'solid', color: { rgb: 'FF0000' } } } as Op]));
    expect(looks(red)).not.toEqual(looks(start));
    expect(looks(await saved(format, applyAll(red, resetDiagram(red, one).ops)))).toEqual(looks(start));
  });

  test('nothing is touched if nothing was changed', async () => {
    const start = await file, { after } = await at();
    expect((after as DiagramFrame).content).toEqual((get(start, path) as DiagramFrame).content);
    expect(Object.keys((await saved(format, start) as { media: object }).media)).toEqual(Object.keys((start as { media: object }).media));
  });
});
