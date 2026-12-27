// Where something that floats goes: from what its anchor says to a place on the page.
import type { Matrix, Rect } from '../../core/paint/scene.ts';
import type { Anchor, AnchorPosition, InlineDrawing, SectionProps } from '../model.ts';
import { turnedRect } from './turn.ts';

// What positions can be relative to, all in the same coordinates. In a table's cell, page and margin are the cell's.
export interface Surroundings {
  readonly page: Rect;
  readonly margin: Rect;
  readonly column: Rect;
  readonly paragraph: Rect;                // without a height where the documents come from Word, which aligns with the top of it
  readonly line?: Rect;                    // the one the anchor stands in,
  readonly character?: number;             // and where in it
  readonly mirrored?: boolean;             // the inside is on the right, as on the left page of a book
  readonly headers?: Pick<SectionProps, 'headerDistance' | 'footerDistance'>; // on this page
  readonly endless?: boolean;              // there is no page: what is placed on one goes where its anchor is, and stays inside
  readonly paper?: Pick<SectionProps, 'width' | 'height' | 'marginTop' | 'marginBottom' | 'marginLeft' | 'marginRight'>; // what it would be, by the last section
}

// The same seen from where `matrix` leads.
export function turnedSurroundings({ page, margin, column, paragraph, line, character, ...more }: Surroundings, matrix: Matrix): Surroundings {
  const seen = (box: Rect): Rect => turnedRect(matrix, box), at = line && seen({ ...line, x: character ?? line.x, width: 0 });
  return { ...more, page: seen(page), margin: seen(margin), column: seen(column), paragraph: seen(paragraph), ...(at && { line: at, character: at.x }) };
}

type Stretch = readonly [start: number, length: number];
type Relation = AnchorPosition['relativeTo'];

const across = (box: Rect): Stretch => [box.x, box.width];
const down = (box: Rect): Stretch => [box.y, box.height];
const right = (box: Rect) => box.x + box.width, bottom = (box: Rect) => box.y + box.height;

const leftMargin = ({ page, margin }: Surroundings): Stretch => [page.x, margin.x - page.x];
const rightMargin = ({ page, margin }: Surroundings): Stretch => [right(margin), right(page) - right(margin)];
const topMargin = ({ page, margin }: Surroundings): Stretch => [page.y, margin.y - page.y];
const bottomMargin = ({ page, margin }: Surroundings): Stretch => [bottom(margin), bottom(page) - bottom(margin)];

const HORIZONTAL: Readonly<Record<Relation, (at: Surroundings) => Stretch>> = {
  page: (at) => across(at.page), margin: (at) => across(at.margin), column: (at) => across(at.column),
  paragraph: (at) => across(at.column), line: (at) => across(at.column),
  character: (at) => [at.character ?? at.paragraph.x, 0],
  leftMargin, rightMargin, topMargin: leftMargin, bottomMargin: rightMargin,
  insideMargin: (at) => (at.mirrored ? rightMargin(at) : leftMargin(at)),
  outsideMargin: (at) => (at.mirrored ? leftMargin(at) : rightMargin(at)),
};
const VERTICAL: Readonly<Record<Relation, (at: Surroundings) => Stretch>> = {
  page: (at) => down(at.page), margin: (at) => down(at.margin), column: (at) => down(at.margin),
  paragraph: (at) => down(at.paragraph),
  line: (at) => (at.line ? down(at.line) : [at.paragraph.y, 0]), character: (at) => (at.line ? down(at.line) : [at.paragraph.y, 0]),
  topMargin, bottomMargin, leftMargin: topMargin, rightMargin: bottomMargin,
  insideMargin: (at) => (at.mirrored ? bottomMargin(at) : topMargin(at)),
  outsideMargin: (at) => (at.mirrored ? topMargin(at) : bottomMargin(at)),
};

// How much of the free room (0–1) is before the object.
const SHARE: Readonly<Record<NonNullable<AnchorPosition['align']>, number>> = { left: 0, top: 0, inside: 0, center: 0.5, right: 1,
  bottom: 1, outside: 1 };

// Of heights the inside is the top, and on a left page the bottom. On the page that is not its edge, but the middle between that and the header or
// the footer (asked of Word 2021 with frames, tables and shapes).
const isBookSide = ({ align }: AnchorPosition): boolean => align === 'inside' || align === 'outside';
const NO_HEADERS = { headerDistance: 0, footerDistance: 0 };
const betweenHeaders = ({ page, headers: { headerDistance, footerDistance } = NO_HEADERS }: Surroundings): Stretch =>
  [page.y + headerDistance / 2, page.height - (headerDistance + footerDistance) / 2];

function along(position: AnchorPosition | undefined, [start, length]: Stretch, size: number, mirrored = false): number {
  if (position?.align) {
    const turned = mirrored && isBookSide(position);
    return start + (length - size) * (turned ? 1 - SHARE[position.align] : SHARE[position.align]);
  }
  return start + (position?.percent === undefined ? position?.offset ?? 0 : position.percent * length);
}

export interface Positions {
  readonly x?: AnchorPosition;
  readonly y?: AnchorPosition;
}

// `margin`: what is kept free around it, where that is what is aligned: in Writer its margins, in Word how far its line, its effects
// and its turn reach beyond it (word-floats.docx F38). `mayLeave`: it goes off the paper with its text.
export function placeAnchored({ x, y }: Positions, size: { readonly width: number; readonly height: number }, at: Surroundings,
  margin?: InlineDrawing['margin'], mayLeave = false): Rect {
  if (margin && (x?.align || y?.align)) {
    const { top, right: after, bottom: below, left: before } = margin, across = x?.align !== undefined && x.align !== 'center', high = y?.align !== undefined && y.align !== 'center';
    const box = placeAnchored({ ...(x && { x }), ...(y && { y }) }, { width: size.width + (across ? before + after : 0), height: size.height + (high ? top + below : 0) }, at, undefined, mayLeave);
    return { x: box.x + (across ? before : 0), y: box.y + (high ? top : 0), width: size.width, height: size.height };
  }
  const left = along(x, HORIZONTAL[x?.relativeTo ?? 'column'](at), size.width, at.mirrored);
  if (at.endless) return {
    x: left >= at.page.x && left + size.width <= right(at.page) ? left
      : Math.max(at.column.x, Math.min(left, right(at.column) - size.width)),
    y: Math.max(at.column.y, followsText(y) || at.page.height ? along(y, VERTICAL[y?.relativeTo ?? 'paragraph'](at), size.height)
      : at.paragraph.y), ...size,
  };
  let top = along(y, y?.relativeTo === 'page' && isBookSide(y) ? betweenHeaders(at) : VERTICAL[y?.relativeTo ?? 'paragraph'](at), size.height, at.mirrored);
  // What goes with the text is pushed up rather than off the paper, except for what no text goes around in Word. How high a cell will be is not known.
  if (followsText(y) && at.page.height && !mayLeave) top = Math.max(Math.min(top, bottom(at.page) - size.height), Math.min(top, at.page.y));
  return { x: left, y: top, width: size.width, height: size.height };
}

// Frames and tables at a side of the page stand in the margin there, beside the text and as far away from it as they keep it, but not off the paper (asked of
// Word 2021 with 40 of them).
export function placeBeside(positions: Positions, size: { readonly width: number; readonly height: number }, at: Surroundings, gaps: { readonly left: number; readonly right: number }): Rect {
  const { x } = positions, box = placeAnchored(positions, size, at), { page, margin } = at;
  if (x?.relativeTo !== 'page' || !x.align || x.align === 'center' || at.endless) return box;
  const isAfter = SHARE[x.align] === (at.mirrored && isBookSide(x) ? 0 : 1);
  return { ...box, x: isAfter ? Math.min(right(margin) + gaps.left, box.x) : Math.max(margin.x - gaps.right - size.width, page.x) };
}

// Where there are no pages: a page around a paragraph that several things are anchored in by their places on it, as on a cover.
// The topmost is where the paragraph begins, and the others are as far below that as they would be.
export function pageAround(floats: readonly { readonly y: AnchorPosition; readonly height: number }[], at: Surroundings): Surroundings {
  const placed = floats.filter(({ y }) => !followsText(y));
  if (!at.paper || placed.length < 2) return at;
  const { height, marginTop, marginBottom } = at.paper, above = Math.abs(marginTop), below = Math.abs(marginBottom);
  const page = (top: number): Surroundings => ({ ...at, page: { ...at.page, y: top, height },
    margin: { ...at.margin, y: top + above, height: height - above - below } });
  const tops = placed.map(({ y, height: own }) => along(y, VERTICAL[y.relativeTo](page(0)), own));
  return page(at.paragraph.y - Math.min(...tops));
}

export const followsText = (y: AnchorPosition | undefined): boolean =>
  y === undefined || y.relativeTo === 'paragraph' || y.relativeTo === 'line' || y.relativeTo === 'character';
export const needsLine = ({ x, y }: Positions): boolean => x?.relativeTo === 'character' || y?.relativeTo === 'line'
  || y?.relativeTo === 'character';

// Word 2021 uses the opposite sides for percentage widths and positions (tdf133861).
// For heights both names give the top on odd pages and the bottom on even ones.
const WIDTHS = { ...HORIZONTAL, insideMargin: HORIZONTAL.outsideMargin, outsideMargin: HORIZONTAL.insideMargin };
const HEIGHTS = { ...VERTICAL, outsideMargin: VERTICAL.insideMargin };

// The size of a drawing whose anchor gives it in percent of the page or its margins.
export function anchoredSize(anchor: Anchor, own: { readonly width: number; readonly height: number },
  at: Surroundings): { readonly width: number; readonly height: number } {
  const part = (size: Anchor['width'], table: typeof HORIZONTAL, length: number) =>
    size?.percent ? table[size.relativeTo as Relation]?.(at)[1] * size.percent || length : length;
  return { width: part(anchor.width, WIDTHS, own.width), height: part(anchor.height, HEIGHTS, own.height) };
}

// For files that cannot say shares of a page: the size and the place in points that they come to on the pages of this section.
export function inLengths(embed: InlineDrawing, section: SectionProps): InlineDrawing {
  const { anchor, drawing } = embed, { frame } = drawing, { width, height, marginLeft, marginRight } = section;
  if (!anchor || !frame || [anchor.x, anchor.y, anchor.width, anchor.height].every((one) => one?.percent === undefined)) return embed;
  const top = Math.abs(section.marginTop), below = Math.abs(section.marginBottom);
  const margin = { x: marginLeft, y: top, width: width - marginLeft - marginRight, height: height - top - below };
  const at: Surroundings = { page: { x: 0, y: 0, width, height }, margin, column: margin, paragraph: margin };
  const inPoints = ({ percent, ...position }: AnchorPosition, table: typeof HORIZONTAL): AnchorPosition =>
    (percent === undefined ? position : { ...position, offset: percent * table[position.relativeTo](at)[1] });
  return { ...embed, anchor: { ...anchor, x: inPoints(anchor.x, HORIZONTAL), y: inPoints(anchor.y, VERTICAL) },
    drawing: { ...drawing, frame: { ...frame, ...anchoredSize(anchor, frame, at) } } };
}
