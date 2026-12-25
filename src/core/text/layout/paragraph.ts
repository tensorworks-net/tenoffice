// Breaks a paragraph into lines and places everything in them.
import { isSymbolFont, symbolText } from '../../fonts/symbols.ts';
import type { FontMetrics } from '../../fonts/fonts.ts';
import type { Fragment, LayoutOptions, LayoutParagraph, Line, ParagraphLayout } from '../layout.ts';
import type { TabStop } from '../properties.ts';
import { visualOrder } from '../unicode/bidi.ts';
import { analyze, settingOf, type Analysis, type Item } from './analyze.ts';
import { Filler, TOLERANCE, type Cursor, type Filled, type Placed } from './fill.ts';
import { fontExtent, lineBox, type Extent } from './height.ts';
import { letterCount } from './characters.ts';

export function layoutParagraph(paragraph: LayoutParagraph, options: LayoutOptions): ParagraphLayout {
  return new ParagraphLayouter(paragraph, options).run();
}

// A stretch of a line with text in it: places from the start of the text area, as in fill.ts.
interface Segment {
  readonly filled: Filled;
  readonly start: number;
  readonly limit: number;
}

// A part of a segment that will be one fragment.
interface Part {
  readonly fragment: Omit<Fragment, 'x' | 'y' | 'height' | 'baseline'>;
  readonly level: number;
  readonly extent: Extent;                 // what a selection covers, about the fragment's own baseline
  readonly raise: number;
}

const NOTHING: Extent = { ascent: 0, descent: 0 };
const NO_LIMIT = 1e7;

class ParagraphLayouter {
  private readonly paragraph: LayoutParagraph;
  private readonly options: LayoutOptions;
  private readonly analysis: Analysis;
  private readonly filler: Filler;
  private readonly lines: Line[] = [];
  private widest = 0;

  constructor(paragraph: LayoutParagraph, options: LayoutOptions) {
    this.paragraph = paragraph;
    this.options = options;
    this.analysis = analyze(paragraph, options.fonts, options.vertical);
    this.filler = new Filler(paragraph, this.analysis);
  }

  run(): ParagraphLayout {
    const { paragraph, options, filler } = this;
    let cursor = options.from ? filler.cursorAt(options.from) : { index: 0 };
    let top = 0, first = !options.from, ends: Line['ends'];
    do {
      const found = this.findPlace(cursor, top, first);
      const line = this.place(found.segments, found.top, first, found.label);
      this.lines.push(line);
      top = line.top + line.height;
      cursor = found.next;
      ends = line.ends;
      first = false;
    } while (ends !== 'paragraph');
    return { paragraph, lines: this.lines, height: top, width: this.widest };
  }

  // ---- where a line goes and what is in it ----

  private findPlace(cursor: Cursor, top: number, first: boolean): { readonly segments: readonly Segment[]; readonly top: number; readonly next: Cursor; readonly label: readonly Placement[] } {
    const { options, paragraph } = this, { region } = options, width = paragraph.wrap === false ? NO_LIMIT : options.width;
    let height = this.expectedHeight(cursor, first), tries = 0;
    for (;;) {
      const free = region ? region((options.top ?? 0) + top, height) : undefined;
      const spans = free ? (paragraph.rtl ? free.spans.map(({ x, width }) => ({ x: options.width - x - width, width })).reverse() : free.spans) : [{ x: 0, width }];
      const next = free?.next === undefined ? undefined : free.next - (options.top ?? 0);
      const canMove = next !== undefined && next > top;
      if (!spans.length) { top = canMove ? next : top + height; continue; }

      const segments: Segment[] = [];
      let at = cursor, label: readonly Placement[] = [], ended = false;
      for (const [i, span] of spans.entries()) {
        const indent = (paragraph.indentStart ?? 0) + (first ? paragraph.indentFirst ?? 0 : 0);
        let start = Math.max(indent, span.x);
        const limit = Math.min(span.x + span.width, width - (paragraph.indentEnd ?? 0));
        if (first && !segments.length) { label = this.placeLabel(start, limit); start = label.at(-1)?.end ?? start; }
        const filled = filler(this.filler, at, { start, limit, edge: span.x + span.width, first, mayFail: canMove || i < spans.length - 1 || segments.length > 0 });
        if (!filled.placed.length && !filled.ends && (canMove || i < spans.length - 1 || segments.length)) continue;
        segments.push({ filled, start, limit });
        at = filled.next;
        if (filled.ends) { ended = true; break; }
      }
      if (!segments.length && !ended) { top = next!; continue; }
      const box = this.boxOf(segments, first, label);
      if (region && box.height > height + TOLERANCE && tries++ < 4) { height = box.height; continue; }
      return { segments, top, next: at, label };
    }
  }

  private expectedHeight({ index }: Cursor, first: boolean): number {
    const piece = this.analysis.pieces[index];
    return lineBox(fontExtent(piece?.item.metrics ?? this.analysis.mark, this.mode), this.paragraph, first).height;
  }

  private get mode() { return this.paragraph.compatibility?.lineHeight ?? 'word'; }

  // ---- the label ----

  private placeLabel(start: number, limit: number): readonly Placement[] {
    const { label, compatibility } = this.paragraph, { fonts } = this.options;
    if (!label || (!label.text && label.width === undefined)) return [];
    const { style } = label;
    const family = style.font.symbol ?? style.font.latin;
    const text = label.text && isSymbolFont(family) && fonts.resolve(family) !== family ? symbolText(family, label.text) : label.text;
    const { font, options: features } = settingOf(style);
    const width = label.width ?? (text ? fonts.width(text, font, features) * (style.scale ?? 1) + (style.spacing ?? 0) * letterCount(text) : 0);
    const x = label.align === 'end' ? start - width : label.align === 'center' ? start - width / 2 : start;
    const extent = label.height === undefined ? fontExtent(fonts.metrics(font, text), this.mode) : { ascent: label.height, descent: 0 };
    const common = { start: 0, end: 0, style };
    const placements: Placement[] = [{
      x, end: x + width, extent,
      part: {
        fragment: { ...common, kind: 'label', width, ...(label.image !== undefined ? { image: label.image } : { text: text ?? '', font, features: features.features }) },
        level: this.analysis.baseLevel, extent, raise: style.shift?.raise ?? 0,
      },
    }];
    let end = x + width;
    if (label.follow === 'space') end += fonts.width(' ', font, features);
    else if (label.follow !== 'nothing') {
      const stop: TabStop = label.tab !== undefined ? { at: label.tab } : compatibility?.lineHeight === 'slides' ? { at: this.paragraph.indentStart ?? 0 } : this.filler.stopAfter(end);
      if (stop.at > end && stop.at <= limit) end = stop.at;
    }
    if (end > x + width) placements.push({ x: x + width, end, extent: NOTHING, part: { fragment: { ...common, kind: 'label', width: end - x - width }, level: this.analysis.baseLevel, extent: NOTHING, raise: 0 } });
    return placements;
  }

  // ---- height ----

  private boxOf(segments: readonly Segment[], first: boolean, label: readonly Placement[]) {
    let ascent = 0, descent = 0, some = false;
    const add = (extent: Extent, raise = 0): void => {
      ascent = Math.max(ascent, extent.ascent + raise);
      descent = Math.max(descent, extent.descent - raise);
      some = true;
    };
    for (const { filled } of segments) {
      for (const { piece: { item } } of filled.placed) {
        if (item.kind !== 'mark') add(extentOf(item, this.mode), item.kind === 'object' ? 0 : item.style.shift?.raise);
      }
    }
    if (!some) add(fontExtent(this.analysis.mark, this.mode));
    for (const { extent, part } of label) if (extent !== NOTHING) add(extent, part.raise);
    return lineBox({ ascent, descent }, this.paragraph, first);
  }

  // ---- a line ----

  private place(segments: readonly Segment[], top: number, first: boolean, label: readonly Placement[]): Line {
    const { paragraph, analysis, options } = this;
    const box = this.boxOf(segments, first, label);
    const placedAll = segments.flatMap(({ filled }) => filled.placed);
    const { ends } = segments.at(-1)!.filled;
    const last = placedAll.at(-1)?.piece;
    const start = placedAll[0]?.piece.start ?? this.lines.at(-1)?.end ?? options.from ?? 0, end = last?.end ?? start;

    const fragments: Fragment[] = [];
    const emit = (part: Part, x: number): void => {
      const baseline = box.baseline - part.raise;
      fragments.push({ ...part.fragment, x, y: baseline - part.extent.ascent, height: part.extent.ascent + part.extent.descent, baseline });
    };
    const physical = (from: number, to: number): number => (paragraph.rtl ? options.width - to : from);
    for (const { x, end: labelEnd, part } of label) emit(part, physical(x, labelEnd));

    let left = Infinity, right = -Infinity;
    for (const { filled, start: from, limit } of segments) {
      const parts = this.partsOf(filled, limit, ends);
      const used = filled.end - from, room = limit - from - used;
      const shift = this.shiftOf(room, parts.justified);
      const widths = parts.list.reduce((sum, part) => sum + part.fragment.width, 0);
      const x = physical(from + shift, from + shift + widths);
      let at = x;
      for (const i of analysis.baseLevel || parts.list.some(({ level }) => level) ? visualOrder(parts.list.map(({ level }) => level)) : parts.list.keys()) {
        emit(parts.list[i]!, at);
        at += parts.list[i]!.fragment.width;
      }
      const length = parts.justified ? limit - from : used, edge = physical(from + shift, from + shift + length);
      left = Math.min(left, edge);
      right = Math.max(right, edge + length);
      this.widest = Math.max(this.widest, from + Math.max(0, used) + (paragraph.indentEnd ?? 0));
    }
    for (const stop of paragraph.tabs ?? []) if (stop.align === 'bar') emit(barAt(paragraph, start), physical(stop.at, stop.at));
    return { start, end, top, ...box, x: left, width: right - left, fragments, ...(ends && { ends }) };
  }

  private shiftOf(room: number, justified: boolean): number {
    const { align = 'start', rtl, wrap } = this.paragraph;
    if (justified || (room < 0 && wrap !== false)) return 0;
    if (align === 'center') return room / 2;
    const end = align === 'end' || align === (rtl ? 'left' : 'right');
    return end ? room : 0;
  }

  // The pieces of a segment put together to what will be drawn as one, in the order of the text, with the room left
  // over spread among them if the line is to be justified.
  private partsOf(filled: Filled, limit: number, ends: Line['ends']): { readonly list: readonly Part[]; readonly justified: boolean } {
    const { placed } = filled, { baseLevel } = this.analysis;
    let trailing = placed.length;                             // from here on there are only spaces
    while (trailing > 0 && isBlank(placed[trailing - 1]!)) trailing--;
    const spread = this.justification(placed, trailing, limit - filled.end, ends);

    const list: Part[] = [];
    for (let i = 0; i < placed.length; ) {
      const { piece: { item, start }, tab } = placed[i]!, hangs = i >= trailing;
      let stop = i + 1, width = placed[i]!.width;
      while (stop < placed.length && placed[stop]!.piece.item === item && stop >= trailing === hangs && stop !== spread?.alone) width += placed[stop++]!.width;
      const end = placed[stop - 1]!.piece.end, inside = spread !== undefined && i >= spread.from && !hangs;
      const extra = inside ? this.spreadOver(item, start, end, spread, i === spread.alone) : undefined;
      list.push(this.partOf(item, start, end, width + (extra?.width ?? 0), hangs ? baseLevel : item.level, extra, tab));
      if (placed[stop - 1]!.hyphen) {
        const { fragment, ...rest } = list.pop()!, hyphen = this.filler.hyphenWidth(item);
        list.push({ ...rest, fragment: { ...fragment, width: fragment.width - hyphen } });
        list.push({ ...rest, fragment: { ...fragment, start: end, end, text: '-', width: hyphen, spacing: undefined, wordSpacing: undefined } });
      }
      i = stop;
    }
    return { list, justified: spread !== undefined };
  }

  private partOf(item: Item, start: number, end: number, width: number, level: number, extra: Extra | undefined, tab: TabStop | undefined): Part {
    const { style, inline, font, options } = item, isText = item.kind === 'text';
    const spacing = (style.spacing ?? 0) + (extra?.spacing ?? 0);
    const fragment: Part['fragment'] = {
      kind: item.kind, start, end, width, style,
      ...(isText && { text: item.shows ?? this.analysis.shown.slice(start, end), font, features: options.features }),
      ...(level & 1 && { rtl: true }), ...(spacing && { spacing }), ...(extra?.wordSpacing && { wordSpacing: extra.wordSpacing }),
      ...(item.upright && { upright: true }), ...(tab?.leader && tab.leader !== 'none' && { leader: tab.leader }),
      ...('embed' in inline && { embed: inline.embed }), ...('scene' in inline && inline.scene && { scene: inline.scene }),
    };
    return { fragment, level, extent: extentOf(item, this.mode), raise: item.kind === 'object' ? 0 : style.shift?.raise ?? 0 };
  }

  // ---- justification ----

  // How much goes to each place where the line can be stretched, or undefined if the line is not to be justified. Only
  // what is after the last tab is stretched.
  private justification(placed: readonly Placed[], trailing: number, room: number, ends: Line['ends']): Spread | undefined {
    const { align, compatibility } = this.paragraph;
    const letters = align === 'distribute' || align === 'thaiDistribute';
    if (align !== 'justify' && align !== 'justifyLow' && !letters) return undefined;
    if (align !== 'distribute' && (ends === 'paragraph' || (ends && !compatibility?.expandBrokenLines))) return undefined;
    if (room <= 0) return undefined;
    let from = 0;
    for (let i = 0; i < trailing; i++) if (placed[i]!.piece.item.kind === 'tab') from = i + 1;
    let places = 0, alone = -1;
    for (let i = from; i < trailing; i++) {
      const { piece } = placed[i]!, { item } = piece;
      if (item.kind !== 'text') continue;
      const count = letters || item.eastAsian ? letterCount(this.analysis.shown.slice(piece.start, piece.end)) : piece.space ? piece.end - piece.start : 0;
      places += count;
      alone = count && !piece.space ? i : -1;
    }
    // After the last letter nothing is added, so if it could be stretched it stands alone.
    if (alone === trailing - 1 && alone >= 0) places -= letterCount(this.analysis.shown.slice(placed[alone]!.piece.start, placed[alone]!.piece.end));
    else alone = -1;
    return places > 0 ? { from, each: room / places, letters, alone } : undefined;
  }

  private spreadOver(item: Item, start: number, end: number, { each, letters }: Spread, alone: boolean): Extra | undefined {
    if (item.kind !== 'text' || alone) return undefined;
    const text = this.analysis.shown.slice(start, end);
    if (letters || item.eastAsian) return { spacing: each, width: each * letterCount(text) };
    const spaces = text.split(' ').length - 1;
    return spaces ? { wordSpacing: each, width: each * spaces } : undefined;
  }
}

interface Placement { readonly x: number; readonly end: number; readonly extent: Extent; readonly part: Part }
interface Spread { readonly from: number; readonly each: number; readonly letters: boolean; readonly alone: number }
interface Extra { readonly width: number; readonly spacing?: number; readonly wordSpacing?: number }

const isBlank = ({ piece }: Placed): boolean => piece.space || piece.item.kind === 'mark' || piece.item.kind === 'break';

function extentOf(item: Item, mode: 'word' | 'slides' | 'cells'): Extent {
  const { inline } = item;
  return item.kind === 'object' && 'width' in inline ? { ascent: inline.ascent, descent: inline.descent } : fontExtent(item.metrics as FontMetrics, mode);
}

const barAt = ({ mark }: LayoutParagraph, start: number): Part => ({ fragment: { kind: 'mark', bar: true, start, end: start, style: mark, width: 0 }, level: 0, extent: NOTHING, raise: 0 });

const filler = (filling: Filler, at: Cursor, options: Parameters<Filler['fill']>[1]): Filled => filling.fill(at, options);
