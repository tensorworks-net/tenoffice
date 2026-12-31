// Between offsets in a paragraph and places in its layout, in text of both directions. An offset is between two
// characters, which may be far apart where the direction changes or a line ends; `side` says which of the two is meant,
// -1 the one before, 1 the one after. Places are relative to the paragraph's own top left, as its lines are.
import type { Fonts, TextOptions } from '../../fonts/fonts.ts';
import type { Font, Rect } from '../../paint/scene.ts';
import type { Fragment, Line, ParagraphLayout } from '../layout.ts';
import { letterCount } from './characters.ts';
import { beginningOf } from './joining.ts';
import { nextLetter } from './words.ts';

export interface TextPoint {
  readonly offset: number;
  readonly side: -1 | 1;
}
export interface Caret {
  readonly x: number;
  readonly y: number;
  readonly height: number;
  readonly rtl: boolean;                   // the text here runs right to left
  readonly line: number;                   // index of the line
}

// The line an offset is in. Where one line ends and the next begins, `side` decides.
export function lineAt(layout: ParagraphLayout, offset: number, side: -1 | 1 = 1): number {
  const { lines } = layout;
  let low = 0, high = lines.length - 1;
  while (low < high) {
    const middle = (low + high + 1) >> 1;
    if (lines[middle]!.start <= offset) low = middle;
    else high = middle - 1;
  }
  return side < 0 && low > 0 && lines[low]!.start === offset && !hasBreak(lines[low - 1]!) ? low - 1 : low;
}

// Whether the last character of a line is a break. A line may also end after an object that says so.
const hasBreak = ({ ends, fragments }: Line): boolean => ends !== undefined && fragments.some(({ kind }) => kind === 'break');

const isText = ({ kind, start, end }: Fragment): boolean => kind !== 'label' && end > start;

// Measured a word at a time, as the layout did: `Fonts` remembers words, and beginnings of lines are all different.
const WORDS = / +|[\u2e80-\u9fff\uac00-\ud7a3]|[^ \u2e80-\u9fff\uac00-\ud7a3]+/g;
function widthByWords(text: string, font: Font, options: TextOptions, fonts: Fonts): number {
  let width = 0, end = '';
  for (const [word] of text.matchAll(WORDS)) {
    width += fonts.width(word, font, options);
    const start = word[0]!;
    if (end && end <= '\u02ff' && start <= '\u02ff') width += fonts.width(end + start, font, options)
      - fonts.width(end, font, options) - fonts.width(start, font, options);
    end = word.at(-1)!;
  }
  return width;
}

// How far the first `count` characters of a fragment reach, in the direction it runs.
function advance(fragment: Fragment, count: number, fonts: Fonts): number {
  const { start, end, width, text, drawn = text, font, style, rtl, features, language = style.language, spacing = 0, wordSpacing = 0 } = fragment;
  if (count <= 0) return 0;
  if (count >= end - start) return width;
  if (!text || !font || fragment.parts || text.length !== end - start) return (width * count) / (end - start);
  const part = text.slice(0, count);
  if (fragment.upright) return (width * letterCount(part)) / letterCount(text);
  const own = widthByWords(beginningOf(drawn!, text, count), font,
    { ...(rtl && { rtl }), ...(features && { features }), ...(language && { language }) },
    fonts) * (style.scale ?? 1);
  return Math.min(width, own + (spacing ? spacing * letterCount(part) : 0)
    + (wordSpacing ? wordSpacing * (part.split(/[ \u00a0]/).length - 1) : 0));
}

const placeIn = (fragment: Fragment, offset: number, fonts: Fonts): number => {
  const reach = advance(fragment, offset - fragment.start, fonts);
  return fragment.rtl ? fragment.x + fragment.width - reach : fragment.x + reach;
};

export function caretAt(layout: ParagraphLayout, offset: number, fonts: Fonts, side: -1 | 1 = 1): Caret {
  const index = lineAt(layout, offset, side), line = layout.lines[index]!;
  const after = line.fragments.find((fragment) => isText(fragment) && fragment.start <= offset && offset < fragment.end);
  const before = line.fragments.find((fragment) => isText(fragment) && fragment.start < offset && offset <= fragment.end);
  const fragment = (side < 0 ? before ?? after : after ?? before);
  if (!fragment) return { x: line.x, y: line.top, height: line.height, rtl: layout.paragraph.rtl ?? false, line: index };
  return { x: placeIn(fragment, offset, fonts), y: line.top + fragment.y, height: fragment.height, rtl: fragment.rtl ?? false,
    line: index };
}

// The offset nearest to a place, which may be outside of the text.
export function offsetAt(layout: ParagraphLayout, x: number, y: number, fonts: Fonts): TextPoint {
  const { lines } = layout;
  // The lines are in reading order. In a Mongolian text box this takes us from the last row up to the first
  // before the whole box is turned on its side.
  let low = 0, high = lines.length - 1;
  const backwards = lines[0]!.top > lines[high]!.top;
  while (low < high) {
    const middle = (low + high) >> 1, line = lines[middle]!;
    if (backwards ? y < line.top : y >= line.top + line.height) low = middle + 1;
    else high = middle;
  }
  return offsetInLine(lines[low]!, x, fonts);
}

function offsetInLine(line: Line, x: number, fonts: Fonts): TextPoint {
  let nearest: Fragment | undefined, distance = Infinity;
  for (const fragment of line.fragments) {
    if (!isText(fragment) || fragment.kind === 'break') continue;
    const away = x < fragment.x ? fragment.x - x : x > fragment.x + fragment.width ? x - fragment.x - fragment.width : 0;
    // Of two that lie over each other, as punctuation of East Asia that moved closer does, the later one. But not spaces that
    // hang out of what is before a picture, over the text behind it.
    const isOver = away === 0 && distance === 0 && (fragment.hangs ? false : nearest!.hangs || fragment.x < nearest!.x + nearest!.width - 0.01);
    if (away < distance || isOver || (away === distance && nearest!.width === 0)) { nearest = fragment; distance = away; }
  }
  if (!nearest) return { offset: line.start, side: 1 };
  const { start, end, text, rtl } = nearest;
  const reach = rtl ? nearest.x + nearest.width - x : x - nearest.x;
  if (!Number.isInteger(start) || !Number.isInteger(end)) { // an object that is in several pieces
    const offset = Math.round((start + end) / 2);
    return { offset, side: offset > start ? -1 : 1 };
  }
  // The last edge that is not beyond the place, then the nearer of it and the next one.
  let low = 0, high = end - start;
  while (low < high) {
    const middle = (low + high + 1) >> 1;
    if (advance(nearest, middle, fonts) <= reach) low = middle;
    else high = middle - 1;
  }
  let from = 0, to = end - start;
  if (text?.length === end - start) for (to = nextLetter(text, 0); to <= low && to < text.length; to = nextLetter(text, to)) from = to;
  const passes = reach - advance(nearest, from, fonts) > advance(nearest, to, fonts) - reach;
  const offset = start + (passes ? to : from);
  return offset === end && end > start ? { offset, side: -1 } : { offset, side: offset === line.end ? -1 : 1 };
}

// What a selection covers, a rectangle for each stretch of a line, as high as the line. If it reaches over the
// paragraph's mark, a bit of room after the last line shows that.
export function selectionRects(layout: ParagraphLayout, from: number, to: number, fonts: Fonts): Rect[] {
  const rects: Rect[] = [];
  if (from >= to) return rects;
  // A long paragraph may be asked about once per page or column. Its offsets stay in reading order even in vertical text.
  const { lines } = layout;
  for (let index = from <= 0 ? 0 : lineAt(layout, from); index < lines.length; index++) {
    const line = lines[index]!, last = index === lines.length - 1;
    if (line.start >= to) break;
    if (line.end < from) continue;
    const spans: [number, number][] = [];
    let joined: Fragment | undefined;
    for (const fragment of line.fragments) {
      const start = Math.max(from, fragment.start), end = Math.min(to, fragment.end);
      if (!isText(fragment) || start >= end) continue;
      const a = placeIn(fragment, start, fonts), b = placeIn(fragment, end, fonts);
      // The room between scripts is of no fragment.
      const lead = joined && joined.end === fragment.start && !joined.rtl && !fragment.rtl
        && start === fragment.start ? joined.x + joined.width : a;
      if (a !== b) spans.push([Math.min(a, b, lead), Math.max(a, b)]);
      joined = end === fragment.end ? fragment : undefined;
    }
    if (last && to > line.end && from <= line.end) {
      const { x } = caretAt(layout, line.end, fonts, -1), size = (layout.paragraph.mark.size) / 3;
      spans.push(layout.paragraph.rtl ? [x - size, x] : [x, x + size]);
    }
    spans.sort((a, b) => a[0] - b[0]);
    let current: [number, number] | undefined;
    const add = (): void => { if (current) rects.push({ x: current[0], y: line.top, width: current[1] - current[0],
      height: line.height }); };
    for (const span of spans) {
      if (current && span[0] <= current[1] + 0.01) current[1] = Math.max(current[1], span[1]);
      else { add(); current = [...span]; }
    }
    add();
  }
  return rects;
}

// Where the caret goes with an arrow key if it follows what is seen: to the next letter on that side, whichever way the
// text runs, and at the end of a line on to the next one. Undefined at the end of the paragraph.
export function moveVisually(layout: ParagraphLayout, point: TextPoint, direction: 'left' | 'right',
  fonts: Fonts): TextPoint | undefined {
  const index = lineAt(layout, point.offset, point.side), { x } = caretAt(layout, point.offset, fonts, point.side);
  const step = direction === 'right' ? 1 : -1;
  const stops = stopsOf(layout.lines[index]!, fonts);
  const next = step > 0 ? stops.find((stop) => stop.x > x + 0.01) : stops.findLast((stop) => stop.x < x - 0.01);
  if (next) return next.point;
  const forward = (direction === 'right') !== (layout.paragraph.rtl ?? false);
  const line = layout.lines[index + (forward ? 1 : -1)];
  return line && (forward ? { offset: Math.ceil(line.start), side: 1 } : endOf(line));
}

// The last place of a line that the caret can be at: before the break it ends with, and before an object that goes on in the
// next line.
export function endOf(line: Line): TextPoint {
  return hasBreak(line) ? { offset: line.end - 1, side: 1 } : { offset: Math.floor(line.end), side: -1 };
}

function stopsOf(line: Line, fonts: Fonts): { readonly x: number; readonly point: TextPoint }[] {
  const stops: { x: number; point: TextPoint }[] = [];
  for (const fragment of line.fragments) {
    if (!isText(fragment) || fragment.kind === 'break' || fragment.width === 0) continue;
    const { start, end, text } = fragment;
    for (let at = 0; at < end - start; at = text && text.length === end - start ? nextLetter(text, at) : end - start) {
      stops.push({ x: placeIn(fragment, start + at, fonts), point: { offset: start + at, side: 1 } });
    }
    stops.push({ x: placeIn(fragment, end, fonts), point: { offset: end, side: -1 } });
  }
  return stops.filter(({ point }) => Number.isInteger(point.offset)).sort((a, b) => a.x - b.x);
}
