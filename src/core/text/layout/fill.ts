// Filling a stretch of a line with pieces: how many fit, where tabs lead, and where a word is divided if it has to be.
// Places are measured along the direction of the paragraph, from the edge of the text area where its lines start: from
// the right in a paragraph that runs right to left.
import type { TabStop } from '../properties.ts';
import type { LayoutParagraph } from '../layout.ts';
import { breakKind, frameOf, HANGS, hangs as hangsAtEnd, type Analysis, type Item, type Piece } from './analyze.ts';
import { countSpaces, graphemes } from './characters.ts';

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
  readonly hangs?: boolean;               // in the margin
}

export interface Filled {
  readonly placed: readonly Placed[];
  readonly end: number;                   // where the last piece ends, spaces at the end of the line not counted
  readonly next: Cursor;
  readonly ends?: 'paragraph' | 'line' | 'page' | 'column';
  readonly squeezed?: 'all' | 'given';    // its spaces have to give way for the last word
  readonly tight?: number;                // its punctuation has to, for the text to end here
  readonly halfOutside?: true;            // the empty half of its final punctuation is beyond the edge
}

// For what is lost in adding up.
export const TOLERANCE = 0.02;
const DEFAULT_TAB = 36;
const BEHIND = 1e-3;                       // so far behind the text a tab stop is not reached yet: Word goes to one 0.018 away
const FEW_LETTERS = 32;                    // a power of two
const LONG_REST = 2000;                    // letters, which are more than a line however small they are
const LONGEST_WORD = 150;                  // that a dictionary is asked about
// Justified lines take in one more word, or part of it, if their spaces become no more than a quarter narrower for it, and
// would have to become wider by twice as much without it. In distributed lines, where the letters move apart as well, each
// letter counts for a seventh of a space. These are the limits in some 300 trial lines that Word itself has laid out
// (tools/reference/word.ts: word-justify, word-justify2).
const WORD_PERFECT = 0.0375;               // of the text: how much too long a line may be there (between 3.7 and 3.8 %, with 3 to 13 words in 4 fonts)
const MOST_SQUEEZED = 0.25, PREFER_SQUEEZED = 2, LETTER_SHARE = 1 / 7;
const SQUEEZED: ReadonlySet<LayoutParagraph['align']> = new Set(['justify', 'justifyLow', 'distribute', 'thaiDistribute']);
// These two leave more room between words than there would have to be, in parts of the size. Between 0.23 and 0.3 for the one
// and 0.47 and 0.55 for the other agree with Word's four trial lines.
const LEAST_BETWEEN: Readonly<Record<string, number>> = { justifyMedium: 0.25, justifyHigh: 0.5 };
const MOST_TIGHTENED = 2;                  // times what would stay empty. From 1.4 to 4 it makes no difference to Word's lines

// Where a line may end, how wide its spaces are then all together, and whether that is within a word, with a hyphen.
interface LineEnd { readonly end: number; readonly spaces: number; readonly divided?: boolean }

export interface FillOptions {
  readonly start: number;
  readonly limit: number;                 // where the text has to end
  readonly edge: number;                  // the end of the text area, which tab stops may reach
  readonly first: boolean;                // of the paragraph's lines
  readonly goesOn?: boolean;              // the line does, beyond something that floats
  readonly mayHyphenate?: boolean;        // default true
  readonly movable?: number;              // a word no wider than this goes to another place before it is divided, if there is one
}

// Where a tab leads: the stop, and where the text after it has to end if that is not where the line does.
interface NextTab { readonly x: number; readonly stop: TabStop; readonly end?: number }

export class Filler {
  private readonly tolerance: number;
  private readonly paragraph: LayoutParagraph;
  private readonly analysis: Analysis;
  private readonly stops: readonly TabStop[];
  private readonly hyphens = new Map<Item, number>();

  constructor(paragraph: LayoutParagraph, analysis: Analysis) {
    this.paragraph = paragraph;
    this.tolerance = paragraph.mark.advanceStep ? 1e-7 : TOLERANCE;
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
    // PowerPoint fits text to whole eighths of a point across the column, after the shape's insets
    // but before paragraph indents. Even one hundredth over that limit starts a new line.
    const step = this.paragraph.mark.advanceStep;
    if (step) {
      const edge = Math.floor(options.edge / step + this.tolerance) * step;
      if (edge !== options.edge) options = { ...options, edge, limit: options.limit - (options.edge - edge) };
    }
    const filled = this.fillLine(from, options), grid = this.paragraph.grid;
    if (grid?.characters) {
      if (grid.snap === false || grid.onlyEastAsian) return filled;
      return { ...filled, placed: centered(filled.placed, grid.characters, options.start, filled.ends ? 'ends' : this.goesOnAt(filled.next) ? 'goesOn' : undefined) };
    }
    return filled.tight === undefined ? filled : this.tightened(filled, filled.tight);
  }

  // Where the unit of the grid begins that a place is in, or the next one. Without a grid the place itself.
  inUnits(x: number): number {
    const unit = this.paragraph.grid?.characters;
    if (unit) return Math.ceil(x / unit - 0.01) * unit;
    // PowerPoint rounds each indent to twips independently.
    return this.paragraph.mark.advanceStep ? Math.round(x * 20) / 20 : x;
  }

  // Whether the next line begins with what is no letter of East Asia.
  private goesOnAt({ index }: Cursor): boolean {
    const piece = this.analysis.pieces[index];
    return piece !== undefined && isLatin(piece);
  }

  private fillLine(from: Cursor, options: FillOptions): Filled {
    const { pieces, shown } = this.analysis, { start } = options, unit = this.paragraph.grid?.characters;
    const placed: Placed[] = [];
    const kept = LEAST_BETWEEN[this.paragraph.align ?? ''];
    let x = start, { limit } = options, squeezed: Filled['squeezed'], between = 0, tight: number | undefined;
    const done = (filled: Filled): Filled => (tight === undefined && !squeezed ? filled : { ...filled, ...(tight !== undefined && { tight }), ...(squeezed && { squeezed }) });
    for (let index = from.index; index < pieces.length; index++) {
      const piece = index === from.index && from.rest ? from.rest : pieces[index]!, { item } = piece;
      if (item.kind === 'break') {
        placed.push({ piece, index, x, width: 0 });
        return done({ placed, end: endOf(placed, start), next: { index: index + 1 },
          ends: breakKind(this.analysis.text[piece.start]!)! });
      }
      if (item.kind === 'tab') {
        // One that leads past the end goes on the next line, but for the first of a line, which has to go somewhere.
        const tab = this.nextTab(x, index, options)
          ?? ((placed.length && !this.paragraph.compatibility?.tabsFillLine) || options.goesOn ? undefined : { x: Math.max(x, limit), stop: { at: limit } });
        if (!tab) return { placed, end: endOf(placed, start), next: { index } };
        placed.push({ piece, index, x, width: tab.x - x, tab: tab.stop });
        x = tab.x;
        limit = Math.max(options.limit, tab.end ?? 0);        // what ends or is centered at a stop may go beyond the indent
        continue;
      }
      const previous = placed.at(-1)?.piece;
      const width = piece.width + (previous?.item === item ? piece.join : 0);
      const frame = frameOf(item);
      x += previous ? piece.gap : frame;
      if (unit && previous && previous.item.eastAsian !== item.eastAsian && !this.paragraph.grid?.onlyEastAsian) x = start + Math.ceil((x - start) / unit - 0.01) * unit;
      if (piece.space || item.kind === 'mark' || x + width + frame + spaceThatStays(pieces[index + 1]) <= limit - between * item.style.size + this.tolerance) {
        if (piece.space && kept) between += kept;
        placed.push({ piece, index, x, width });
        x += width;
        if (item.part?.breaks) return { placed, end: endOf(placed, start), next: { index: index + 1 }, ends: 'line' };
        continue;
      }
      // Where a line may begin with it, as in text of no language in Word, it does (word-stops-fe-layout in tools/reference/word.ts).
      if (this.paragraph.hangingPunctuation && !piece.breakBefore && previous?.item.eastAsian && !placed.at(-1)!.hangs
        && piece.end - piece.start === 1 && HANGS.test(shown[piece.start]!)) {
        placed.push({ piece, index, x, width, hangs: true });
        x += width;
        continue;
      }
      // What is there may give way for the word. It is tried again then, in a line as long as that takes.
      const closer = tight === undefined ? this.tighten(placed, index, x, limit, start) : undefined;
      const given = closer === undefined && !squeezed ? this.narrow(placed, index, x, limit) : undefined;
      const taken = closer ?? given ?? (squeezed ? undefined : this.squeeze(placed, index, x, limit, options));
      if (taken !== undefined) {
        if (closer === undefined) squeezed = given === undefined ? 'all' : 'given';
        else tight = limit;
        limit = taken;
        index--;
        x -= previous ? piece.gap : frame;
        continue;
      }
      return done(this.breakLine(placed, piece, index, x, limit, options));
    }
    return done({ placed, end: endOf(placed, start), next: { index: pieces.length }, ends: 'paragraph' });
  }

  // Full-width punctuation gives up some of its empty half if a letter more fits into the line for it, justified or not.
  // Where the text then ends, before that is taken from it, or undefined if there is not enough.
  //
  // This is how Word seems to do it, going by the 42 places in eight files where it broke such a line
  // (test/text-against-word.corpus.ts): 26 are right this way, 13 if only punctuation next to other gives up its half, and 5
  // if a line takes in all it can.
  private tighten(placed: readonly Placed[], index: number, x: number, limit: number, start: number): number | undefined {
    const { compressPunctuation, grid } = this.paragraph, { pieces } = this.analysis;
    if (!compressPunctuation || grid?.characters) return undefined;
    const { end, after } = this.wordAt(index, x), whole = wordStart(placed, pieces[index]!);
    let room = pieces.slice(index, after).reduce((sum, piece) => sum + this.emptyIn(piece), 0);
    for (let i = placed.length - 1; i >= 0 && !placed[i]!.tab; i--) room += this.emptyIn(placed[i]!.piece);
    const empty = whole > 0 ? limit - endOf(placed.slice(0, whole), start) : 0; // if it goes to the next line
    return end - limit <= Math.min(room, MOST_TIGHTENED * empty) + this.tolerance ? end : undefined;
  }

  // Where the text ends with the rest of a word that goes on at `x`, and the piece after it.
  private wordAt(index: number, x: number): { readonly end: number; readonly after: number } {
    const { pieces } = this.analysis;
    let end = x - pieces[index]!.gap, after = index;
    do {
      const { gap, join, width } = pieces[after++]!;
      end += gap + join + width;
    } while (after < pieces.length && !pieces[after]!.breakBefore && !pieces[after]!.space && !['break', 'tab'].includes(pieces[after]!.item.kind));
    return { end: end + frameOf(pieces[after - 1]!.item), after };
  }

  private emptyIn(piece: Piece): number {
    const { before, after } = this.analysis.emptyIn(piece);
    return before + after;
  }

  // Takes from the punctuation what the text is too long, from each the same part.
  private tightened(filled: Filled, limit: number): Filled {
    const from = filled.placed.findLastIndex(({ tab }) => tab !== undefined) + 1, over = filled.end - limit;
    // A distributed line first lets the empty half of its last mark stand in the margin.
    // Word does this both for 。 and for 」 (word-stops-compress2, EA6b). The paragraph's last line stays inside.
    if (!filled.ends && over > 0 && this.paragraph.align === 'distribute') {
      const last = filled.placed.at(-1), half = last && !last.hangs ? this.analysis.emptyIn(last.piece).after : 0;
      if (over <= half) return { ...filled, end: filled.end - half, halfOutside: true };
    }
    const room = filled.placed.slice(from).reduce((sum, { piece }) => sum + this.emptyIn(piece), 0);
    if (over <= 0 || !room) return filled;
    let moved = 0;
    const share = Math.min(over / room, 1), placed = filled.placed.map((one, i) => {
      if (i < from) return one;
      const { before, after } = this.analysis.emptyIn(one.piece);
      moved += before * share;
      const x = one.x - moved;
      moved += after * share;
      return { ...one, x };
    });
    return { ...filled, placed, end: filled.end - moved };
  }

  // Where the text ends if spaces give way for the whole of the word that does not fit. Only those after the last tab do.
  private narrow(placed: readonly Placed[], index: number, x: number, limit: number): number | undefined {
    const { compatibility, grid } = this.paragraph, { pieces, spaceGives, text } = this.analysis;
    if (!compatibility?.spacesGiveWay || grid?.characters) return undefined;
    let room = 0, end = x - pieces[index]!.gap;
    for (let i = placed.length - 1; i >= 0 && placed[i]!.piece.item.kind !== 'tab'; i--) {
      const { piece: { item, start, end } } = placed[i]!, spaces = countSpaces(text.slice(start, end));
      if (spaces) room += spaces * spaceGives(item);
    }
    for (let i = index; room && i < pieces.length && !pieces[i]!.space && !['break', 'tab'].includes(pieces[i]!.item.kind); i++) end += pieces[i]!.gap + pieces[i]!.join + pieces[i]!.width;
    return room && end - limit <= room + this.tolerance ? end : undefined;
  }

  // Where the text ends if a justified line takes in more of the word that does not fit: all of it, or up to the next place
  // where it may be divided. Undefined if it had better not.
  private squeeze(placed: readonly Placed[], index: number, x: number, limit: number, { start, mayHyphenate = true }: FillOptions): number | undefined {
    const { compatibility, align, grid } = this.paragraph, { pieces } = this.analysis, piece = pieces[index]!;
    if (!compatibility?.shrinkSpaces || grid?.characters || !SQUEEZED.has(align)) return undefined;
    if (compatibility.shrinkSpaces === 'wordPerfect') {
      const { end } = this.wordAt(index, x);
      return placed.some(({ piece: { space } }) => space) && end - limit <= WORD_PERFECT * (end - start) + this.tolerance ? end : undefined;
    }
    let spaces = 0, count = 0, letters = 0, last = 0;
    for (const { piece: { space, item, start: from, end }, width, tab } of placed) {
      if (item.eastAsian || (tab && (tab.align ?? 'start') !== 'start')) return undefined;
      if (item.kind === 'tab') spaces = count = letters = 0;                                // what stands before it does not move
      else if (space) { spaces += width; count++; } else letters += end - from;
    }
    const first = placed.findLastIndex(({ piece: { space } }) => space) + 1, endsAt = (to: number): number => endOf(placed.slice(0, to), start);
    if (!spaces) return undefined;
    for (let i = first - 1; i >= 0 && placed[i]!.piece.space; i--) last += placed[i]!.width;

    // The places where the line may end, up to the first that is too far.
    const hyphen = this.hyphenWidth(piece.item);
    let now: LineEnd = { end: endsAt(first), spaces: spaces - last }, next: LineEnd | undefined;
    const add = (end: number, divided: boolean): void => {
      const one = { end: end + (divided ? hyphen : 0), spaces, divided };
      if (one.end <= limit + this.tolerance) now = one;
      else next ??= one;
    };
    for (let i = first + 1; i <= placed.length; i++)
      if ((placed[i]?.piece ?? piece).breakBefore) add(endsAt(i), this.endsWithSoftHyphen(placed[i - 1]!.piece));
    // Word does this for a longer part than one that fits, not for the first one (HY1d and HY4a in its trials).
    const parts = mayHyphenate ? this.divisions(piece) : [];
    if (parts.length && x + parts[0]!.part.width + hyphen <= limit + this.tolerance) for (const { part } of parts) add(x + part.width, true);
    const { end, after } = this.wordAt(index, x);
    add(end, this.endsWithSoftHyphen(pieces[after - 1]!));
    if (!next || (align === 'distribute' && next.divided)) return undefined;
    const narrower = (next.end - limit) / spaces, gaps = now.spaces + (align === 'distribute' ? (letters * LETTER_SHARE * spaces) / count : 0);
    return narrower <= MOST_SQUEEZED && limit - now.end >= PREFER_SQUEEZED * narrower * gaps ? next.end : undefined;
  }

  // The piece does not fit after what is placed. Where the line ends instead.
  private breakLine(placed: Placed[], piece: Piece, index: number, x: number, limit: number,
    { start, edge, movable, mayHyphenate = true }: FillOptions): Filled {
    const done = (count: number, next: Cursor): Filled =>
      ({ placed: placed.slice(0, count), end: endOf(placed.slice(0, count), start), next });
    const whole = wordStart(placed, piece), frame = frameOf(piece.item);
    const empty = whole > 0 ? limit - endOf(placed.slice(0, whole), start) : Infinity;   // if the word goes to the next line
    const hyphenated = mayHyphenate && empty >= (this.paragraph.hyphenation?.zone ?? 0) ? this.hyphenate(piece, x, limit - frame) : undefined;
    if (hyphenated) {
      const width = hyphenated.width + this.hyphenWidth(piece.item);
      return { placed: [...placed, { piece: hyphenated, index, x, width, hyphen: true }], end: x + width + frame,
        next: { index, rest: this.rest(piece, hyphenated) } };
    }
    // In Word a word that does not fit behind a tab takes that to the next line, and is broken if it does not fit there either.
    const behind = this.paragraph.compatibility?.wordTabs && piece.breakBefore ? placed.at(-1) : undefined;
    const isBehind = behind?.tab !== undefined && behind.tab.at <= edge + this.tolerance;
    if (isBehind && placed.slice(0, -1).some(({ width }) => width > 0)) return done(placed.length - 1, { index: behind.index });
    const least = isBehind ? Infinity : placed.findIndex(({ width }) => width > 0) + 1 || Infinity; // anchors alone are no line
    if (piece.breakBefore && placed.length >= least && !this.softHyphenPasses(placed, placed.length, limit))
      return this.endWithHyphen(done(placed.length, { index }));
    for (let i = placed.length - 1; i >= least; i--) {
      if (placed[i]!.piece.breakBefore && !this.softHyphenPasses(placed, i, limit))
        return this.endWithHyphen(done(i, { index: placed[i]!.index }));
    }
    if (movable !== undefined && x - start + piece.width <= movable)
      return { placed: [], end: start, next: { index: placed[0]?.index ?? index } };
    const late = piece.breakLate ? placed.length : placed.findLastIndex(({ piece: { breakLate } }) => breakLate);
    if (late >= least) return done(late, { index: placed[late]?.index ?? index });
    if (piece.item.fitted) return this.fitted(placed, index, x, start);
    // No place to break: as many letters as there is room for, and at least one.
    const after = { next: { index: index + 1 }, ...(index + 1 === this.analysis.pieces.length && { ends: 'paragraph' as const }) };
    const split = piece.item.kind === 'text' && piece.item.shows === undefined
      ? this.divide(piece, limit - frame - x, !placed.some((p) => p.width > 0)) : undefined;
    if (split) {
      const width = split.width;
      placed.push({ piece: split, index, x, width });
      if (split.end < piece.end) return { placed, end: x + width + frame, next: { index, rest: this.rest(piece, split) } };
      return { placed, end: x + width + frame, ...after };
    }
    if (placed.some((p) => p.width > 0)) return done(placed.length, { index });
    placed.push({ piece, index, x, width: piece.width });
    return { placed, end: x + piece.width + frame, ...after, ...(piece.item.part?.breaks && { ends: 'line' as const }) };
  }

  // Text that fills a width, which is on a line by itself if none has room for it, and sticks out there.
  private fitted(placed: Placed[], index: number, x: number, start: number): Filled {
    const { pieces } = this.analysis, own = placed.findLastIndex(({ piece }) => !piece.item.fitted) + 1;
    if (placed.slice(0, own).some(({ width }) => width > 0))
      return { placed: placed.slice(0, own), end: endOf(placed.slice(0, own), start), next: { index: placed[own]?.index ?? index } };
    let next = index;
    do {
      const piece = pieces[next]!;
      placed.push({ piece, index: next++, x, width: piece.width });
      x += piece.width;
    } while (pieces[next]?.space || (pieces[next]?.item.fitted && !pieces[next]!.breakBefore));
    return { placed, end: x, next: { index: next }, ...(next === pieces.length && { ends: 'paragraph' }) };
  }

  // ---- hyphens ----

  hyphenWidth(item: Item): number {
    let width = this.hyphens.get(item);
    if (width === undefined) this.hyphens.set(item, (width = this.analysis.measureText(item, '-')));
    return width;
  }

  private endsWithSoftHyphen = (piece: Piece): boolean => piece.item.kind === 'text' && this.analysis.text[piece.end - 1] === '\u00ad';

  // Whether ending the line after an optional hyphen would make it too long, for then the hyphen shows.
  private softHyphenPasses(placed: readonly Placed[], count: number, limit: number): boolean {
    const last = placed[count - 1]!;
    return this.endsWithSoftHyphen(last.piece) && last.x + last.width + this.hyphenWidth(last.piece.item) > limit + this.tolerance;
  }

  private endWithHyphen(line: Filled): Filled {
    const last = line.placed.at(-1)!;
    if (!this.endsWithSoftHyphen(last.piece)) return line;
    const width = last.width + this.hyphenWidth(last.piece.item);
    return { ...line, placed: [...line.placed.slice(0, -1), { ...last, width, hyphen: true }], end: last.x + width };
  }

  // The longest beginning of a word that fits with a hyphen, by the paragraph's dictionary.
  private hyphenate(piece: Piece, x: number, limit: number): Piece | undefined {
    const room = limit + this.tolerance - x, hyphen = this.hyphenWidth(piece.item), letter = this.paragraph.hyphenation?.room === 'letter';
    return this.divisions(piece).findLast(({ part, end }) => (letter ? this.part(piece, piece.start, end + 1).width : part.width + hyphen) <= room)?.part;
  }

  // The beginnings of a word that may stand before a hyphen, from the shortest.
  private divisions(piece: Piece): readonly { readonly part: Piece; readonly end: number }[] {
    const { hyphenate, hyphenation } = this.paragraph;
    if (!hyphenate || piece.item.kind !== 'text' || piece.item.shows !== undefined || piece.item.style.undivided) return [];
    const [word] = /^[\p{L}\p{M}]+/u.exec(this.analysis.shown.slice(piece.start, Math.min(piece.end, piece.start + 4 * LONGEST_WORD)).replace(/^\P{L}+/u, '')) ?? [];
    const { before = 0, after = 0, word: least = 0, lastWord = true } = hyphenation ?? {};
    if (!word || word.length > LONGEST_WORD || word.length < least) return [];
    const from = this.analysis.shown.indexOf(word, piece.start);
    if (!lastWord && !/[\p{L}\p{N}]/u.test(this.analysis.shown.slice(from + word.length))) return [];
    return hyphenate(word, piece.item.style.language).filter((at) => at >= before && word.length - at >= after).sort((a, b) => a - b)
      .map((at) => ({ part: this.part(piece, piece.start, from + at), end: from + at }));
  }

  // ---- parts of words ----

  private part(piece: Piece, start: number, end: number): Piece {
    return { ...piece, start, end, join: 0,
      breakBefore: start === piece.start && piece.breakBefore, breakLate: start === piece.start && piece.breakLate,
      width: this.analysis.measure(piece.item, start, end) };
  }

  // What is behind a part. If that is far more than a line, how wide it is does not matter to the point, and measuring all of
  // it again for each line would take minutes for what is one word on a hundred pages, such as a picture written as Base64.
  private rest(piece: Piece, { end, width }: Piece): Piece {
    if (piece.end - end < LONG_REST) return this.part(piece, end, piece.end);
    return { ...piece, start: end, join: 0, breakBefore: false, breakLate: false, width: piece.width - width };
  }

  // The longest beginning of a piece that fits into a width. `force`: one letter, though it does not.
  private divide(piece: Piece, room: number, force: boolean): Piece | undefined {
    // A word can go on for pages, so no more of it is looked at than twice what fits
    for (let end = piece.start + LONG_REST; end < piece.end; end += end - piece.start) {
      const part = this.divideUntil(piece, end, room, force);
      if (!part || part.end < end) return part; // `end` itself may be in the middle of a letter
    }
    return this.divideUntil(piece, piece.end, room, force);
  }
  private divideUntil(piece: Piece, end: number, room: number, force: boolean): Piece | undefined {
    const ends: number[] = [], fits = (index: number): boolean =>
      this.analysis.measure(piece.item, piece.start, ends[index]!) <= room + this.tolerance;
    let at = piece.start, low = -1;                           // `low` fits, what is beyond `high` does not
    for (const letter of graphemes(this.analysis.text.slice(piece.start, end))) {
      ends.push((at += letter.length));
      if (ends.length < FEW_LETTERS || (ends.length & (ends.length - 1)) !== 0) continue;
      if (!fits(ends.length - 1)) break;
      low = ends.length - 1;
    }
    let high = ends.length - 1;
    while (low < high) {
      const middle = (low + high + 1) >> 1;
      if (fits(middle)) low = middle;
      else high = middle - 1;
    }
    if (low < 0 && !force) return undefined;
    return this.part(piece, piece.start, ends[Math.max(0, low)]!);
  }

  // ---- tabs ----

  // Where the text after a tab at `x` goes, or undefined if that is on the next line.
  private nextTab(x: number, index: number, options: FillOptions): NextTab | undefined {
    const tab = this.tabFrom(x, index, options);
    return tab && (tab.stop.align ?? 'start') === 'start' && this.paragraph.grid?.characters ? { ...tab, x: this.inUnits(tab.x) } : tab;
  }

  private tabFrom(x: number, index: number, { limit, edge, first, goesOn }: FillOptions): NextTab | undefined {
    const { inline } = this.analysis.pieces[index]!.item;
    const stop = 'tab' in inline ? inline.tab : this.stopAfter(x, first);
    const align = stop.align ?? 'start';
    const { compatibility, tabs } = this.paragraph;
    if (goesOn && stop.at > Math.max(limit, edge) + this.tolerance) return undefined;
    if (align === 'start' && stop.at > edge && compatibility?.tabsPastMargin && tabs?.includes(stop))
      return { x: stop.at, stop, end: stop.at + this.widthAfter(index + 1) };
    if (align === 'start') return stop.at > Math.max(limit, edge) + this.tolerance ? undefined
      : { x: Math.max(x, stop.at), stop, ...(stop.at > limit && { end: edge }) };
    const whole = this.widthAfter(index + 1), before = align === 'decimal' ? this.widthAfter(index + 1, this.pointAfter(index + 1)) : whole;
    // A stop past the edge is where the line ends, and what stands at it ends there.
    const isPast = stop.at > edge + this.tolerance && compatibility?.tabsPastMargin === false;
    const place = isPast ? limit - whole : align === 'center' ? Math.min(stop.at - before / 2, Math.max(limit, edge, stop.at) - before) : stop.at - before;
    // Text that has no room before a stop beyond the indent goes on to the edge.
    if (place < x - this.tolerance) return { x, stop, ...(stop.at > limit && !isPast && { end: edge }) };
    return { x: Math.max(x, place), stop, ...(isPast ? {} : align !== 'decimal' ? { end: place + before } : stop.at > limit && { end: Math.max(edge, stop.at) }) };
  }

  // The next stop of the paragraph: one that is set, the indent of a hanging paragraph, or one of the regular ones, which
  // go on after the last that is set.
  stopAfter(x: number, first = true, afterLabel = false): TabStop {
    const { stops, paragraph } = this, { tabsFromIndent, hangingStop } = paragraph.compatibility ?? {};
    const set = stops.find(({ at }) => at > x + BEHIND);
    const indent = paragraph.indentStart ?? 0, hangs = first && hangingStop !== 'never' && (paragraph.indentFirst ?? 0) < 0 && indent > x + BEHIND;
    const size = paragraph.defaultTabSize || DEFAULT_TAB, from = tabsFromIndent ? indent : 0;
    const next = set ?? { at: from + (Math.floor((x - from + BEHIND) / size) + 1) * size };
    return hangs && (indent <= next.at || (!set && !(afterLabel && hangingStop === 'late'))) ? { at: indent } : next;
  }

  // How wide the text up to the next tab or the end of the line is, or up to a place in it.
  private widthAfter(from: number, until = Infinity): number {
    const { pieces } = this.analysis;
    let width = 0, spaces = 0;
    for (let index = from; index < pieces.length; index++) {
      const piece = pieces[index]!, { item: { kind } } = piece;
      if (kind === 'tab' || kind === 'break') return width + (kind === 'tab' ? spaces : 0);
      if (piece.end > until) return width + spaces + (kind === 'text' ? this.analysis.measure(piece.item, piece.start, Math.max(piece.start, until)) : 0);
      const own = piece.width + (index > from ? piece.gap + (pieces[index - 1]!.item === piece.item ? piece.join : 0) : 0);
      if (piece.space) spaces += own;
      else { width += spaces + own; spaces = 0; }
    }
    return width;
  }

  // Where the text up to the next tab has what stands at a decimal stop.
  private pointAfter(from: number): number | undefined {
    const { pieces, shown } = this.analysis;
    let to = from;
    while (to < pieces.length && pieces[to]!.item.kind !== 'tab' && pieces[to]!.item.kind !== 'break') to++;
    if (to === from) return undefined;
    const { start } = pieces[from]!, language = pieces.slice(from, to).find(({ item: { kind } }) => kind === 'text')?.item.style.language;
    const point = decimalPoint(shown.slice(start, pieces[to - 1]!.end), language);
    return point < 0 ? undefined : start + point;
  }
}

const spaceThatStays = (after: Piece | undefined): number => (after?.stays ? after.width : 0);

// Where the word that goes on with a piece begins among what is placed: 0 or less if the line has no other.
const wordStart = (placed: readonly Placed[], { breakBefore }: Piece): number =>
  (breakBefore ? placed.length : placed.findLastIndex(({ piece }) => piece.breakBefore));

// Where a text stands at a decimal stop: at its first decimal point, whatever that is for ("e.g. 7": the first of the two), or
// where its first number ends if that comes before: "12%" before the %, "12, 34" behind the comma, "1 234.5" behind the 1.
// Less than 0 if there is neither.
function decimalPoint(text: string, language = 'en'): number {
  const first = text.indexOf(decimalSign(language)), match = /\d(?:[\u00a0\u202f'’]*[\d.,])*/.exec(text);
  const end = match ? match.index + match[0].length : Infinity;
  return first >= 0 && first < end ? first : match ? end : -1;
}

const signs = new Map<string, string>();
function decimalSign(language: string): string {
  let sign = signs.get(language);
  if (!sign) {
    try {
      sign = new Intl.NumberFormat(language).formatToParts(0.5).find(({ type }) => type === 'decimal')?.value;
    } catch { /* not the name of a language */ }
    signs.set(language, (sign ??= '.'));
  }
  return sign;
}

// Text in units of a grid: a stretch of other text than that of East Asia, which begins with a unit, is moved to the middle of
// those it takes up, but not if it goes on in the next line. Text that runs from the right stays at their beginning.
const isLatin = ({ item }: Piece): boolean => item.kind === 'text' && item.shows === undefined && !item.eastAsian && !item.level;
function centered(placed: readonly Placed[], unit: number, start: number, after: 'ends' | 'goesOn' | undefined): readonly Placed[] {
  const result = [...placed];
  for (let i = 0; i < placed.length; i++) {
    if (!isLatin(placed[i]!.piece)) continue;
    let last = i;
    while (last + 1 < placed.length && isLatin(placed[last + 1]!.piece)) last++;
    const isLast = last === placed.length - 1;
    if (isLast && after === 'goesOn') break;
    // spaces count, but not at the end of a line that goes on
    const end = !isLast || after === 'ends' ? placed[last]!.x + placed[last]!.width : endOf(placed.slice(i), placed[i]!.x);
    const by = (Math.ceil((end - start) / unit - 0.01) * unit - (end - start)) / 2;
    if (by > 0) for (let k = i; k <= last; k++) result[k] = { ...placed[k]!, x: placed[k]!.x + by };
    i = last;
  }
  return result;
}

function endOf(placed: readonly Placed[], start: number): number {
  for (let i = placed.length - 1; i >= 0; i--) {
    const { piece, x, width, hangs } = placed[i]!;
    if (!hangsAtEnd(piece) && !hangs && piece.item.kind !== 'mark' && piece.item.kind !== 'break') return x + width + frameOf(piece.item);
  }
  return start;
}
