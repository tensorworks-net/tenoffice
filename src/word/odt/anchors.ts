// Where a drawing stands in the text and how the text goes around it. OpenDocument has that in the style of the drawing
// (style:horizontal-pos, style:wrap…, §20.297) and in its attributes, Word in an anchor.
import { entryOf } from '../../core/entries.ts';
import { defined, integer, length, percent, round, toLength, toPercent, words, type Attributes } from '../../core/odf/values.ts';
import type { Anchor, AnchorPosition, InlineDrawing } from '../model.ts';

type Relation = AnchorPosition['relativeTo'];

const ACROSS = words<Relation>({
  'page-content': 'margin', page: 'page', paragraph: 'column', 'paragraph-content': 'column', frame: 'column', 'frame-content': 'column', char: 'character', 'page-start-margin': 'leftMargin', 'page-end-margin': 'rightMargin',
  'paragraph-start-margin': 'leftMargin', 'paragraph-end-margin': 'rightMargin', 'frame-start-margin': 'leftMargin', 'frame-end-margin': 'rightMargin',
});
const DOWN = words<Relation>({
  paragraph: 'paragraph', 'paragraph-content': 'paragraph', page: 'page', 'page-content': 'margin', line: 'line', char: 'line', text: 'paragraph', baseline: 'paragraph', frame: 'paragraph', 'frame-content': 'paragraph',
  'page-content-top': 'topMargin', 'page-content-bottom': 'bottomMargin',
});
const SIDES: readonly string[] = ['left', 'center', 'right', 'inside', 'outside'], HEIGHTS = words<NonNullable<AnchorPosition['align']>>({ top: 'top', middle: 'center', bottom: 'bottom' });
const WRAPS: Readonly<Record<string, Pick<Anchor, 'wrap' | 'wrapSide'>>> = {
  none: { wrap: 'topAndBottom' }, left: { wrap: 'square', wrapSide: 'left' }, right: { wrap: 'square', wrapSide: 'right' }, parallel: { wrap: 'square' }, dynamic: { wrap: 'square', wrapSide: 'largest' }, biggest: { wrap: 'square', wrapSide: 'largest' },
  'run-through': { wrap: 'none' },
};

// What is anchored to a page has no paragraph that its place could go by.
const onPageOnly = (relation: Relation | undefined): Relation => (relation === undefined || /^(column|character|paragraph|line)$/.test(relation) ? 'page' : relation);

export interface Place { readonly x: number; readonly y: number }
export interface Area { readonly top: number; readonly height: number }      // of a header or footer, on the page
export interface Surroundings {
  readonly above?: AnchorPosition['above'];                                  // from where a place in a paragraph counts, in documents of this age
  readonly area?: Area | undefined;                                          // that the text is in
  readonly height?: number | undefined;                                      // of the drawing
}

// `style` are the graphic properties that hold for the drawing. A drawing without an anchor stands in the line.
// If it is to stay with its text (`style:flow-with-text`), the page is what the text has of it: the body, a header, a footer.
export function readAnchor(attributes: Attributes, style: Attributes, { x, y }: Place, isShape: boolean, { above, area, height = 0 }: Surroundings = {}): Pick<InlineDrawing, 'anchor' | 'margin'> {
  const type = attributes['text:anchor-type'] ?? style['text:anchor-type'] ?? 'paragraph';
  const side = (name: string): number => length(style[`fo:margin-${name}`] ?? style[`fo_:margin-${name}`] ?? style['fo:margin']) ?? 0;
  const margin = { top: side('top'), right: side('right'), bottom: side('bottom'), left: side('left') }, kept = Object.values(margin).some(Boolean) ? { margin } : {};
  if (type === 'as-char') return kept;
  const across = style['style:horizontal-pos'] ?? 'from-left', down = style['style:vertical-pos'] ?? 'from-top', onPage = type === 'page';
  const horizontal: AnchorPosition = {
    relativeTo: across.endsWith('-inside') ? 'insideMargin' : onPage ? onPageOnly(ACROSS.read(style['style:horizontal-rel'])) : ACROSS.read(style['style:horizontal-rel']) ?? 'column',
    ...(SIDES.includes(across) ? { align: across as NonNullable<AnchorPosition['align']> } : { offset: x }),
  };
  const align = HEIGHTS.read(down), relation = style['loext:vertical-rel'] ?? style['style:vertical-rel'] ?? 'paragraph', below = DOWN.read(relation), isAbove = !onPage && below === 'paragraph' && relation !== 'paragraph-content';
  const stays = (style['style:flow-with-text'] ?? style['draw:flow-with-text']) === 'true' && !onPage, ofPage = below === 'page' || below === 'margin', free = area && area.height - height;
  const vertical: AnchorPosition = stays && ofPage && area ? { relativeTo: 'page', offset: round(area.top + (align === 'bottom' ? free! - margin.bottom : align === 'center' ? free! / 2 : align === 'top' ? margin.top : y)) }
    : { relativeTo: onPage ? onPageOnly(below) : stays && ofPage ? 'margin' : below ?? 'paragraph', ...(align ? { align } : { offset: y }), ...(isAbove && above && { above }) };
  const { wrap, wrapSide } = entryOf(WRAPS, style['style:wrap'] ?? (isShape ? 'run-through' : 'parallel')) ?? WRAPS['parallel']!, close = wrap === 'square' && style['style:wrap-contour'] === 'true';
  const wide = percent(attributes['style:rel-width'] ?? attributes['loext:rel-width']), high = percent(attributes['style:rel-height'] ?? attributes['loext:rel-height']);
  return {
    ...kept,
    anchor: defined<Anchor>({
      x: horizontal, y: vertical, wrap: close ? (style['style:wrap-contour-mode'] === 'outside' ? 'tight' : 'through') : wrap, wrapSide,
      behind: style['style:run-through'] === 'background' || undefined, z: integer(attributes['draw:z-index']), overlap: style['loext:allow-overlap'] === 'false' ? false : undefined,
      inCell: stays && !(ofPage && area) ? undefined : false, width: wide ? { relativeTo: relative(style['loext:rel-width-rel']), percent: wide } : undefined, height: high ? { relativeTo: relative(style['loext:rel-height-rel']), percent: high } : undefined,
    }),
  };
}

// How far a drawing that stands in the line is above the baseline, or below it. `size` is that of the text around it, whose
// height it can be aligned with. What does not go with a place in a line, like "paragraph", is the baseline.
export function readRaise(style: Attributes, y: number, { height, size }: { readonly height: number; readonly size: number }): number | undefined {
  const side = (name: string): number => length(style[`fo:margin-${name}`] ?? style['fo:margin']) ?? 0, tall = height + side('top') + side('bottom');
  const position = style['style:vertical-pos'] ?? 'from-top', isAtBaseline = !/^(line|char|text)$/.test(style['style:vertical-rel'] ?? '');
  const [above, below] = isAtBaseline ? [0, 0] : [size * ASCENT, size * DESCENT];
  const raise = position === 'from-top' ? -(y + tall) : position === 'top' ? (isAtBaseline ? 0 : above - tall) : position === 'bottom' ? (isAtBaseline ? -tall : -below) : (above - below - tall) / 2;
  return Math.abs(raise) < 0.05 ? undefined : round(raise, 1);
}
const ASCENT = 0.9, DESCENT = 0.22;        // of most fonts

const relative = (text: string | undefined): string => (text?.startsWith('page') ? 'page' : 'margin');
// There are words for shares of the page and of the room in it only. Of others the drawing's own size is written.
const SHARED: Readonly<Record<string, string>> = { page: 'page', margin: 'paragraph' };

// ---- writing ----

const RELATIONS: Readonly<Partial<Record<Relation, string>>> = {
  margin: 'page-content', page: 'page', column: 'paragraph', character: 'char', leftMargin: 'page-start-margin', rightMargin: 'page-end-margin', insideMargin: 'page-start-margin', outsideMargin: 'page-end-margin',
};
const HEIGHT_RELATIONS: Readonly<Partial<Record<Relation, string>>> = { margin: 'page-content', page: 'page', line: 'line' };
// The margins above and below are places that LibreOffice has added.
const MARGINS: Readonly<Partial<Record<Relation, string>>> = { topMargin: 'page-content-top', bottomMargin: 'page-content-bottom', insideMargin: 'page-content-top', outsideMargin: 'page-content-bottom' };

// Unlike Word, Writer aligns a drawing with its margins, and has them in a line as well.
const NO_MARGIN = { top: 0, right: 0, bottom: 0, left: 0 };

export interface WrittenAnchor {
  readonly attributes: Readonly<Record<string, string | undefined>>; // of the drawing
  readonly style: Readonly<Record<string, string | undefined>>;      // for its graphic properties
  readonly place: Place;
}

// `raise` and `height` are of a drawing in the line.
export function writeAnchor({ anchor, margin: given }: Pick<InlineDrawing, 'anchor' | 'margin'>, z: number | undefined, { raise = 0, height: tall = 0, fromOdf }: { readonly raise?: number | undefined; readonly height?: number | undefined; readonly fromOdf: boolean }): WrittenAnchor {
  const margin = given && !fromOdf ? { ...given, ...(anchor ? { ...(anchor.x.align && { [anchor.x.align]: 0 }), ...(anchor.y.align && { [anchor.y.align]: 0 }) } : NO_MARGIN) } : given;
  const room = { 'fo:margin-top': margin?.top, 'fo:margin-right': margin?.right, 'fo:margin-bottom': margin?.bottom, 'fo:margin-left': margin?.left };
  const margins = margin ? Object.fromEntries(Object.entries(room).map(([name, value]) => [name, toLength(value ?? 0)])) : {};
  if (!anchor) {
    return {
      attributes: { 'text:anchor-type': 'as-char' }, style: { ...margins, 'style:vertical-pos': raise ? 'from-top' : 'top', 'style:vertical-rel': 'baseline' },
      place: { x: 0, y: raise ? round(-(raise + tall + (margin?.top ?? 0) + (margin?.bottom ?? 0))) : 0 },
    };
  }
  const { x, y, wrap, wrapSide, behind, overlap, inCell } = anchor, [width, height] = [anchor.width, anchor.height].map((size) => (size && entryOf(SHARED, size.relativeTo) ? size : undefined)), close = wrap === 'tight' || wrap === 'through';
  const across = x.align === undefined ? (x.relativeTo === 'insideMargin' ? 'from-inside' : 'from-left') : SIDES.includes(x.align) ? x.align : 'left';
  const down = y.align === undefined ? 'from-top' : HEIGHTS.write(y.align) ?? (y.align === 'outside' ? 'bottom' : 'top');
  return {
    attributes: {
      'text:anchor-type': 'char', 'draw:z-index': z === undefined ? undefined : String(Math.max(0, z)),
      'style:rel-width': width && toPercent(width.percent), 'style:rel-height': height && toPercent(height.percent),
    },
    style: {
      ...margins, 'style:horizontal-pos': across, 'style:horizontal-rel': RELATIONS[x.relativeTo] ?? 'paragraph', 'style:vertical-pos': down,
      ...(MARGINS[y.relativeTo] ? { 'loext:vertical-rel': MARGINS[y.relativeTo] } : { 'style:vertical-rel': HEIGHT_RELATIONS[y.relativeTo] ?? (y.above || !fromOdf ? 'paragraph' : 'paragraph-content') }), // Word counts from above the space over it
      'style:wrap': wrap === 'topAndBottom' ? 'none' : wrap === 'none' ? 'run-through' : wrapSide === 'left' || wrapSide === 'right' ? wrapSide : wrapSide === 'largest' ? 'biggest' : 'parallel',
      'style:run-through': behind ? 'background' : 'foreground', 'style:number-wrapped-paragraphs': wrap === 'none' || wrap === 'topAndBottom' ? undefined : 'no-limit',
      ...(close && { 'style:wrap-contour': 'true', 'style:wrap-contour-mode': wrap === 'tight' ? 'outside' : 'full' }),
      'loext:allow-overlap': overlap === false ? 'false' : undefined, 'style:flow-with-text': inCell === false || (fromOdf && y.relativeTo === 'page') ? 'false' : inCell || fromOdf ? 'true' : undefined,
      'loext:rel-width-rel': width && entryOf(SHARED, width.relativeTo), 'loext:rel-height-rel': height && entryOf(SHARED, height.relativeTo),
    },
    place: { x: round(x.offset ?? 0), y: round(y.offset ?? 0) },
  };
}
