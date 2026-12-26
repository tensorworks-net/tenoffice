import { expect, test } from 'vitest';
import { applyAll } from '../../../core/document/op.ts';
import type { Drawing, Shape } from '../../../core/drawing/model.ts';
import { clipOf, withDrawings, DRAWINGS_TYPE } from '../../../core/edit/clipboard.ts';
import { readDrawings } from '../../../core/edit/clipboard-read.ts';
import { embedded, paragraph, richText, run } from '../../../core/text/text.ts';
import type { InlineDrawing, WordDocument } from '../../model.ts';
import { validate } from '../check.ts';
import { insertDrawing } from '../drawings.ts';
import { toggleList } from '../lists.ts';
import { at, document } from '../testing.ts';
import { selectOf } from '../../../core/text/edit/index.ts';
import { drawingsClip, pasteDrawings } from './drawings.ts';

const frame = { x: 0, y: 0, width: 100, height: 50 }, box = (more: Partial<Shape> = {}): Shape => ({ type: 'shape', id: '7', frame, geometry: { preset: 'rect' }, ...more });
const styles = { Normal: { type: 'paragraph', name: 'Normal', default: true, character: { size: 11 }, paragraph: { spaceAfter: 8 } }, Big: { type: 'paragraph', name: 'Big', basedOn: 'Normal', character: { size: 30, bold: true } } } as const;
const start = document([paragraph('ab')], { styles });
const drawingsIn = ({ body }: WordDocument): InlineDrawing[] => body.blocks.flatMap((block) => ('content' in block ? (block.content as readonly { readonly embed?: InlineDrawing }[]).flatMap(({ embed }) => (embed?.type === 'drawing' ? [embed] : [])) : []));
function pasted(...drawings: Drawing[]) {
  const edit = pasteDrawings(start, at(start, 'a|b'), clipOf(drawings, { 'a.png': { type: 'image/png', data: new Uint8Array([1]) } })), after = applyAll(start, edit.ops);
  expect(validate(after)).toEqual([]);
  return { after, drawings: drawingsIn(after) };
}
const clipFrom = (document: WordDocument) => drawingsClip(document, { drawings: [{ path: ['body', 1, 'drawing'] }] }, () => [30, 40])!;

test('what a shape says by the styles and lists of its document it says itself elsewhere', () => {
  const made = applyAll(start, insertDrawing(start, at(start, 'a|b'), box({ text: richText([paragraph('one', { style: 'Big' }), paragraph([run('two', { italic: true }), run('gone', { hidden: true })])]) })).ops);
  const listed = applyAll(made, toggleList(made, selectOf({ path: ['body', 1, 'drawing', 'text'], from: 4, to: 7 }), 'bullet').ops), clip = clipFrom(listed), [shape] = clip.drawings as [Shape];
  expect(shape).toMatchObject({ frame: { x: 30, y: 40, width: 100 }, listStyle: { base: { character: { size: 30 } } } });
  expect(shape.text!.blocks).toMatchObject([
    { props: { spaceAfter: 8 }, content: [{ text: 'one', props: { size: 30, bold: true } }] }, { props: { bullet: { type: 'character' } }, content: [{ text: 'two', props: { size: 11, italic: true } }] },
  ]);
  expect(JSON.stringify(shape)).not.toMatch(/"(?:style|list)":"|gone/);
  expect(readDrawings(withDrawings({}, clip)[DRAWINGS_TYPE]!)).toEqual(clip);
});

test('one drawing stands in the line, and several lie as they lay beside each other', () => {
  expect(pasted(box({ frame: { ...frame, x: 300, y: 200 } })).drawings).toMatchObject([{ drawing: { frame: { x: 0, y: 0, width: 100, height: 50 } } }]);
  const { drawings } = pasted(box({ frame: { ...frame, x: 300, y: 200 } }), { ...box(), id: '8', frame: { ...frame, x: 330, y: 190 } });
  expect(drawings.map(({ anchor }) => [anchor?.x.offset, anchor?.y.offset]).toSorted()).toEqual([[0, 10], [30, 0]]);
});

test('a picture comes with its file and is no wider than there is room', () => {
  const { after, drawings: [made] } = pasted({ type: 'picture', id: '1', frame: { x: 0, y: 0, width: 2000, height: 1000 }, image: { type: 'image', media: 'a.png' } }), { frame: size, image } = made!.drawing as Extract<Drawing, { type: 'picture' }>;
  expect(size!.width).toBeLessThan(600);
  expect(size!.width / size!.height).toBeCloseTo(2);
  expect(after.media[image.media!]?.type).toBe('image/png');
});

test('text of a slide keeps its size, and its bullets are a list of the document', () => {
  const text = richText([paragraph('title'), paragraph('one', { bullet: { type: 'character', text: '•' } }), paragraph('deeper', { level: 1, bullet: { type: 'character', text: '•' } }),
    paragraph([embedded({ type: 'field', field: 'slidenum', text: '4' } as never)])]);
  const { drawings: [made] } = pasted(box({ text, listStyle: { base: {}, levels: [{ character: { size: 28 } }, { character: { size: 24 } }] } })), { blocks } = (made!.drawing as Shape).text!;
  expect(blocks).toMatchObject([
    { props: { spaceAfter: 0 }, content: [{ text: 'title', props: { size: 28 } }] }, { props: { list: { level: 0 } }, content: [{ props: { size: 28 } }] },
    { props: { list: { level: 1 } }, content: [{ props: { size: 24 } }] }, { content: [{ text: '4' }] },
  ]);
  expect(JSON.stringify(blocks)).not.toContain('bullet');
});
