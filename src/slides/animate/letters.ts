// The paragraphs, words and letters of a text by themselves: where each is and what it looks like. They are the same in
// every frame of an animation, and so are made once.
import type { TextBody } from '../../core/drawing/model.ts';
import { paintText, type TextLayout } from '../../core/drawing/paint/text.ts';
import { NOWHERE, transformRect, union } from '../../core/paint/bounds.ts';
import { rectPath, type Rect, type Scene } from '../../core/paint/scene.ts';
import { blockSelectionRects } from '../../core/text/layout.ts';
import { blockStarts, inlineLength, isParagraph, type Inline, type RichText } from '../../core/text/text.ts';
import type { SlideEnvironment } from '../layout/environment.ts';
import { remember } from '../resolve/remember.ts';

export interface Piece { readonly text: string; readonly from: number; readonly to: number } // by offsets in the text it is of
const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
const textOf = (inlines: readonly Inline[]): string => inlines.map((inline) => inline.text ?? '\ufffc'.repeat(inlineLength(inline))).join('');

// Spaces do not count as letters, and stay with the word before them.
export function piecesIn(text: RichText, by: 'word' | 'letter', first = 0, last = Infinity): Piece[] {
  const starts = blockStarts(text);
  return text.blocks.flatMap((block, index) => {
    if (!isParagraph(block) || index < first || index > last) return [];
    const words = textOf(block.content), start = starts[index]!;
    const pieces = by === 'word' ? Array.from(words.matchAll(/\S+\s*/g), ({ index: at, 0: segment }) => ({ at, segment }))
      : Array.from(segmenter.segment(words), ({ index: at, segment }) => ({ at, segment })).filter(({ segment }) => segment.trim());
    return pieces.map(({ at, segment }) => ({ text: segment.trimEnd(), from: start + at, to: start + at + segment.length }));
  });
}

interface Letters { readonly scene: Scene; readonly bullet: Scene } // the bullet comes and goes with the first of them

const known = remember((_layout: TextLayout, _environment: SlideEnvironment) => new Map<string, unknown>());
function once<T>(layout: TextLayout, environment: SlideEnvironment, key: string, make: () => T): T {
  const all = known(layout, environment);
  if (!all.has(key)) all.set(key, make());
  return all.get(key) as T;
}

export const paragraphBox = (layout: TextLayout, index: number, environment: SlideEnvironment): Rect => once(layout, environment, `box ${index}`, () => {
  const lines = layout.block.parts.filter((part) => part.index === index).flatMap(({ lines, x, y }) => lines.map((line): Rect => {
    const left = Math.min(...line.fragments.map((fragment) => fragment.x)), right = Math.max(...line.fragments.map((fragment) => fragment.x + fragment.width));
    return left <= right ? { x: x + left, y: y + line.top, width: right - left, height: line.height } : NOWHERE;
  }));
  return transformRect(layout.matrix, lines.reduce(union, NOWHERE));
});

// `body` is always the one that the layout was made with.
export const paragraphScene = (layout: TextLayout, index: number, body: TextBody | undefined, environment: SlideEnvironment): Scene => once(layout, environment, `paragraph ${index}`, () => {
  const parts = layout.block.parts.filter((part) => part.index === index);
  return parts.length ? paintText({ ...layout, block: { ...layout.block, parts } }, body, environment) : [];
});

const lettersRects = (layout: TextLayout, from: number, to: number, { fonts }: SlideEnvironment): Rect[] => blockSelectionRects(layout.block, from, to, fonts);
export const lettersBox = (layout: TextLayout, [from, to]: readonly [number, number], environment: SlideEnvironment): Rect =>
  once(layout, environment, `box ${from} ${to}`, () => transformRect(layout.matrix, lettersRects(layout, from, to, environment).reduce(union, NOWHERE)));

// All that says how letters are drawn but for where they are. Nothing for those that have a bullet with them.
export type LettersLook = readonly object[];
export const lettersLook = (layout: TextLayout, [from, to]: readonly [number, number], environment: SlideEnvironment): LettersLook => once(layout, environment, `look ${from} ${to}`, () => {
  if (lettersScene(layout, [from, to], environment).bullet.length) return [];
  return layout.block.parts.flatMap(({ start, lines }) => lines.flatMap(({ fragments }) => fragments.filter((one) => start + one.start < to && start + one.end > from)
    .map(({ kind, style, font, language, rtl, spacing, features, upright }) => ({ kind, style, font, language, rtl, spacing, features, upright }))));
});

// The lines that the letters stand in, cut off around them. Some letters reach over their own room. All letters of a line share
// the scene of it, so that shadows and the like, which take long to paint, are painted once for all of them.
export const lettersScene = (layout: TextLayout, [from, to]: readonly [number, number], environment: SlideEnvironment): Letters => once(layout, environment, `letters ${from} ${to}`, () => {
  const parts = layout.block.parts.flatMap((part) => {
    const lines = part.lines.filter((line) => part.start + line.start < to && part.start + line.end >= from);
    return lines.length ? [{ ...part, lines }] : [];
  });
  const paint = (labels: boolean): Scene => once(layout, environment, `lines ${labels} ${parts.flatMap(({ start, lines }) => lines.map((line) => start + line.start)).join(' ')}`, () => {
    const own = parts.map((part) => ({ ...part, lines: part.lines.map((line) => ({ ...line, fragments: line.fragments.filter(({ kind }) => (kind === 'label') === labels) })) }));
    return paintText({ ...layout, matrix: [1, 0, 0, 1, 0, 0], block: { ...layout.block, parts: own } }, undefined, environment);
  });
  const clip = lettersRects(layout, from, to, environment).flatMap((rect) => rectPath({ ...rect, y: rect.y - rect.height / 4, height: rect.height * 1.5 })), bullet = paint(true);
  return {
    bullet: bullet.length ? [{ type: 'group', items: bullet, transform: layout.matrix }] : [],
    scene: clip.length ? [{ type: 'group', items: paint(false), transform: layout.matrix, clip }] : [],
  };
});
