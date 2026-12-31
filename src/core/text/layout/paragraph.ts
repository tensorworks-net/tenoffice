// Breaks a paragraph into lines and places everything in them.
import { repetitions, type FontMetrics } from '../../fonts/fonts.ts';
import { symbolShape } from '../../fonts/symbol-shapes.ts';
import { symbolText } from '../../fonts/symbols.ts';
import type { Font } from '../../paint/scene.ts';
import type { Fragment, LayoutOptions, LayoutParagraph, Line, ParagraphLayout } from '../layout.ts';
import type { TabStop } from '../properties.ts';
import { visualOrder } from '../unicode/bidi.ts';
import { roomOfBorder } from '../strokes.ts';
import { analyze, frameOf, hangs as hangsAtEnd, hasEmphasis, type Analysis, type Item, type Piece } from './analyze.ts';
import { Filler, TOLERANCE, type Cursor, type Filled, type Placed } from './fill.ts';
import { fontExtent, isOnSlide, isWords, lineBox, type Extent, type LineBox } from './height.ts';
import { countSpaces, graphemes, letterCount, PLAIN } from './characters.ts';
import { labelText } from './label.ts';
import { partJoined } from './joining.ts';
import { settingOf, symbolFamily } from './setting.ts';

export function layoutParagraph(paragraph: LayoutParagraph, options: LayoutOptions): ParagraphLayout {
  return new ParagraphLayouter(paragraph, options).run();
}

// A size formula needs the same breaks and line boxes as painting, but
// not the position, paint or caret stops of each fragment.
export function measureParagraph(paragraph: LayoutParagraph, options: LayoutOptions): Pick<ParagraphLayout, 'width' | 'height'> {
  const { width, height } = new ParagraphLayouter(paragraph, options).run(true);
  return { width, height };
}

// A stretch of a line with text in it: places from the start of the text area, as in fill.ts.
interface Segment {
  readonly filled: Filled;
  readonly start: number;
  readonly limit: number;
  readonly beside: boolean;
}

// Where a line goes: the stretches it takes up there, and what stands before its text.
interface Place {
  readonly segments: readonly Segment[];
  readonly box: Box;
  readonly top: number;
  readonly next: Cursor;
  readonly label: readonly Placement[];
}

interface Parts { readonly list: readonly Part[]; readonly justified: boolean }

// A part of a segment that will be one fragment.
interface Part {
  readonly fragment: Omit<Fragment, 'x' | 'y' | 'height' | 'baseline'>;
  readonly level: number;
  readonly extent: Extent;                 // what a selection covers, about the fragment's own baseline
  readonly raise: number;
  readonly lead?: number;                  // room before it; less than 0 for punctuation that moves closer
}

interface Box extends LineBox { readonly content: Extent } // what is in the line, before spacing

const ON_BASELINE = new Set(['auto', 'baseline']);
const NOTHING: Extent = { ascent: 0, descent: 0 };
const NO_LIMIT = 1e7;
const LEADERS: Readonly<Record<string, string>> = { dot: '.', hyphen: '-', underscore: '_', heavy: '_', middleDot: '·' };

// More letters than three novels have, in one paragraph: that is damage, or meant to do harm, and only the first are shown.
const MOST_LETTERS = 2 ** 21;
function shortened(paragraph: LayoutParagraph): LayoutParagraph {
  let left = MOST_LETTERS;
  const last = paragraph.inlines.findIndex((inline) => { left -= 'text' in inline ? inline.text.length : 1; return left < 0; });
  if (last < 0) return paragraph;
  const inline = paragraph.inlines[last]!;
  return { ...paragraph, inlines: [...paragraph.inlines.slice(0, last), ...('text' in inline ? [{ ...inline, text: inline.text.slice(0, left) }] : [])] };
}

// The units of a grid that are to fill the lines, as wide as they are then (word-stops-east-asian GR12 in tools/reference/word.ts).
function withWholeUnits(paragraph: LayoutParagraph, width: number): LayoutParagraph {
  const { grid } = paragraph;
  if (!grid?.fills || !grid.characters || !(width < NO_LIMIT)) return paragraph;
  return { ...paragraph, grid: { ...grid, characters: width / Math.max(1, Math.floor(width / grid.characters + 0.001)) } };
}

// Where a paragraph begins that has page or column breaks before anything else: behind them, on the new page. There it has its
// number, its first indent, and in documents also the space and the border above it (asked of Word with 200 documents).
const LEADING_BREAKS = /^[\f\x0e]*/;
export function openingOf({ inlines }: Pick<LayoutParagraph, 'inlines'>): number {
  let at = 0, opening = 0;
  for (const inline of inlines) {
    if (!('text' in inline)) {
      if ('width' in inline || 'tab' in inline || 'shows' in inline) break;
      at++;
      continue;
    }
    const { length } = inline.text, breaks = inline.hidden ? length : LEADING_BREAKS.exec(inline.text)![0].length;
    at += breaks;
    if (!inline.hidden && breaks) opening = at;
    if (breaks < length) break;
  }
  return opening;
}

class ParagraphLayouter {
  private readonly paragraph: LayoutParagraph;
  private readonly options: LayoutOptions;
  private readonly analysis: Analysis;
  private readonly filler: Filler;
  private readonly lines: Line[] = [];
  private widest = 0;

  constructor(whole: LayoutParagraph, options: LayoutOptions) {
    const paragraph = withWholeUnits(shortened(whole), options.width);
    this.paragraph = paragraph;
    this.options = options;
    this.analysis = analyze(paragraph, options.fonts, options.vertical);
    this.filler = new Filler(paragraph, this.analysis);
  }

  run(measure = false): ParagraphLayout {
    const { paragraph, options, filler } = this;
    const sizeOnly = measure && this.mode === 'visio' && !options.region && !paragraph.hyphenation?.consecutive && !this.stretchOf(undefined);
    let cursor = options.from ? filler.cursorAt(options.from) : { index: 0 };
    const opening = openingOf(paragraph);
    let top = 0, start = options.from ?? 0, ends: Line['ends'];
    do {
      const first = start === opening, found = this.findPlace(cursor, top, first);
      if (sizeOnly) {
        const { start: from, filled } = found.segments[0]!;
        this.includeWidth(filled, from, this.endOf(filled) - from);
        top = found.top + found.box.height;
        ends = filled.ends;
        start = filled.placed.at(-1)?.piece.end ?? start;
      } else {
        const line = this.place(found);
        this.lines.push(line);
        top = line.top + line.height;
        ({ end: start, ends } = line);
      }
      cursor = found.next;
    } while (ends !== 'paragraph');
    return { paragraph, lines: this.lines, height: top, width: this.widest };
  }

  // ---- where a line goes and what is in it ----

  private findPlace(cursor: Cursor, top: number, first: boolean): Place {
    const { options, paragraph, filler } = this, wraps = paragraph.wrap !== false;
    const region = wraps ? options.region : undefined, width = wraps ? options.width : NO_LIMIT;
    let height = region ? this.expectedHeight(cursor) : 0, tries = 0;
    for (;;) {
      const free = region ? region((options.top ?? 0) + top, height) : undefined;
      const spans = free ? (paragraph.rtl ? free.spans.map(({ x, width }) => ({ x: options.width - x - width, width })).reverse()
        : free.spans) : [{ x: 0, width }];
      const next = free?.next === undefined ? undefined : free.next - (options.top ?? 0);
      const canMove = next !== undefined && next > top;
      if (!spans.length) { top = canMove ? next : top + height; continue; }

      const segments: Segment[] = [];
      let at = cursor, label: readonly Placement[] = [], ended = false;
      for (const [i, span] of spans.entries()) {
        const goesOn = i < spans.length - 1;
        const indent = filler.inUnits((paragraph.indentStart ?? 0) + (first ? paragraph.indentFirst ?? 0 : 0));
        // Word indents a first line from what stands at its side (word-floats.docx F30c).
        const further = first && !segments.length && this.mode === 'word' ? Math.min(Math.max(span.x - filler.inUnits(paragraph.indentStart ?? 0), 0), filler.inUnits(Math.max(paragraph.indentFirst ?? 0, 0))) : 0;
        // An indent may be negative and lead out of the text area, where nothing else is in the way.
        const right = width - filler.inUnits(paragraph.indentEnd ?? 0), spanEnd = span.x + span.width;
        let start = indent < 0 && span.x <= 0 ? indent : Math.max(indent, span.x) + further;
        const limit = right > width && spanEnd >= width ? right : Math.min(spanEnd, right);
        if (first && !segments.length) { label = this.placeLabel(start, limit); start = label.at(-1)?.end ?? start; }
        const movable = goesOn || segments.length ? Infinity : canMove ? right - indent : undefined; // below it has the whole line
        const filled = filler.fill(at, { start, limit, edge: span.x + span.width, first, goesOn, mayHyphenate: this.mayHyphenate(),
          ...(movable !== undefined && { movable }) });
        if (!filled.placed.length && !filled.ends && (canMove || goesOn || segments.length)) continue;
        segments.push({ filled, start, limit, beside: span.x > Math.max(0, indent) && !goesOn });
        at = filled.next;
        if (filled.ends) { ended = true; break; }
      }
      if (!segments.length && !ended) { top = next!; continue; }
      const box = this.boxOf(segments, label, first);
      if (region && box.height > height + TOLERANCE && tries++ < 4) { height = box.height; continue; }
      return { segments, top, next: at, label, box };
    }
  }

  // Not after as many lines with a broken word in a row as the paragraph wants at most.
  private mayHyphenate(): boolean {
    const { consecutive } = this.paragraph.hyphenation ?? {};
    return !consecutive || this.lines.length < consecutive || !this.lines.slice(-consecutive).every(endsWithHyphen);
  }

  private expectedHeight({ index }: Cursor): number {
    const piece = this.analysis.pieces[index];
    return lineBox(fontExtent(piece?.item.metrics ?? this.analysis.mark, this.mode), this.paragraph).height;
  }

  private get mode() { return this.paragraph.compatibility?.lineHeight ?? 'word'; }

  // ---- the label ----

  private placeLabel(start: number, limit: number): readonly Placement[] {
    const { label, compatibility } = this.paragraph, { fonts } = this.options;
    if (!label || (!label.text && label.width === undefined && !(label.follow === 'space' && isWords(this.mode)))) return [];
    const { style } = label, symbols = symbolFamily(style, fonts),
      text = label.text && symbols ? symbolText(symbols, label.text) : label.text;
    const { font, options: features } = settingOf(style), shape = symbols && label.text ? symbolShape(symbols, label.text) : undefined;
    const letters = labelText(text ?? '', style, this.paragraph, fonts), width = label.width ?? (shape ? shape.width * font.size : letters.fragment.width);
    // Word aligns the space together with the number, including when the number
    // is empty. It is an Arial space at the size of the label, also after Courier
    // New (word-lists LJ4 and LF2, word-stops-lists LI3a).
    const after = !label.room && label.distance === undefined && label.follow === 'space'
      ? fonts.width(' ', isWords(this.mode) ? { ...font, family: 'Arial' } : font, features) : 0;
    const frame = roomOfBorder(style.border), whole = width + 2 * frame + (isWords(this.mode) ? after : 0), indent = this.paragraph.indentStart ?? 0;
    const room = label.room && Math.max(indent - start, label.room.width, whole + label.room.distance), spare = room === undefined ? 0 : room - label.room!.distance;
    const x = start + frame + (label.align === 'end' ? spare - whole : label.align === 'center' ? Math.min((room ?? 0) / 2, spare - (room === undefined ? 0 : whole / 2)) - whole / 2 : 0);
    const right = x + width + frame;
    const extents = letters.heights.map((metrics) => fontExtent(metrics, this.mode)), extent = label.height !== undefined ? { ascent: label.height, descent: 0 }
      : { ascent: Math.max(...extents.map(({ ascent }) => ascent)), descent: Math.max(...extents.map(({ descent }) => descent)) };
    const common = { start: 0, end: 0, style };
    const placements: Placement[] = [{
      x, end: right, extent,
      part: {
        fragment: {
          ...common, kind: 'label', ...(label.image !== undefined ? { image: label.image } : letters.fragment), width,
          ...(shape && { scene: [{ type: 'group', items: [{ type: 'path', path: shape.path, fill: style.fill }],
            transform: [font.size, 0, 0, font.size, 0, extent.ascent] }] }),
        },
        level: this.analysis.baseLevel, extent, raise: style.shift?.raise ?? 0,
      },
    }];
    let end = right;
    if (room !== undefined) end = start + room;
    else if (label.distance !== undefined) end = Math.max(end + label.distance, indent);
    else if (label.follow === 'space') end += after;
    else if (label.follow !== 'nothing') {
      const stop: TabStop = label.tab !== undefined ? { at: label.tab } : isOnSlide(compatibility?.lineHeight)
        ? { at: indent } : this.filler.stopAfter(end, true, true);
      if (stop.at > end && stop.at <= limit) end = stop.at;
    }
    if (end > right) placements.push({ x: right, end, extent: NOTHING,
      part: { fragment: { ...common, kind: 'label', width: end - right }, level: this.analysis.baseLevel, extent: NOTHING,
      raise: 0 } });
    return placements;
  }

  // ---- height ----

  // Visio measures the full sizes of the type on both sides of the baseline,
  // including a bullet and a final paragraph mark. Superscripts contribute
  // their original size. Spacing applies to the last line in full too.
  private visioBox(segments: readonly Segment[], label: readonly Placement[]): Box {
    const { compatibility, mark, lineSpacing } = this.paragraph;
    // A vertical column has room for its largest type size alone.
    const share = this.options.vertical ? undefined : compatibility?.typographicAscent;
    let ascent = 0, descent = 0;
    const add = (font: Font, size = font.size): void => {
      const above = size * (share?.(font) ?? 0.75);
      ascent = Math.max(ascent, above);
      descent = Math.max(descent, size - above);
    };
    for (const { filled } of segments) {
      let last: Item | undefined;
      for (const { piece: { item } } of filled.placed) {
        if (item !== last && item.kind !== 'mark') add(item.font, item.share ? item.font.size / item.share : item.style.size);
        last = item;
      }
    }
    if (!ascent || segments.at(-1)?.filled.ends === 'paragraph') add(settingOf(mark).font, mark.size);
    if (label.length && this.paragraph.label) add(settingOf(this.paragraph.label.style).font);
    const normal = 1.2 * (ascent + descent);
    const height = !lineSpacing ? normal : 'exactly' in lineSpacing ? lineSpacing.exactly
      : 'multiple' in lineSpacing ? normal * lineSpacing.multiple : Math.max(normal, lineSpacing.atLeast);
    return { height, baseline: height * 0.75, content: { ascent, descent } };
  }

  private boxOf(segments: readonly Segment[], label: readonly Placement[], first: boolean): Box {
    if (this.mode === 'visio') return this.visioBox(segments, label);
    let ascent = 0, descent = 0, highest = 0, some = false, isText = true, hasText = false, upper = 0, lower = 0, tallest = NOTHING; // the last three of text alone
    const add = (extent: Extent, raise = 0, text = extent, textRaise = raise, frame = 0): void => {
      ascent = Math.max(ascent, frame ? Math.max(0, extent.ascent + raise) + frame : extent.ascent + raise);
      descent = Math.max(descent, frame ? Math.max(0, extent.descent - raise) + frame : extent.descent - raise);
      upper = Math.max(upper, text.ascent + textRaise);
      lower = Math.max(lower, text.descent - textRaise);
      // A multiple of line height includes both sides of a character border (word-run-formatting.docx RF7g).
      // The borders of objects and list labels are outside the measured text.
      const around = text === extent ? frame : 0;
      if (text.ascent + text.descent + 2 * around > tallest.ascent + tallest.descent)
        tallest = around ? { ascent: text.ascent + around, descent: text.descent + around } : text;
      highest = Math.max(highest, extent.ascent + extent.descent);
      some = true;
    };
    const inWord = isWords(this.mode), marked = new Set<'above' | 'below'>();
    // On slides the size of a line break counts only where nothing else is in the line: boxes that PowerPoint made as high as
    // their text say so, and its pictures of slides.
    const leavesBreak = isOnSlide(this.mode) && segments.some(({ filled }) => filled.placed.some(({ piece: { item } }) => item.kind !== 'break' && item.kind !== 'mark'));
    for (const { filled } of segments) {
      let last: Item | undefined;
      for (const { piece } of filled.placed) {
        const { item } = piece;
        if (item === last || item.kind === 'mark' || (leavesBreak && item.kind === 'break')) continue;
        // An emphasized space needs room for its mark even though its font does not count (RF6n).
        if (inWord && item.kind === 'text' && hasEmphasis(item.style)) marked.add(item.style.emphasis === 'underDot' ? 'below' : 'above');
        if (inWord && isBetween(piece)) continue;
        last = item;
        const extent = extentOf(item, this.mode), { shift, smallCapitals } = item.style, onSlide = shift !== undefined && isOnSlide(this.mode),
          frame = frameOf(item);
        if (item.kind === 'object') isText = false;
        else hasText = true;
        if (item.kind === 'object') add(extent, raiseOf(item, extent), fontExtent(item.metrics, this.mode), 0, frame);
        // Superscript and subscript leave the line as high as it was: letters count at their full size and on the baseline, in
        // Word, with small capitals (word-run-formatting.docx RF1 to RF4), and on slides, where PowerPoint's boxes are no higher
        // for them.
        else if (shift?.inFull !== undefined || smallCapitals || onSlide) {
          const share = onSlide ? shift.scale : item.share;
          add({ ascent: extent.ascent / share, descent: extent.descent / share }, onSlide ? 0 : shift?.inFull ?? raiseOf(item, extent), undefined, undefined, frame);
        }
        else add(extent, raiseOf(item, extent), undefined, undefined, frame);
      }
    }
    if (!some) {
      const end = inWord && this.breakOf(segments), extent = fontExtent(end || this.analysis.mark, this.mode);
      if (!inWord || end) add(extent);
      else {
        // Empty paragraphs take the position, full script size and emphasis of the paragraph mark, without its border (RF8).
        const { mark } = this.paragraph, { shift } = mark;
        const share = shift?.inFull === undefined ? 1 : shift.scale;
        add(share === 1 ? extent : { ascent: extent.ascent / share, descent: extent.descent / share }, shift?.inFull ?? shift?.raise);
        if (hasEmphasis(mark)) marked.add(mark.emphasis === 'underDot' ? 'below' : 'above');
      }
    }
    // A line with nothing but a small picture is as high as one of the text that the picture is among (word-stops-text.docx PB8).
    else if (inWord && !hasText) descent = Math.max(descent, tallest.ascent + tallest.descent - ascent);
    // A bullet that is larger than the text only makes its line higher in Word and Writer, in Word only above the baseline, and a
    // multiple of the line height is not of it (word-stops-text.docx PB5a, word-stops-lists.docx LI4 and LI5).
    if (!isOnSlide(this.mode) && this.mode !== 'cells') for (const { extent, part: { raise, fragment: { style } } } of label) {
      if (extent === NOTHING) continue;
      const frame = roomOfBorder(style.border);
      if (inWord) add({ ascent: extent.ascent, descent: frame && Math.min(extent.descent, descent) }, raise, NOTHING, 0, frame);
      else add(extent, raise, extent, raise, frame);
      if (hasEmphasis(style)) marked.add(style.emphasis === 'underDot' ? 'below' : 'above');
    }
    // Letters that do not stand on one baseline need only as much room as the highest of them. On slides they never need more,
    // though each font divides it differently: the tables that PowerPoint made higher for their text say so (table-rows.ts).
    if (!ON_BASELINE.has(this.paragraph.verticalAlign ?? 'auto') || (isText && isOnSlide(this.mode))) descent = Math.max(0, highest - ascent);
    const end = this.paragraph.parts && segments.at(-1)?.filled.placed.at(-1)?.piece.end, part = end !== undefined && this.paragraph.parts?.findLast(({ start }) => start < end),
      { lineSpacing, ...others } = part ? { ...this.paragraph, lineSpacing: part.lineSpacing } : this.paragraph, isLess = lineSpacing && 'multiple' in lineSpacing && lineSpacing.multiple < 1;
    const rules = isLess && first && this.paragraph.compatibility?.fullFirstLine ? others : { ...others, lineSpacing };
    return { ...lineBox({ ascent, descent }, rules, inWord ? tallest : { ascent: Math.min(upper, ascent), descent: Math.min(lower, descent) }, inWord ? marked : undefined),
      content: { ascent, descent } };
  }

  // A line with nothing in it but blanks is as high as the break it ends with. Where the
  // paragraph mark stays with a final page break, it gives the height (word-probes.docx U8a7).
  private breakOf(segments: readonly Segment[]): FontMetrics | undefined {
    const filled = segments.at(-1)?.filled;
    if (this.mode === 'word' && filled?.ends === 'page' && filled.next.index === this.analysis.pieces.length) return undefined;
    const item = filled?.placed.at(-1)?.piece.item;
    return item?.kind === 'break' ? item.metrics : undefined;
  }

  private lift({ ascent, descent }: Extent, { content }: Box): number {
    const { verticalAlign = 'auto' } = this.paragraph;
    if (ON_BASELINE.has(verticalAlign) || ascent + descent <= 0) return 0;
    const top = content.ascent - ascent, bottom = descent - content.descent;
    return verticalAlign === 'top' ? top : verticalAlign === 'bottom' ? bottom : (top + bottom) / 2;
  }

  // ---- a line ----

  private place({ segments, top, label, box }: Place): Line {
    const { paragraph, analysis, options } = this;
    const placedAll = segments.length === 1 ? segments[0]!.filled.placed : segments.flatMap(({ filled }) => filled.placed);
    const { ends } = segments.at(-1)!.filled;
    const last = placedAll.at(-1)?.piece;
    const start = placedAll[0]?.piece.start ?? this.lines.at(-1)?.end ?? options.from ?? 0, end = last?.end ?? start;

    // The parts of the label, and the text of each segment: from left to right, or the other way in such a paragraph.
    const groups: Fragment[][] = [];
    const at = (part: Part, x: number): Fragment => {
      const { extent, fragment } = part, { font, upright } = fragment;
      const verticalType = options.vertical === 'eastAsian' && font && paragraph.compatibility?.verticalType?.(font);
      const base = verticalType ? box.height / 2 + (upright ? 0 : verticalType.baseline * font.size) : box.baseline;
      const height = extent.ascent + extent.descent, baseline = base - part.raise - this.lift(extent, box);
      const y = baseline - (verticalType && upright ? height / 2 : extent.ascent);
      return { ...fragment, x, y, height, baseline, ...(verticalType && { verticalType }) };
    };
    const physical = (from: number, to: number): number => (paragraph.rtl ? options.width - to : from);

    let left = Infinity, right = -Infinity;
    for (const [index, { filled, start: from, limit: allowed, beside }] of segments.entries()) {
      // alignment is within the width all the same
      const limit = paragraph.wrap === false ? options.width - (paragraph.indentEnd ?? 0) : allowed;
      const parts = this.partsOf(filled, from, limit, ends);
      const used = this.endOf(filled) - from, room = limit - from - used;
      // In a justified line a word that is alone beside something stands at the end of its room, as if the space before it had been
      // stretched, even when nothing fit before the object (word-floats.docx F14, word-stops-drawings.docx DR10a).
      const isLast = (index > 0 || beside) && !parts.justified && room > 0 && this.mode === 'word' && this.stretchOf(ends) !== undefined;
      const shift = isLast ? room : this.shiftOf(room, parts.justified, ends);
      // it stays beside its text
      if (!index) for (const { x, end: labelEnd, part } of label) groups.push([at(part, physical(x + shift, labelEnd + shift))]);
      const widths = parts.list.reduce((sum, part) => sum + part.fragment.width + (part.lead ?? 0), 0);
      const group: Fragment[] = [];
      let x = physical(from + shift, from + shift + widths);
      const isMixed = analysis.baseLevel || parts.list.some(({ level }) => level);
      for (const i of isMixed ? visualOrder(parts.list.map(({ level }) => level)) : parts.list.keys()) {
        const part = parts.list[i]!, { lead = 0 } = part, isBefore = !(part.level & 1); // on the side of what comes before it
        if (isBefore) x += lead;
        group.push(at(part, x));
        x += part.fragment.width + (isBefore ? 0 : lead);
      }
      groups.push(group);
      const length = parts.justified ? limit - from : used, edge = physical(from + shift, from + shift + length);
      left = Math.min(left, edge);
      right = Math.max(right, edge + length);
      this.includeWidth(filled, from, used, parts.justified ? length : undefined);
    }
    const fragments = groups.length === 1 ? groups[0]! : (paragraph.rtl ? groups.reverse() : groups).flat();
    for (const stop of paragraph.tabs ?? []) {
      if (stop.align === 'bar') fragments.push(at(barAt(paragraph, start), physical(stop.at, stop.at)));
    }
    return { start, end, top, ...box, x: left, width: right - left, fragments, ...(ends && { ends }) };
  }

  // The last spaces of a Visio paragraph count for TEXTWIDTH even
  // though they hang outside the line when it is aligned.
  private includeWidth(filled: Filled, from: number, used: number, stretched?: number): void {
    if (this.mode === 'visio') {
      const tail = filled.ends === 'paragraph' && filled.placed.at(-1);
      used = stretched ?? (tail ? Math.max(used, tail.x + tail.width - from) : used);
    }
    this.widest = Math.max(this.widest, from + Math.max(0, used) + (this.paragraph.indentEnd ?? 0));
  }

  // Spaces at the end of a line hang out of it, but those that end a paragraph may count.
  private endOf({ placed, end, ends }: Filled): number {
    const last = placed.at(-1);
    const count = (this.mode === 'visio' && this.paragraph.rtl) || (ends && this.paragraph.compatibility?.trailingSpaces === 'count');
    return count && last ? Math.max(end, last.x + last.width) : end;
  }

  private shiftOf(room: number, justified: boolean, ends: Line['ends']): number {
    const { align = 'start', rtl, wrap } = this.paragraph;
    if (justified || (room < 0 && wrap !== false)) return 0;
    if (align === 'center') return room / 2;
    // PowerPoint centers a line it cannot stretch at a manual break, and a lone letter on a distributed line.
    if ((this.mode === 'slides' || this.mode === 'visio') && (ends === 'line' || align === 'distribute') && this.stretchOf(ends)) return room / 2;
    const end = align === 'end' || align === (rtl ? 'left' : 'right');
    return end ? room : 0;
  }

  // The pieces of a segment put together to what will be drawn as one, in the order of the text, with the room left
  // over spread among them if the line is to be justified.
  private partsOf(filled: Filled, from: number, limit: number, ends: Line['ends']): Parts {
    const { baseLevel } = this.analysis;
    let { placed } = filled, trailing = placed.length;        // from `trailing` on there are only spaces
    const visio = this.mode === 'visio', countTail = visio && baseLevel;
    while (trailing > 0 && isBlank(placed[trailing - 1]!) && !(countTail && placed[trailing - 1]!.piece.space)) trailing--;
    const squeezed = filled.end > limit ? filled.squeezed : undefined;
    // Word puts the room gained from a hanging mark in a space if it can (EA6b).
    const inSpaces = squeezed || (filled.halfOutside && placed.some(({ piece }, i) => i < trailing && piece.space));
    const stretch = inSpaces ? 'spaces' : this.stretchOf(ends, placed);
    let spread: Spread | undefined;
    if (stretch && trailing) {
      if (visio && (baseLevel || placed.some(({ piece }) => piece.item.level % 2))) {
        const mixed = this.mixedSpread(placed, trailing, limit - this.endOf(filled), stretch);
        spread = mixed.spread;
        trailing += mixed.placed.length - placed.length;
        placed = mixed.placed;
      } else {
        const last = placed[trailing - 1]!;
        const pair = this.stretchesLetters(last, stretch) && this.splitLast(last);
        if (pair) {
          placed = placed.toSpliced(trailing - 1, 1, ...pair);
          trailing++;
        }
        spread = this.spread(placed, trailing, limit - filled.end, stretch, squeezed);
      }
    }

    const list: Part[] = [];
    for (let i = 0; i < placed.length; ) {
      const { piece: { item, start }, tab } = placed[i]!, hangs = i >= trailing;
      let stop = i + 1, width = placed[i]!.width;
      while (stop < placed.length && placed[stop]!.piece.item === item && stop >= trailing === hangs && stop !== spread?.last && stop !== spread?.from
        && !spread?.fixed?.has(stop) && !standsAlone(placed[stop - 1]!, placed[stop]!)) width += placed[stop++]!.width;
      const end = placed[stop - 1]!.piece.end;
      const extra = spread && i >= spread.from && i !== spread.last && !hangs && !spread.fixed?.has(i)
        ? this.spreadOver(item, start, end, spread) : undefined;
      const inUnit = item.unit ? this.besideLetter(item, start, end, width) : 0;
      const inset = inUnit && this.paragraph.grid?.snap !== false ? inUnit / 2 : 0;
      const lead = inset + placed[i]!.x - (i ? placed[i - 1]!.x + placed[i - 1]!.width : from)
        + (spread?.before && i === spread.from ? spread.each : 0);
      const part = this.partOf(item, start, end, width - inset + (extra?.width ?? 0), hangs ? baseLevel : item.level,
        inUnit ? { width: 0, spacing: inUnit } : extra, tab);
      // Visio stops the lines on the letters before trailing spaces even
      // at a hard break or the end of the paragraph.
      list.push({ ...part, ...(hangs && (!filled.ends || visio) && { fragment: { ...part.fragment, hangs } }), ...(Math.abs(lead) > 0.001 && { lead }) });
      if (placed[stop - 1]!.hyphen) {
        const { fragment, ...rest } = list.pop()!, hyphen = this.filler.hyphenWidth(item);
        list.push({ ...rest, fragment: { ...fragment, width: fragment.width - hyphen } });
        list.push({ ...rest, fragment: { ...fragment, start: end, end, text: '-', width: hyphen, spacing: undefined,
          wordSpacing: undefined } });
      }
      i = stop;
    }
    return { list, justified: spread !== undefined };
  }

  private partOf(item: Item, start: number, end: number, width: number, level: number, extra: Extra | undefined,
    tab: TabStop | undefined): Part {
    const { style, inline, font, options, part = inline } = item, scene = 'scene' in part ? part.scene : undefined, isText = item.kind === 'text';
    const spacing = (item.spacing ?? style.spacing ?? 0) + (extra?.spacing ?? 0), leader = tab?.leader && LEADERS[tab.leader];
    const text = isText ? item.shows ?? this.analysis.shown.slice(start, end) : '', drawn = isText && item.shows === undefined ? partJoined(this.analysis.shown, start, end) : text;
    const fragment: Part['fragment'] = {
      kind: item.kind, start, end, width, style,
      ...(isText && { text, ...(drawn !== text && { drawn }), features: options.features }),
      ...((isText || item.kind === 'tab') && { font, metrics: item.metrics }), ...(options.language !== style.language && { language: options.language }),
      ...(leader && { leader: this.leaderOf(item, leader, width) }),
      ...(level & 1 && { rtl: true }), ...(spacing && { spacing }), ...(extra?.wordSpacing && { wordSpacing: extra.wordSpacing }),
      ...(item.upright && { upright: true,
        letterWidths: this.analysis.letterWidths(item, item.shows ?? this.analysis.shown.slice(start, end)) }),
      ...(item.whole && { parts: item.whole.parts }),
      ...('embed' in inline && { embed: inline.embed }), ...(scene && { scene }),
    };
    const extent = extentOf(item, this.mode);
    return { fragment, level, extent, raise: raiseOf(item, extent) };
  }

  // The room that a letter leaves in its unit of the grid, or in as many as it takes with what is between letters.
  private besideLetter({ font, options, style, spacing = style.spacing ?? 0 }: Item, start: number, end: number, width: number): number {
    const text = this.analysis.shown.slice(start, end);
    return (width - this.options.fonts.width(text, font, options) * (style.scale ?? 1)) / (letterCount(text) || 1) - spacing;
  }

  private leaderOf(item: Item, char: string, room: number): Fragment['leader'] {
    const width = this.analysis.measureText(item, char), count = repetitions(room, width);
    return { text: char.repeat(count), width: count ? width * count : 0 };
  }

  // ---- justification ----

  // Whether a line that ends like this is stretched to the full width, and at which places.
  private stretchOf(ends: Line['ends'], placed?: readonly Placed[]): 'spaces' | 'letters' | undefined {
    const { align, compatibility, grid, wrap } = this.paragraph;
    if (grid?.characters) return undefined;                  // letters stay in their units
    if (this.mode === 'slides' || this.mode === 'visio') {
      if (wrap === false || (ends === 'paragraph' && align !== 'distribute')) return undefined;
      // Thai distribution stretches Thai letters on lines without spaces. Ordinary distribution keeps them together.
      if (align === 'distribute' || align === 'thaiDistribute') {
        const line = placed?.length ? this.analysis.text.slice(placed[0]!.piece.start, placed.at(-1)!.piece.end).trim() : '';
        if (/\p{Script=Thai}/u.test(line)) return align === 'thaiDistribute' && !countSpaces(line) ? 'letters' : 'spaces';
        return align === 'distribute' ? 'letters' : 'spaces';
      }
      return align?.startsWith('justify') ? 'spaces' : undefined;
    }
    if (align === 'distribute') return 'letters';
    if (ends === 'paragraph' || (ends && !compatibility?.expandBrokenLines)) return undefined;
    return align === 'thaiDistribute' ? 'letters' : align?.startsWith('justify') ? 'spaces' : undefined;
  }

  private stretchesLetters = ({ piece: { item } }: Placed, stretch: 'spaces' | 'letters'): boolean =>
    item.kind === 'text' && (stretch === 'letters' || this.isStretched(item));
  private isStretched = ({ eastAsian }: Item): boolean => eastAsian && this.paragraph.compatibility?.stretchesEastAsian !== false;

  // Nothing is added after the last letter, so it must not be in one part with those before it.
  private splitLast({ piece, x, width, ...rest }: Placed): [Placed, Placed] | undefined {
    if (piece.end - piece.start < 2) return undefined;
    const text = this.analysis.shown.slice(piece.start, piece.end);
    let length = 1;
    if (!PLAIN.test(text)) for (const letter of graphemes(text)) length = letter.length;
    const at = piece.end - length, hyphen = rest.hyphen ? this.filler.hyphenWidth(piece.item) : 0;
    if (at <= piece.start) return undefined;
    const last = this.analysis.measure(piece.item, at, piece.end) + hyphen;
    const before = { ...rest, hyphen: false, piece: { ...piece, end: at }, x, width: width - last };
    return [before, { ...rest, piece: { ...piece, start: at }, x: x + width - last, width: last }];
  }

  // In Visio a distributed line never separates the letters of a Hebrew
  // or Arabic word. A Latin letter touching it stays beside it too. A
  // space between words can still expand. Only text after the last tab
  // participates, and the tab or a line break can get a share of its own.
  private mixedSpread(placed: readonly Placed[], trailing: number, room: number, stretch: 'spaces' | 'letters'):
    { placed: readonly Placed[]; spread?: Spread } {
    if (room <= 0) return { placed };
    let from = 0;
    for (let i = 0; i < trailing; i++) if (placed[i]!.piece.item.kind === 'tab') from = i + 1;
    if (from >= trailing) return { placed };
    const { text, shown, baseLevel } = this.analysis, letters = stretch === 'letters';
    const result = placed.slice(0, from), fixed = new Set<number>();
    let places = 0, mixed = false;
    for (let i = from; i < trailing; i++) {
      const one = placed[i]!, { piece: { item, start, end } } = one;
      if (item.level % 2) {
        mixed = true;
        fixed.add(result.length);
      } else if (item.kind === 'text') {
        const last = text[end - 1]!, space = last === ' ' || last === '\u00a0';
        const joined = i + 1 < trailing && placed[i + 1]!.piece.item.level % 2 && !space;
        const count = letters ? letterCount(shown.slice(start, end)) : countSpaces(text.slice(start, end));
        places += count;
        if (count && (letters || space) && (joined || i + 1 === trailing)) {
          places--;
          const pair = this.splitLast(one);
          if (pair) result.push(pair[0]);
          fixed.add(result.length);
          result.push(pair ? pair[1] : one);
          continue;
        }
      }
      result.push(one);
    }
    const before = !!baseLevel && mixed && (from > 0 || text[placed[from]!.piece.start - 1] === '\v');
    if (before) places++;
    if (baseLevel && placed[trailing - 1]!.piece.item.level % 2) places++;
    if (places <= 0) return { placed };
    for (let i = trailing; i < placed.length; i++) result.push(placed[i]!);
    return { placed: result, spread: { from, last: -1, each: room / places, letters, before, fixed } };
  }

  // How much goes to each place where the line can be stretched. Only what is after the last tab is.
  private spread(placed: readonly Placed[], trailing: number, room: number, stretch: 'spaces' | 'letters',
    squeezed?: Filled['squeezed']): Spread | undefined {
    if (room === 0 || (room < 0 && !squeezed)) return undefined;
    let from = 0, places = 0;
    for (let i = 0; i < trailing; i++) if (placed[i]!.piece.item.kind === 'tab') from = i + 1;
    if (this.mode === 'slides') while (from < trailing && isBlank(placed[from]!)) from++;
    const last = trailing && this.stretchesLetters(placed[trailing - 1]!, stretch) ? trailing - 1 : -1;
    for (let i = from; i < trailing; i++) {
      const { piece } = placed[i]!;
      if (i === last) continue;
      if (squeezed === 'given' && !this.analysis.spaceGives(piece.item)) continue;
      if (this.stretchesLetters(placed[i]!, stretch)) places += letterCount(this.analysis.shown.slice(piece.start, piece.end));
      else places += countSpaces(this.analysis.text.slice(piece.start, piece.end));
    }
    return places > 0 ? { from, last, each: room / places, letters: stretch === 'letters', ...(squeezed === 'given' && { onlyGiving: true }) } : undefined;
  }

  private spreadOver(item: Item, start: number, end: number, { each, letters, onlyGiving }: Spread): Extra | undefined {
    if (item.kind !== 'text' || (onlyGiving && !this.analysis.spaceGives(item))) return undefined;
    const text = this.analysis.shown.slice(start, end);
    if (letters || this.isStretched(item)) return { spacing: each, width: each * letterCount(text) };
    const spaces = countSpaces(text);
    return spaces ? { wordSpacing: each, width: each * spaces } : undefined;
  }
}

interface Placement { readonly x: number; readonly end: number; readonly extent: Extent; readonly part: Part }
// `last`: the letter nothing is added to
interface Spread {
  readonly from: number;
  readonly last: number;
  readonly each: number;
  readonly letters: boolean;
  readonly onlyGiving?: true;
  readonly before?: boolean;
  readonly fixed?: ReadonlySet<number>;
}
interface Extra { readonly width: number; readonly spacing?: number; readonly wordSpacing?: number }

function raiseOf({ kind, style: { shift } }: Item, { ascent }: Extent): number {
  if (!shift || (kind === 'object' && shift.scale !== 1)) return 0; // a picture is raised, as formulas in old documents are, but not superscript
  return shift.withinLine ? Math.min(shift.raise, ascent / shift.scale - ascent) : shift.raise;
}

// Pieces of one item that are not drawn in one: letters with marks over them, and words underlined each on its own.
const standsAlone = ({ piece: a, x, width }: Placed, { piece: b, x: next }: Placed): boolean => Math.abs(next - x - width) > 0.001
  || hasEmphasis(a.item.style)
  || (a.space !== b.space && a.item.style.underline?.style === 'words');

// What does not count for the height of a line in Word, whatever its size: blanks, tabs and the break at its end.
const isBetween = ({ item, space }: Piece): boolean => space || item.kind === 'tab' || item.kind === 'break';
const isBlank = ({ piece }: Placed): boolean => hangsAtEnd(piece) || piece.item.kind === 'mark' || piece.item.kind === 'break';

function extentOf(item: Item, mode: Parameters<typeof fontExtent>[1]): Extent {
  const { inline, part = inline } = item;
  return item.kind === 'object' && 'width' in part ? { ascent: part.ascent, descent: part.descent }
    : fontExtent(item.metrics, mode);
}

// One that the layout has put there: it stands for no character of the text.
const endsWithHyphen = ({ fragments, end }: Line): boolean =>
  fragments.some(({ kind, start, end: to, text }) => kind === 'text' && start === end && to === end && text === '-');

const barAt = ({ mark }: LayoutParagraph, start: number): Part =>
  ({ fragment: { kind: 'mark', bar: true, start, end: start, style: mark, width: 0 }, level: 0, extent: NOTHING, raise: 0 });
