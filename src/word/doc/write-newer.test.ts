import { expect, test } from 'vitest';
import type { Shape } from '../../core/drawing/model.ts';
import { paragraph, richText } from '../../core/text/text.ts';
import type { InlineDrawing } from '../model.ts';
import { lessInsets } from './write-newer.ts';

const wordArt = (more: Partial<Shape> = {}): Shape => ({ type: 'shape', id: '1', frame: { x: 0, y: 0, width: 100, height: 50 }, body: { warp: { preset: 'textPlain' } }, text: richText([paragraph('A')]), ...more });
const anchor: InlineDrawing['anchor'] = { x: { relativeTo: 'page', offset: 10 }, y: { relativeTo: 'page', align: 'top' }, wrap: 'none' };

test('the box of old WordArt is that of the letters, in the same place', () => { // tdf125885_WordArt2.docx
  const { anchor: moved, drawing } = lessInsets({ type: 'drawing', drawing: wordArt(), anchor });
  expect(moved).toEqual({ ...anchor, x: { relativeTo: 'page', offset: expect.closeTo(17.2) } });
  expect(drawing).toMatchObject({ frame: { x: 0, y: 0, width: 85.6, height: 42.8 }, body: { insetLeft: 0, insetBottom: 0 } });
});

test('one that is turned moves with its middle', () => {
  const turned = wordArt({ frame: { x: 0, y: 0, width: 100, height: 50, rotation: 90 }, body: { warp: { preset: 'textPlain' }, insetLeft: 20, insetTop: 0, insetRight: 0, insetBottom: 0 } });
  const { anchor: moved } = lessInsets({ type: 'drawing', drawing: turned, anchor: { ...anchor, y: { relativeTo: 'page', offset: 30 } } });
  expect([moved!.x.offset, moved!.y.offset]).toEqual([20, 40]); // its middle was at 60, 55 and is 10 further down
});

test('it keeps its size in a line or if that is a share of the page, and what fills its shape or is no WordArt stays as it is', () => {
  const same: InlineDrawing[] = [{ type: 'drawing', drawing: wordArt() }, { type: 'drawing', drawing: wordArt(), anchor: { ...anchor!, height: { relativeTo: 'page', percent: 0.5 } } }, { type: 'drawing', drawing: wordArt({ body: { warp: { preset: 'textPlain' }, fromWordArt: true } }), anchor: anchor! }, { type: 'drawing', drawing: wordArt({ body: {} }), anchor: anchor! }];
  for (const embed of same) expect(lessInsets(embed)).toBe(embed);
});
