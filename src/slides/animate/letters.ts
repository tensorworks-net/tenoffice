// The paragraphs, words and letters of a text by themselves: where each is and what it looks like. They are the same in
// every frame of an animation, and so are made once.
import type { TextBody } from '../../core/drawing/model.ts';
import { paintText, type TextLayout } from '../../core/drawing/paint/text.ts';
import { NOWHERE, transformRect, union } from '../../core/paint/bounds.ts';
import { rectPath, type Rect, type Scene } from '../../core/paint/scene.ts';
import { blockSelectionRects } from '../../core/text/layout.ts';
import type { SlideEnvironment } from '../layout/environment.ts';
import { remember } from '../resolve/remember.ts';

interface Paragraph { readonly box: Rect; readonly scene: Scene }
interface Letters extends Paragraph { readonly bullet: Scene } // which comes and goes with the first of them

const made = remember((_layout: TextLayout, _environment: SlideEnvironment) => ({ paragraphs: new Map<number, Paragraph>(), letters: new Map<string, Letters>() }));
function once<K, T>(known: Map<K, T>, key: K, make: () => T): T {
  let one = known.get(key);
  if (one === undefined) known.set(key, one = make());
  return one;
}

export const paragraphIn = (layout: TextLayout, index: number, body: TextBody | undefined, environment: SlideEnvironment): Paragraph => once(made(layout, environment).paragraphs, index, () => {
  const parts = layout.block.parts.filter((part) => part.index === index);
  const lines = parts.flatMap(({ lines, x, y }) => lines.map((line): Rect => {
    const left = Math.min(...line.fragments.map((fragment) => fragment.x)), right = Math.max(...line.fragments.map((fragment) => fragment.x + fragment.width));
    return left <= right ? { x: x + left, y: y + line.top, width: right - left, height: line.height } : NOWHERE;
  }));
  return { box: transformRect(layout.matrix, lines.reduce(union, NOWHERE)), scene: parts.length ? paintText({ ...layout, block: { ...layout.block, parts } }, body, environment) : [] };
});

// The lines that the letters stand in, cut off around them. Some letters reach over their own room.
export const lettersIn = (layout: TextLayout, from: number, to: number, environment: SlideEnvironment): Letters => once(made(layout, environment).letters, `${from} ${to}`, () => {
  const parts = layout.block.parts.flatMap((part) => {
    const lines = part.lines.filter((line) => part.start + line.start < to && part.start + line.end >= from);
    return lines.length ? [{ ...part, lines }] : [];
  });
  const paint = (labels: boolean): Scene => {
    const own = parts.map((part) => ({ ...part, lines: part.lines.map((line) => ({ ...line, fragments: line.fragments.filter(({ kind }) => (kind === 'label') === labels) })) }));
    return paintText({ ...layout, matrix: [1, 0, 0, 1, 0, 0], block: { ...layout.block, parts: own } }, undefined, environment);
  };
  const rects = blockSelectionRects(layout.block, from, to, environment.fonts), bullet = paint(true);
  const clip = rects.flatMap((rect) => rectPath({ ...rect, y: rect.y - rect.height / 4, height: rect.height * 1.5 }));
  return {
    box: transformRect(layout.matrix, rects.reduce(union, NOWHERE)),
    bullet: bullet.length ? [{ type: 'group', items: bullet, transform: layout.matrix }] : [],
    scene: clip.length ? [{ type: 'group', items: paint(false), transform: layout.matrix, clip }] : [],
  };
});
