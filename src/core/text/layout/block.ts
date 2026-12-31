// Paragraphs one below the other in a box: the text of a shape, a cell, a text frame. With columns, vertical alignment
// and text that runs up or down. Word lays out its pages itself, for much more goes on there.
import type { Fonts } from '../../fonts/fonts.ts';
import { IDENTITY, invertMatrix, transformPoint, type Matrix, type Rect, type Scene, type Tag } from '../../paint/scene.ts';
import type { LayoutParagraph, Line, ParagraphLayout } from '../layout.ts';
import type { Spacing } from '../properties.ts';
import { settingOf } from './setting.ts';
import { caretAt, offsetAt, selectionRects, type Caret, type TextPoint } from './caret.ts';
import { fontExtent, isOnSlide } from './height.ts';
import { paintLines } from './paint.ts';
import { layoutParagraph } from './paragraph.ts';

export interface BlockParagraph {
  readonly paragraph: LayoutParagraph;
  readonly before?: Spacing;               // above the first paragraph only with `spaceAround`
  readonly after?: Spacing;                // and so below the last
}

export interface BlockOptions {
  readonly fonts: Fonts;
  readonly width: number;                  // of the box, whichever way the text runs
  readonly height?: number;                // absent: as high as the text; needed for alignment, columns and vertical text
  readonly align?: 'top' | 'center' | 'bottom' | 'justify'; // of the text in the height; for vertical text, across its lines
  readonly columns?: { readonly count: number; readonly gap: number; readonly rtl?: boolean };
  readonly spaceAround?: boolean;          // the space before the first paragraph and after the last counts as well
  // 'down' turns the text a quarter clockwise, 'up' the other way. In 'eastAsian' Chinese, Japanese and Korean letters
  // stay upright, in 'stacked' all do. `mongolian`: like 'down', but its lines go from left to right, as in 'stackedLtr'.
  readonly direction?: 'horizontal' | 'down' | 'up' | 'eastAsian' | 'stacked' | 'stackedLtr' | 'mongolian';
}

// Some lines of a paragraph that are together in one column.
export interface BlockPart {
  readonly index: number;                  // of the paragraph
  readonly start: number;                  // its offset in the text of the whole block, paragraph marks counted
  readonly layout: ParagraphLayout;
  readonly lines: readonly Line[];
  readonly x: number;                      // of the paragraph's origin: a line is at y + line.top
  readonly y: number;
}

export type BlockCaret = Rect & Pick<Caret, 'rtl'>;

export interface BlockLayout {
  readonly parts: readonly BlockPart[];
  readonly width: number;                  // what the text takes up in the box; may be more than there is
  readonly height: number;
  readonly transform?: Matrix;             // from the text to the box, if the text does not run across
}

export function layoutBlock(paragraphs: readonly BlockParagraph[], options: BlockOptions): BlockLayout {
  const { fonts, direction = 'horizontal', align = 'top', columns = { count: 1, gap: 0 }, spaceAround = false } = options;
  const turned = direction !== 'horizontal';
  // The box as the text sees it: along its lines, and across them.
  const along = turned ? options.height ?? Infinity : options.width, across = turned ? options.width : options.height ?? Infinity;
  const count = Math.max(1, columns.count), width = (along - columns.gap * (count - 1)) / count;
  const vertical = direction === 'eastAsian' ? direction : direction === 'stacked'
    || direction === 'stackedLtr' ? 'stacked' : undefined;

  const parts: BlockPart[] = [], leftOf = (column: number): number => (columns.rtl ? count - 1 - column : column) * (width + columns.gap);
  let column = 0, y = 0, start = 0, gap = 0, highest = 0, widest = 0;
  for (const [index, { paragraph, before, after }] of paragraphs.entries()) {
    const layout = layoutParagraph(paragraph, { fonts, width, ...(vertical && { vertical }) });
    const own = spaceOf(before, paragraph, fonts), onSlides = isOnSlide(paragraph.compatibility?.lineHeight); // where the last line ends with its letters
    if (parts.length ? y > 0 : spaceAround) y += Math.max(gap + own, 0);
    let lines: Line[] = [];
    const finish = (): void => {
      if (lines.length) parts.push({ index, start, layout, lines, x: leftOf(column), y: y - lines[0]!.top });
      if (lines.length) y += lines.at(-1)!.top + lines.at(-1)!.height - lines[0]!.top;
      highest = Math.max(highest, y - (onSlides ? lines.at(-1)?.added ?? 0 : 0));
      lines = [];
    };
    for (const line of layout.lines) {
      const bottom = y + line.top + line.height - (lines[0] ?? line).top;
      if (column < count - 1 && bottom > across + 0.01 && (y > 0 || lines.length)) { finish(); column++; y = 0; }
      lines.push(line);
    }
    finish();
    widest = Math.max(widest, leftOf(column) + layout.width);
    gap = spaceOf(after, paragraph, fonts);
    start += layout.lines.at(-1)!.end + 1;
  }
  if (spaceAround) highest = Math.max(highest, y + gap);

  const spare = across === Infinity ? 0 : across - highest;
  const shift = align === 'center' ? spare / 2 : align === 'bottom' ? spare : 0;
  let placed = shift ? parts.map((part) => ({ ...part, y: part.y + shift })) : parts;
  if (align === 'justify' && spare > 0) placed = spreadLines(parts, spare);
  if (direction === 'mongolian' || direction === 'stackedLtr')
    placed = reverseLines(placed, across === Infinity ? highest : across);
  const transform = turned ? turn(direction, options.width, options.height ?? widest) : undefined;
  return { parts: placed, width: turned ? highest : widest, height: turned ? widest : highest, ...(transform && { transform }) };
}

// Space around a paragraph in points. `lines` count the paragraph's own font, and 'auto' is what HTML has.
function spaceOf(space: Spacing | undefined, { mark, inlines, compatibility }: LayoutParagraph, fonts: Fonts): number {
  if (space === undefined || typeof space === 'number') return space ?? 0;
  if (space === 'auto') return 14;
  const { ascent, descent } = fontExtent(fonts.metrics(settingOf(inlines[0]?.style ?? mark).font), compatibility?.lineHeight);
  return space.lines * (ascent + descent);
}

const eachLine = (parts: readonly BlockPart[]): BlockPart[] =>
  parts.flatMap((part) => part.lines.map((line) => ({ ...part, lines: [line] })));

function spreadLines(parts: readonly BlockPart[], spare: number): BlockPart[] {
  const columns = new Map<number, { count: number; next: number }>();
  for (const { x, lines } of parts) {
    const column = columns.get(x);
    if (column) column.count += lines.length;
    else columns.set(x, { count: lines.length, next: 0 });
  }
  return parts.flatMap((part) => {
    const column = columns.get(part.x)!;
    return part.lines.map((line) => ({ ...part, lines: [line], y: part.y + (column.count > 1 ? spare * column.next++ / (column.count - 1) : 0) }));
  });
}

const reverseLines = (parts: readonly BlockPart[], across: number): BlockPart[] =>
  eachLine(parts).map((part) => ({ ...part, y: across - part.y - 2 * part.lines[0]!.top - part.lines[0]!.height }));

const turn = (direction: BlockOptions['direction'], width: number, height: number): Matrix =>
  direction === 'up' ? [0, -1, 1, 0, 0, height] : [0, 1, -1, 0, width, 0];

// `tagOf` says what a paragraph is for those who have it read to them.
export function paintBlock({ parts, transform }: BlockLayout, x = 0, y = 0, tagOf?: (part: BlockPart) => Tag): Scene {
  const scene = parts.flatMap((part): Scene => {
    const items = paintLines(part.layout, part.x + (transform ? 0 : x), part.y + (transform ? 0 : y), part.lines);
    return tagOf && items.length ? [{ type: 'group', items, tag: tagOf(part) }] : items;
  });
  if (!transform || !scene.length) return scene;
  const [a, b, c, d, e, f] = transform;
  return [{ type: 'group', items: scene, transform: [a, b, c, d, e + x, f + y] }];
}

// ---- offsets and places, in the box ----

const toBox = ({ transform = IDENTITY }: BlockLayout, { x, y, width, height }: Rect): Rect => {
  const [x1, y1] = transformPoint(transform, x, y), [x2, y2] = transformPoint(transform, x + width, y + height);
  return { x: Math.min(x1, x2), y: Math.min(y1, y2), width: Math.abs(x2 - x1), height: Math.abs(y2 - y1) };
};

// The last part that can contain the offset. Justification and left-to-right vertical text put each line in its own part.
function partAt(parts: readonly BlockPart[], offset: number): number {
  let low = 0, high = parts.length;
  while (low < high) {
    const middle = (low + high) >> 1, part = parts[middle]!;
    if (part.start + part.lines[0]!.start <= offset) low = middle + 1;
    else high = middle;
  }
  return low - 1;
}

// The caret as a thin rectangle: for text that runs down it lies flat.
export function blockCaretAt(block: BlockLayout, offset: number, fonts: Fonts, side: -1 | 1 = 1): BlockCaret | undefined {
  for (let i = partAt(block.parts, offset); i >= 0; i--) {
    const part = block.parts[i]!;
    const { layout, lines, start } = part;
    const own = Math.min(offset - start, layout.lines.at(-1)!.end), caret = caretAt(layout, own, fonts, side);
    if (lines.length !== layout.lines.length && !lines.includes(layout.lines[caret.line]!)) continue;
    return { ...toBox(block, { x: part.x + caret.x, y: part.y + caret.y, width: 0, height: caret.height }), rtl: caret.rtl };
  }
  return undefined;
}

export function blockOffsetAt(block: BlockLayout, x: number, y: number, fonts: Fonts): TextPoint {
  const [u, v] = block.transform ? transformPoint(invertMatrix(block.transform), x, y) : [x, y];
  let nearest: BlockPart | undefined, distance = Infinity, rightmost: number | undefined;
  for (const part of block.parts) {
    const top = part.y + part.lines[0]!.top, last = part.lines.at(-1)!, bottom = part.y + last.top + last.height;
    const column = part.x + Math.max(part.layout.width, 1);
    if (u > column && rightmost === undefined) rightmost = block.parts.reduce((right, other) => Math.max(right, other.x), part.x);
    const away = (v < top ? top - v : v > bottom ? v - bottom : 0)
      + 1000 * (u < part.x ? part.x - u : u > column && part.x < rightmost! ? u - column : 0);
    if (away < distance) { nearest = part; distance = away; }
    if (distance === 0) break;
  }
  if (!nearest) return { offset: 0, side: 1 };
  const { layout, lines, start } = nearest;
  const inside = Math.min(Math.max(v - nearest.y, lines[0]!.top), lines.at(-1)!.top + lines.at(-1)!.height - 0.001);
  const point = offsetAt(layout, u - nearest.x, inside, fonts);
  return { offset: start + point.offset, side: point.side };
}

export function blockSelectionRects(block: BlockLayout, from: number, to: number, fonts: Fonts): Rect[] {
  const rects: Rect[] = [];
  for (let i = Math.max(0, partAt(block.parts, from)); i < block.parts.length; i++) {
    const { layout, lines, start, x, y } = block.parts[i]!, first = lines[0]!, last = lines.at(-1)!;
    if (start + first.start >= to) break;
    const low = Math.max(from - start, first.start), high = Math.min(to - start, last === layout.lines.at(-1) ? Infinity : last.end);
    for (const rect of selectionRects(layout, low, high, fonts)) rects.push(toBox(block, { ...rect, x: rect.x + x, y: rect.y + y }));
  }
  return rects;
}
