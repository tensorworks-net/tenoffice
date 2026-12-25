// Filling a stretch of a line with pieces: how many fit, where tabs lead, and where a word is divided if it has to be.
// Places are measured along the direction of the paragraph, from the edge of the text area where its lines start: from
// the right in a paragraph that runs right to left.
import type { TabStop } from '../properties.ts';
import type { LayoutParagraph } from '../layout.ts';
import { breakKind, type Analysis, type Item, type Piece } from './analyze.ts';
import { graphemes } from './characters.ts';

// What a line starts with: a piece, or what is left of one that was divided.
export interface Cursor {
  readonly index: number;
  readonly rest?: Piece;
}

export interface Placed {
  readonly piece: Piece;
  readonly index: number;
  readonly x: number;
  readonly width: number;
  readonly tab?: TabStop;
  readonly hyphen?: boolean;              // the word goes on in the next line
}

export interface Filled {
  readonly placed: readonly Placed[];
  readonly end: number;                   // where the last piece ends, spaces at the end of the line not counted
  readonly next: Cursor;
  readonly ends?: 'paragraph' | 'line' | 'page' | 'column';
}

// A twentieth of a point is as fine as Word measures.
export const TOLERANCE = 0.05;
const DEFAULT_TAB = 36;
const HANGS = /^[、。，．､｡,.]$/;         // punctuation that may stand in the margin

export interface FillOptions {
  readonly start: number;
  readonly limit: number;                 // where the text has to end
  readonly edge: number;                  // the end of the text area, which tab stops may reach
  readonly first: boolean;                // of the paragraph's lines
  readonly mayFail: boolean;              // there are other places to try before a word is divided
}

export class Filler {
  private readonly paragraph: LayoutParagraph;
  private readonly analysis: Analysis;
  private readonly stops: readonly TabStop[];
  private readonly hyphens = new Map<Item, number>();

  constructor(paragraph: LayoutParagraph, analysis: Analysis) {
    this.paragraph = paragraph;
    this.analysis = analysis;
    this.stops = (paragraph.tabs ?? []).filter(({ align }) => align !== 'clear' && align !== 'bar').sort((a, b) => a.at - b.at);
  }

  // The place in the pieces of an offset into the text.
  cursorAt(offset: number): Cursor {
    const { pieces } = this.analysis;
    const index = pieces.findIndex((piece) => piece.end > offset);
    if (index < 0) return { index: pieces.length };
    const piece = pieces[index]!;
    return piece.start < offset ? { index, rest: this.part(piece, offset, piece.end) } : { index };
  }

  fill(from: Cursor, options: FillOptions): Filled {
    const { pieces, shown } = this.analysis, { start, limit, mayFail } = options;
    const placed: Placed[] = [];
    let x = start;
    for (let index = from.index; index < pieces.length; index++) {
      const piece = index === from.index && from.rest ? from.rest : pieces[index]!, { item } = piece;
      if (item.kind === 'break') {
        placed.push({ piece, index, x, width: 0 });
        return { placed, end: endOf(placed, start), next: { index: index + 1 }, ends: breakKind(this.analysis.text[piece.start]!)! };
      }
      if (item.kind === 'tab') {
        const tab = this.nextTab(x, index, options);
        if (!tab) return { placed, end: endOf(placed, start), next: { index } };
        placed.push({ piece, index, x, width: tab.x - x, tab: tab.stop });
        x = tab.x;
        continue;
      }
      const previous = placed.at(-1)?.piece;
      const width = piece.width + (previous?.item === item ? piece.join : 0);
      if (piece.space || item.kind === 'mark' || x + width <= limit + TOLERANCE) {
        placed.push({ piece, index, x, width });
        x += width;
        continue;
      }
      if (this.paragraph.hangingPunctuation && placed.length && piece.end - piece.start === 1 && HANGS.test(shown[piece.start]!)) {
        placed.push({ piece, index, x, width });
        return { placed, end: x, next: { index: index + 1 }, ...(index + 1 === pieces.length && { ends: 'paragraph' as const }) };
      }
      return this.breakLine(placed, piece, index, x, limit, start, mayFail);
    }
    return { placed, end: endOf(placed, start), next: { index: pieces.length }, ends: 'paragraph' };
  }

  // The piece does not fit after what is placed. Where the line ends instead.
  private breakLine(placed: Placed[], piece: Piece, index: number, x: number, limit: number, start: number, mayFail: boolean): Filled {
    const done = (count: number, next: Cursor): Filled => ({ placed: placed.slice(0, count), end: endOf(placed.slice(0, count), start), next });
    const hyphenated = this.hyphenate(piece, x, limit);
    if (hyphenated) {
      const width = hyphenated.width + this.hyphenWidth(piece.item);
      return { placed: [...placed, { piece: hyphenated, index, x, width, hyphen: true }], end: x + width, next: { index, rest: this.part(piece, hyphenated.end, piece.end) } };
    }
    if (piece.breakBefore && placed.length && !this.softHyphenPasses(placed, placed.length, limit)) return this.endWithHyphen(done(placed.length, { index }));
    for (let i = placed.length - 1; i > 0; i--) {
      if (placed[i]!.piece.breakBefore && !this.softHyphenPasses(placed, i, limit)) return this.endWithHyphen(done(i, { index: placed[i]!.index }));
    }
    if (mayFail) return { placed: [], end: start, next: { index: placed[0]?.index ?? index } };
    // No place to break: as many letters as there is room for, and at least one.
    const split = piece.item.kind === 'text' && piece.item.shows === undefined ? this.divide(piece, limit - x, !placed.some((p) => p.width > 0)) : undefined;
    if (split) {
      const width = split.width;
      placed.push({ piece: split, index, x, width });
      return { placed, end: x + width, next: split.end < piece.end ? { index, rest: this.part(piece, split.end, piece.end) } : { index: index + 1 } };
    }
    if (placed.some((p) => p.width > 0)) return done(placed.length, { index });
    placed.push({ piece, index, x, width: piece.width });
    const last = index + 1 === this.analysis.pieces.length;
    return { placed, end: x + piece.width, next: { index: index + 1 }, ...(last && { ends: 'paragraph' as const }) };
  }

  // ---- hyphens ----

  hyphenWidth(item: Item): number {
    let width = this.hyphens.get(item);
    if (width === undefined) this.hyphens.set(item, (width = this.analysis.measureText(item, '-')));
    return width;
  }

  private endsWithSoftHyphen = ({ piece }: Placed): boolean => piece.item.kind === 'text' && this.analysis.text[piece.end - 1] === '\u00ad';

  // Whether ending the line after an optional hyphen would make it too long, for then the hyphen shows.
  private softHyphenPasses(placed: readonly Placed[], count: number, limit: number): boolean {
    const last = placed[count - 1]!;
    return this.endsWithSoftHyphen(last) && last.x + last.width + this.hyphenWidth(last.piece.item) > limit + TOLERANCE;
  }

  private endWithHyphen(line: Filled): Filled {
    const last = line.placed.at(-1)!;
    if (!this.endsWithSoftHyphen(last)) return line;
    const width = last.width + this.hyphenWidth(last.piece.item);
    return { ...line, placed: [...line.placed.slice(0, -1), { ...last, width, hyphen: true }], end: last.x + width };
  }

  // The longest beginning of a word that fits with a hyphen, by the paragraph's dictionary.
  private hyphenate(piece: Piece, x: number, limit: number): Piece | undefined {
    const { hyphenate } = this.paragraph;
    if (!hyphenate || piece.item.kind !== 'text' || piece.item.shows !== undefined) return undefined;
    const [word] = /^[\p{L}\p{M}]+/u.exec(this.analysis.shown.slice(piece.start, piece.end).replace(/^\P{L}+/u, '')) ?? [];
    if (!word || word.length < 5) return undefined;
    const from = this.analysis.shown.indexOf(word, piece.start), room = limit + TOLERANCE - x - this.hyphenWidth(piece.item);
    for (const position of [...hyphenate(word, piece.item.style.language)].sort((a, b) => b - a)) {
      const part = this.part(piece, piece.start, from + position);
      if (part.width <= room) return part;
    }
    return undefined;
  }

  // ---- parts of words ----

  private part(piece: Piece, start: number, end: number): Piece {
    return { ...piece, start, end, join: 0, breakBefore: start === piece.start && piece.breakBefore, width: this.analysis.measure(piece.item, start, end) };
  }

  // The longest beginning of a piece that fits into a width. `force`: one letter, though it does not.
  private divide(piece: Piece, room: number, force: boolean): Piece | undefined {
    const ends: number[] = [];
    let at = piece.start;
    for (const letter of graphemes(this.analysis.text.slice(piece.start, piece.end))) ends.push((at += letter.length));
    let low = -1, high = ends.length - 1;                     // `low` fits, what is beyond `high` does not
    while (low < high) {
      const middle = (low + high + 1) >> 1;
      if (this.analysis.measure(piece.item, piece.start, ends[middle]!) <= room + TOLERANCE) low = middle;
      else high = middle - 1;
    }
    if (low < 0 && !force) return undefined;
    return this.part(piece, piece.start, ends[Math.max(0, low)]!);
  }

  // ---- tabs ----

  // Where the text after a tab at `x` goes, or undefined if that is on the next line.
  private nextTab(x: number, index: number, { limit, edge, first }: FillOptions): { readonly x: number; readonly stop: TabStop } | undefined {
    const { inline } = this.analysis.pieces[index]!.item;
    const stop = 'tab' in inline ? inline.tab : this.stopAfter(x, first);
    const align = stop.align ?? 'start';
    if (align === 'start') return stop.at > Math.max(limit, edge) + TOLERANCE ? undefined : { x: Math.max(x, stop.at), stop };
    const before = this.widthAfter(index + 1, align === 'decimal');
    const place = align === 'center' ? Math.min(stop.at - before / 2, Math.max(limit, edge) - before) : stop.at - before;
    return { x: Math.max(x, place), stop };
  }

  // The next stop of the paragraph: one that is set, the indent of a hanging paragraph, or one of the regular ones, which
  // go on after the last that is set.
  stopAfter(x: number, first = true): TabStop {
    const { stops, paragraph } = this;
    const set = stops.find(({ at }) => at > x + TOLERANCE);
    const indent = paragraph.indentStart ?? 0, hangs = first && (paragraph.indentFirst ?? 0) < 0 && indent > x + TOLERANCE;
    if (hangs && (!set || indent <= set.at)) return { at: indent };
    if (set) return set;
    const size = paragraph.defaultTabSize || DEFAULT_TAB;
    return { at: (Math.floor((x + TOLERANCE) / size) + 1) * size };
  }

  // How wide the text up to the next tab or the end of the line is, or up to its decimal point.
  private widthAfter(from: number, decimal: boolean): number {
    const { pieces, shown } = this.analysis;
    let width = 0, spaces = 0;
    for (let index = from; index < pieces.length; index++) {
      const piece = pieces[index]!;
      if (piece.item.kind === 'tab' || piece.item.kind === 'break') return width + (piece.item.kind === 'tab' ? spaces : 0);
      if (decimal && piece.item.kind === 'text') {
        const point = decimalPoint(shown.slice(piece.start, piece.end));
        if (point >= 0) return width + spaces + this.analysis.measure(piece.item, piece.start, piece.start + point);
      }
      const own = piece.width + (index > from && pieces[index - 1]!.item === piece.item ? piece.join : 0);
      if (piece.space) spaces += own;
      else { width += spaces + own; spaces = 0; }
    }
    return width;
  }
}

// Where the number in a text has its decimal point: the last point or comma after a digit.
function decimalPoint(text: string): number {
  const match = /\d[\d.,\u00a0'’]*/.exec(text) ?? /[.,]\d+/.exec(text);
  if (!match) return -1;
  const at = Math.max(match[0].lastIndexOf('.'), match[0].lastIndexOf(','));
  return at < 0 ? match.index + match[0].length : match.index + at;
}

function endOf(placed: readonly Placed[], start: number): number {
  for (let i = placed.length - 1; i >= 0; i--) {
    const { piece, x, width } = placed[i]!;
    if (!piece.space && piece.item.kind !== 'mark' && piece.item.kind !== 'break') return x + width;
  }
  return start;
}
