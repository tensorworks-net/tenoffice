import { expect, test } from 'vitest';
import { applyAll, get } from '../../core/document/op.ts';
import { nextDrawing } from '../../core/drawing/edit/index.ts';
import type { Drawing } from '../../core/drawing/model.ts';
import { embedded, paragraph, run } from '../../core/text/text.ts';
import { drawingPaths } from '../edit/drawings.ts';
import { drawingsOn } from '../layout/index.ts';
import { transformPoint } from '../../core/paint/scene.ts';
import { lay, wordDocument } from '../layout/testing.ts';
import type { Anchor, AnchorPosition, InlineDrawing } from '../model.ts';
import { nudgeDrawing } from './drawings.ts';

const box = (id: string, more: object = {}): Drawing => ({ type: 'shape', id, frame: { x: 0, y: 0, width: 20, height: 20 }, ...more }) as Drawing;
const anchor = (x: Partial<AnchorPosition>): Anchor => ({ x: { relativeTo: 'column', ...x }, y: { relativeTo: 'paragraph', offset: 5 }, wrap: 'none' });
const holding = (...drawings: (readonly [Drawing, Anchor?])[]) => lay(wordDocument([paragraph([run('ab'), ...drawings.map(([drawing, anchor]) => embedded({ type: 'drawing', drawing, ...(anchor && { anchor }) } as InlineDrawing))])]));
const first = { drawings: [{ path: ['body', 2, 'drawing'] }] };
const left = (layout: ReturnType<typeof lay>): number | undefined => [...drawingsOn(layout, 0)].map(({ matrix }) => transformPoint(matrix, 0, 0)[0])[0];

test('Tab goes through the drawings in the text', () => {
  const { document } = holding([box('1')], [box('2', { hidden: true })], [box('3'), anchor({ offset: 0 })]), all = drawingPaths(document);
  expect(all).toEqual([['body', 2, 'drawing'], ['body', 4, 'drawing']]);
  expect(nextDrawing(document, first, all)).toEqual({ drawings: [{ path: all[1] }] });
});

test('one that floats is moved by the keys, also from where it was put by its alignment', () => {
  for (const [how, wanted] of [[{ offset: 10 }, { relativeTo: 'column', offset: 16 }], [{ align: 'center' }, { relativeTo: 'page', offset: 56 }]] as const) {
    const layout = holding([box('1'), anchor(how)]), { document } = layout, after = applyAll(document, nudgeDrawing(layout, first, 'right').ops);
    expect((get(after, ['body', 2]) as InlineDrawing).anchor).toMatchObject({ x: wanted, y: { relativeTo: 'paragraph', offset: 5 } });
    expect(left(layout.update(after))! - left(layout)!).toBeCloseTo(6);
  }
});

test('one that stands in the line stays, and one in a group is moved in that', () => {
  const inline = holding([box('1')]);
  expect(nudgeDrawing(inline, first, 'right').ops).toEqual([]);
  const group = { type: 'group', id: '1', frame: { x: 0, y: 0, width: 40, height: 20 }, inner: { x: 0, y: 0, width: 40, height: 20 }, children: [box('2'), box('3', { frame: { x: 20, y: 0, width: 20, height: 20 } })] } as Drawing;
  const layout = holding([group, anchor({ offset: 10 })]), child = { drawings: [{ path: ['body', 2, 'drawing', 'children', 1] }] };
  const after = applyAll(layout.document, nudgeDrawing(layout, child, 'right').ops);
  expect((get(after, ['body', 2, 'drawing']) as Drawing).frame).toMatchObject({ width: 46 });
});
