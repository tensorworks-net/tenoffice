// A paragraph made ready for breaking into lines, which does not depend on how wide they will be. The text is cut into
// items, stretches of one formatting, font and direction, and those into pieces: words, runs of spaces, tabs, objects.
// A line is a row of pieces. This is remembered for each paragraph, so laying it out again in another place is cheap.
import { entryOf } from '../../entries.ts';
import { equal } from '../../equal.ts';
import type { Fonts, FontMetrics, TextOptions } from '../../fonts/fonts.ts';
import type { Font } from '../../paint/scene.ts';
import type { LayoutInline, LayoutParagraph, ObjectPiece, TextStyle } from '../layout.ts';
import { roomOfBorder } from '../strokes.ts';
import { bidiClassOf, bidiLevels, classInRightToLeft, hasRightToLeft, L, R } from '../unicode/bidi.ts';
import { BIDI_CLASS } from '../unicode/data.ts';
import { LINE_CLASS, lineBreakClassOf, MAY_BREAK } from '../unicode/line-break.ts';
import { isHalfWide } from '../unicode/vertical.ts';
import { LATE_BREAK, officeBreaks } from './breaks.ts';
import { fontExtent, isOnSlide } from './height.ts';
import { partJoined } from './joining.ts';
import { asShown, isSign, settingOf } from './setting.ts';
import { besideEachOther, twoLines, type Whole } from './whole.ts';
import { fontRole, type FontRole, graphemes, letterCount } from './characters.ts';

export type Vertical = 'eastAsian' | 'stacked' | undefined;

// A taller fallback can supply a CJK presentation form. Only its line needs the extra room.
const presentationForm = (code: number): boolean => code >= 0xfe30 && code <= 0xfe6f;
// Signs which use a square too when the face has vertical forms.
const SQUARE_SIGNS = /[‥※℃℉…←↑→↓↔↕\u2460-\u24ff\u25a0-\u25ff★☆“”‘’—―‐–]/u;

export interface Item {
  readonly kind: 'text' | 'tab' | 'object' | 'break' | 'mark'; // 'mark': takes no room
  readonly start: number;
  readonly end: number;
  readonly inline: LayoutInline;
  readonly style: TextStyle;
  readonly level: number;                 // odd: right to left
  readonly font: Font;
  readonly options: TextOptions;
  readonly metrics: FontMetrics;
  readonly share: number;                  // of the size of its style that the font has
  readonly shows?: string;                // text that stands for the one character this is
  readonly whole?: Whole;                  // letters that take one place together, as `shows` has them
  readonly upright: boolean;
  readonly eastAsian: boolean;
  readonly spacing?: number;               // instead of the style's
  readonly fitted?: true;                  // part of a text that fills a width: never divided
  readonly part?: ObjectPiece;            // of an object in several pieces
  readonly unit?: number;                 // of the grid its letters stand in, one in each
}

export interface Piece {
  readonly item: Item;
  readonly start: number;
  readonly end: number;
  readonly width: number;
  readonly join: number;                  // kerning with the piece before, if that is on the same line
  // room to the piece before, if that is on the same line: between scripts. Punctuation may be closer: less than 0
  readonly gap: number;
  readonly space: boolean;                // only spaces: hangs at the end of a line,
  readonly stays?: true;                  // for which it has to have room all the same
  readonly breakBefore: boolean;          // a line may end before it,
  readonly breakLate: boolean;            // or only if it can end nowhere else
}

// Whether a piece hangs out of a line that ends with it.
export const hangs = ({ space, stays, item }: Piece): boolean => space && !(stays && item.style.rtl);

export interface Analysis {
  readonly text: string;                  // as in the document, U+FFFC for every object
  readonly shown: string;                 // the same with capitals and symbols applied, letter for letter
  readonly pieces: readonly Piece[];
  readonly baseLevel: 0 | 1;
  readonly mark: FontMetrics;             // of the paragraph mark
  measure(item: Item, start: number, end: number): number;
  measureText(item: Item, text: string): number;
  letterWidths(item: Item, text: string): number[];
  // How much room the punctuation at the edges of a piece can give up: half its width.
  emptyIn(piece: Piece): { readonly before: number; readonly after: number };
  spaceGives(item: Item): number;          // how much of a space of it, as `spacesGiveWay` says. Nothing of those that were widened
}

const OBJECT = '\ufffc', SPACE = 0x20, TAB = 9;
const BREAKS: Readonly<Record<string, 'line' | 'page' | 'column'>> = {
  '\v': 'line', '\n': 'line', '\u2028': 'line', '\f': 'page', '\x0e': 'column',
};
const BREAKS_IN = new RegExp(`[\t${Object.keys(BREAKS).join('')}]`);
export const breakKind = (char: string): 'line' | 'page' | 'column' | undefined => (char < ' ' || char === '\u2028' ? entryOf(BREAKS, char) : undefined);

const { CM: MARK, ZWJ: JOINER, ID: IDEOGRAPH, AL: LETTER, BA: SEPARATOR } = LINE_CLASS;
const BOUNDARY_NEUTRAL = BIDI_CLASS.values.indexOf('BN');

const ASCII = /^[ -~]*$/;
const EAST_ASIAN_LETTER = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Bopomofo}々〆ー]/u;
export const HANGS = /^[、。，．､｡,.]$/;  // punctuation that may stand in the margin after a letter of East Asia
// Spaces that may be balanced, and what they are balanced with: other spaces, letters of East Asia, pictures and numbers of notes, and before them tabs
// and the ends of lines.
const BLANK = /[ \u00a0]/, AFTER_WIDE = /[ \u00a0\ufffc\u3000-\u9fff\uac00-\ud7af\uf900-\ufaff\uff00-\uff60]/, BEFORE_WIDE = new RegExp(`[\t\v\f\x0e]|${AFTER_WIDE.source}`);
const HANGUL = /\p{Script=Hangul}/u;
const OTHER_LETTER = /[\u0590-\u109f\u1100-\u11ff\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\uff00-\uffef\u1780-\u17ff\u1950-\u1c7f\ua840-\ua95f\ua980-\uab2f\ufb1d-\ufdff\ufe70-\ufeff]/;
const SIGN = /[ \xa0\u2000-\u2bff]/, NO_SIGN = /[^ \xa0\u2000-\u2bff]/; // of no script to LibreOffice
const SCRIPT_GAP = 0.2, GAP_IN_WORD = 0.25;  // of the size
// Full-width punctuation is drawn in one half of its square. Between a mark that closes and any other, and between two
// that open, there is an empty half too much.
const CLOSES = /[、。，．」』”’）〕］｝〉》】〗〙〛]/, OPENS = /[「『“‘（〔［｛〈《【〖〘〚]/; // with an empty half after them, or before
const HALF = 0.5;
// of the size: what stacked letters on slides have around them, beside and below each other
const STACKED = 0.2;
const NARROW = 0.15;                       // no letter is narrower than this, or hardly any
// Lines on slides go by the size of the font, these by its own height (from the sizes of text boxes that PowerPoint fitted).
const loosened = ({ ascent, descent, size: _, ...metrics }: FontMetrics, size: number): FontMetrics =>
  ({ ...metrics, ascent: ascent + (STACKED / 2) * size, descent: descent + (STACKED / 2) * size, lineGap: 0 });
const scriptBefore = (text: string, at: number): string => {
  const low = text.charCodeAt(at - 1);
  return text.slice(low >= 0xdc00 && low <= 0xdfff ? at - 2 : at - 1, at);
};

interface Remembered { readonly fonts: Fonts; readonly vertical: Vertical; readonly analysis: Analysis }
// A paragraph takes more memory cut up than laid out, and after that it is seldom needed: so only those of late are kept.
// Once there are so many pieces, some hundred pages, those that nobody has asked for since the last time are forgotten.
const PIECES = 100_000;
let recent = new WeakMap<LayoutParagraph, Remembered>(), older = recent, pieces = 0;

export function analyze(paragraph: LayoutParagraph, fonts: Fonts, vertical?: Vertical): Analysis {
  let known = recent.get(paragraph);
  if (known && known.fonts === fonts && known.vertical === vertical) return known.analysis;
  known = older.get(paragraph);
  if (!known || known.fonts !== fonts || known.vertical !== vertical) known = { fonts, vertical, analysis: new Analyzer(paragraph, fonts, vertical).run() };
  if ((pieces += known.analysis.pieces.length) > PIECES) {
    older = recent;
    recent = new WeakMap();
    pieces = known.analysis.pieces.length;
  }
  recent.set(paragraph, known);
  return known.analysis;
}

// The room of the border around a text on each of its sides. Text with the same border has one together, but every line its own.
export const frameOf = ({ style }: Item): number => roomOfBorder(style.border);
const frameBetween = (a: Item | undefined, b: Item): number =>
  (!a || (!a.style.border && !b.style.border) || equal(a.style.border, b.style.border) ? 0 : frameOf(a) + frameOf(b));

export const hasEmphasis = ({ emphasis }: TextStyle): boolean => emphasis !== undefined && emphasis !== 'none';

// Kerning of pairs of letters by font. The object of `settingOf` stands for the options too.
const kerned = new WeakMap<Fonts, WeakMap<Font, Map<number, number>>>();
function pairsOf(fonts: Fonts, font: Font): Map<number, number> {
  let ofFonts = kerned.get(fonts);
  if (!ofFonts) kerned.set(fonts, (ofFonts = new WeakMap()));
  let pairs = ofFonts.get(font);
  if (!pairs) ofFonts.set(font, (pairs = new Map()));
  return pairs;
}

// ---- a paragraph ----

class Analyzer {
  private readonly items: Item[] = [];
  private readonly inlineAt: LayoutInline[] = [];           // for each unit of the text
  private readonly longer = new Map<number, string>();      // symbols that take more than one unit
  private text = '';
  private shown = '';
  private roles: readonly (FontRole | undefined)[] | undefined; // the fonts that are not by the letter alone
  private readonly paragraph: LayoutParagraph;
  private readonly fonts: Fonts;
  private readonly vertical: Vertical;

  constructor(paragraph: LayoutParagraph, fonts: Fonts, vertical: Vertical) {
    this.paragraph = paragraph;
    this.fonts = fonts;
    this.vertical = vertical;
  }

  run(): Analysis {
    const { paragraph, fonts } = this;
    for (const inline of paragraph.inlines) {
      const start = this.text.length, text = 'text' in inline ? inline.text : OBJECT;
      for (let i = 0; i < text.length; i++) this.inlineAt.push(inline);
      this.text += text;
      this.shown += 'text' in inline ? asShown(text, inline.style, fonts, (index, symbol) => this.longer.set(start + index, symbol))
        : text;
    }
    const baseLevel = paragraph.rtl ? 1 : 0;
    const bidi = baseLevel || hasRightToLeft(this.text)
      || paragraph.inlines.some((inline) => ('shows' in inline && hasRightToLeft(inline.shows)) || ('width' in inline && inline.rtl === true));
    this.itemize(bidi ? paragraph.compatibility?.bidiLevels?.(this.text, !!baseLevel)
      ?? bidiLevels(this.text, baseLevel ? 'rtl' : 'ltr', { classOf: this.directionOf }).levels : undefined);
    const breaks = officeBreaks(this.text, paragraph,
      paragraph.inlines.every((inline) => 'text' in inline && !inline.hidden) ? undefined : this.breakClassOf, this.languageAt);
    // Visio can fill a column to its last upright square even if the next
    // column begins with a comma. Keep combining signs with their letters.
    if (this.vertical === 'eastAsian' && paragraph.compatibility?.verticalType) {
      let before = -1;
      for (const item of this.items) {
        if (!item.upright || item.shows !== undefined) continue;
        let at = item.start;
        for (const letter of graphemes(this.text.slice(at, item.end))) {
          if (at === before && !breaks[at]) breaks[at] = MAY_BREAK;
          at += letter.length;
          before = at;
        }
      }
    }
    if (paragraph.inlines.some(({ style }) => style.fit)) this.fit(breaks);
    const pieces = this.cut(breaks);
    return {
      text: this.text, shown: this.shown, pieces, baseLevel, measure: this.measure, measureText: this.measureText,
      letterWidths: this.letterWidths, emptyIn: this.emptyIn, spaceGives: this.spaceGives,
      mark: fonts.metrics(settingOf(paragraph.mark).font),
    };
  }

  // Objects that take no room, and hidden text, do not take part in finding directions and breaks.
  private readonly directionOf = (code: number, index: number): number => {
    const inline = this.inlineAt[index]!;
    if ('embed' in inline) {
      if ('shows' in inline) return bidiClassOf(inline.shows.codePointAt(0) ?? SPACE);
      if ('width' in inline && inline.pieces) return inline.rtl ? R : L;
      return 'width' in inline ? bidiClassOf(0xfffc) : 'tab' in inline ? bidiClassOf(TAB) : BOUNDARY_NEUTRAL;
    }
    if (inline.hidden) return BOUNDARY_NEUTRAL;
    if (inline.style.rtl) return classInRightToLeft(this.text, index);
    return code === SPACE && this.paragraph.rtl && this.paragraph.compatibility?.wordBlanks && this.isAfterLatin(index) ? L : bidiClassOf(code);
  };

  // Whether what stands before the spaces at a place, in the same run, runs left to right (word-stops-rtl-ends).
  private isAfterLatin(index: number): boolean {
    let before = index - 1;
    while (before >= 0 && this.text.charCodeAt(before) === SPACE) before--;
    return before >= 0 && this.inlineAt[before] === this.inlineAt[index] && bidiClassOf(this.text.charCodeAt(before)) === L;
  }

  private readonly breakClassOf = (code: number, index: number): number => {
    const inline = this.inlineAt[index]!;
    if (!('embed' in inline)) return inline.hidden ? MARK : lineBreakClassOf(code);
    return 'shows' in inline ? LETTER : 'width' in inline ? IDEOGRAPH : 'tab' in inline ? SEPARATOR : MARK;
  };

  private readonly languageAt = (index: number): string | undefined => {
    const inline = this.inlineAt[index]!;
    return 'text' in inline ? inline.style.languageEastAsian ?? inline.style.language : undefined;
  };

  // Where LibreOffice's fonts are not by the letter alone: that for complex scripts sets all that runs from right to left,
  // the numbers in it too; spaces and signs are in the font of the letter before them, the first ones in that of the next.
  private rolesIn(levels: Uint8Array | undefined): readonly (FontRole | undefined)[] | undefined {
    const { text, paragraph } = this;
    if (paragraph.compatibility?.breaks !== 'unicode' || (!levels && !(OTHER_LETTER.test(text) && SIGN.test(text)))) return undefined;
    const roles: (FontRole | undefined)[] = Array.from({ length: text.length });
    const own = (index: number): FontRole | undefined => {
      const role = roles[index] ?? fontRole(text.charCodeAt(index));
      return role === 'complex' || role === 'eastAsian' ? role : undefined;
    };
    for (let from = 0, to = 0; levels && from < text.length; from = to) {
      const level = levels[from]!;
      let runs = level > 0;
      for (; to < text.length && levels[to] === level; to++) if (level % 2 === 0 && bidiClassOf(text.charCodeAt(to)) === L) runs = false;
      if (runs) roles.fill('complex', from, to);
    }
    const first = text.search(NO_SIGN);
    if (first > 0) roles.fill(own(first), 0, first);
    for (let i = Math.max(first, 1); i < text.length; i++) if (SIGN.test(text[i]!)) roles[i] ??= own(i - 1);
    return roles;
  }

  private itemize(levels: Uint8Array | undefined): void {
    this.roles = this.rolesIn(levels);
    let start = 0;
    for (const inline of this.paragraph.inlines) {
      if ('text' in inline && !inline.hidden) {
        this.itemizeText(inline.style, start, start + inline.text.length, levels);
        start += inline.text.length;
      } else if ('text' in inline) {
        if (inline.text) this.addItem('mark', start, start + inline.text.length, levels);
        start += inline.text.length;
      } else {
        const kind = 'width' in inline ? 'object' : 'tab' in inline ? 'tab' : 'shows' in inline ? 'text' : 'mark';
        if ('shows' in inline) this.addItem(kind, start, start + 1, levels,
          fontRole(inline.shows.codePointAt(0) ?? SPACE, inline.style.font.hint), false, inline.shows);
        else if ('width' in inline && inline.pieces) this.addPieces(inline.pieces, start, levels);
        else this.addItem(kind, start, start + 1, levels);
        start++;
      }
    }
  }

  private itemizeText(style: TextStyle, from: number, to: number, levels: Uint8Array | undefined): void {
    const { text, shown, longer } = this;
    if (style.together && to > from && ('lines' in style.together || this.vertical === 'eastAsian') && !BREAKS_IN.test(text.slice(from, to))) {
      this.addWhole(style, from, to, levels);
      return;
    }
    const forced = style.rtl || style.complex ? 'complex' : undefined, smallCaps = style.caps === 'small';
    // by far the most
    if (!levels && !forced && !smallCaps && !longer.size && !this.roles
      && ASCII.test(from === 0 && to === text.length ? text : text.slice(from, to))) {
      if (to > from) this.addItem('text', from, to, levels);
      return;
    }
    let start = from, role: FontRole = 'latin', small = false;
    const finish = (end: number): void => { if (end > start) this.addItem('text', start, end, levels, role, small); };
    for (let i = from; i < to; i++) {
      const code = text.codePointAt(i)!, symbol = longer.get(i);
      const kind = code === TAB ? 'tab' : breakKind(text[i]!) ? 'break' : undefined;
      if (kind || symbol) {
        finish(i);
        this.addItem(kind ?? 'text', i, i + 1, levels, forced, false, symbol);
        start = i + 1;
        continue;
      }
      let now = forced ?? (style.font.symbol && isSign(code) ? 'symbol' : this.roles?.[i] ?? fontRole(code, style.font.hint)), nowSmall: boolean = smallCaps && (shown[i] !== text[i] || (code === SPACE && style.smallCapitals !== undefined));
      if (this.vertical === 'eastAsian' && now === 'other' && this.paragraph.compatibility?.verticalType
        && (code === 0x2025 || code === 0x203b || (SQUARE_SIGNS.test(text[i]!)
          && this.paragraph.compatibility.verticalType(settingOf(style, now).font).forms))) now = 'eastAsian';
      let attached = false;
      if (i > start && code >= 0x300) {                       // a mark stays with the letter it belongs to
        const type = lineBreakClassOf(code);
        if (type === MARK || type === JOINER || text[i - 1] === '\u200d') {
          attached = true;
          now = role;
          nowSmall = small;
        }
      }
      const changes = nowSmall !== small
        || (now !== role && settingOf(style, now).font.family !== settingOf(style, role).font.family)
        || (now === 'complex') !== (role === 'complex') || (now === 'eastAsian') !== (role === 'eastAsian')
        || (now === 'eastAsian' && !attached && (presentationForm(code) || presentationForm(text.charCodeAt(start))))
        || (this.vertical === 'eastAsian' && i > start && isHalfWide(code) !== isHalfWide(text.charCodeAt(start)));
      if (i > start && (changes || (levels && levels[i] !== levels[i - 1]))) { finish(i); start = i; }
      if (i === start || now !== 'latin') role = now;
      small = nowSmall;
      if (code > 0xffff) i++;
    }
    finish(to);
  }

  // Each has its part of the one place that the object has in the text.
  private addPieces(pieces: readonly ObjectPiece[], at: number, levels: Uint8Array | undefined): void {
    pieces.forEach((part, i) => {
      this.addItem('object', at, at + 1, levels);
      this.items.push({ ...this.items.pop()!, start: at + i / pieces.length, end: at + (i + 1) / pieces.length, part });
    });
  }

  private addItem(kind: Item['kind'], start: number, end: number, levels: Uint8Array | undefined, role: FontRole = 'latin',
    small = false, shows?: string): void {
    const inline = this.inlineAt[start]!, { style } = inline, level = levels?.[start] ?? 0;
    const { font, options, share } = settingOf(style, role, small, (level & 1) === 1);
    const unit = kind === 'text' && role === 'eastAsian' && !style.offGrid ? this.paragraph.grid?.characters : undefined;
    const metrics = this.fonts.metrics(font, kind === 'text' && role !== 'latin'
      ? shows ?? this.shown.slice(start, end) : undefined);
    const item: Item = {
      kind, start, end, inline, style, level, font, options, share, eastAsian: role === 'eastAsian',
      upright: kind === 'text' && (this.vertical === 'stacked' || (this.vertical === 'eastAsian' && role === 'eastAsian' && !isHalfWide(this.shown.charCodeAt(start)))),
      metrics: this.vertical === 'stacked' && isOnSlide(this.paragraph.compatibility?.lineHeight)
        ? loosened(metrics, font.size) : metrics,
      ...(shows !== undefined && { shows }), ...(unit && { unit }),
    };
    if (kind === 'text' && !item.upright && !unit && shows === undefined && (style.spacing ?? 0) < -NARROW * font.size) this.addPiled(item);
    else if (kind === 'text' && !unit && shows === undefined && this.paragraph.compatibility?.balanceSpaces) this.addBalanced(item);
    else this.items.push(item);
  }

  private addWhole(style: TextStyle, from: number, to: number, levels: Uint8Array | undefined): void {
    const shows = this.shown.slice(from, to), role = fontRole(shows.codePointAt(0)!, style.font.hint);
    this.addItem('text', from, to, levels, role, false, shows);
    const { unit: _, ...item } = this.items.pop()!, { font, options, metrics } = item, make = 'lines' in style.together! ? twoLines : besideEachOther;
    const whole = make(shows, style, font, metrics, (text, font) => this.fonts.width(text, font, options) * (style.scale ?? 1));
    this.items.push({ ...item, whole, upright: make === besideEachOther });
  }

  // Letters that are moved together by more than they are wide lie on one another. None goes back behind the one before.
  private addPiled(item: Item): void {
    const text = this.shown.slice(item.start, item.end), widths = this.letterWidths(item, text), spacing = item.style.spacing!;
    let start = item.start, at = start;
    for (const [i, letter] of [...graphemes(text)].entries()) {
      const end = at + letter.length;
      if (widths[i]! + spacing < 0) {
        if (at > start) this.items.push({ ...item, start, end: at });
        this.items.push({ ...item, start: at, end, spacing: -widths[i]! });
        start = end;
      }
      at = end;
    }
    if (at > start) this.items.push({ ...item, start, end: at });
  }

  // The next character that Word sees there. It passes over what is hidden, bookmarks and the ends of fields, and has the letters of a field's result.
  private beside(at: number, step: 1 | -1): string | undefined {
    for (let i = at + step; i >= 0 && i < this.text.length; i += step) {
      const inline = this.inlineAt[i]!;
      if ('text' in inline ? !inline.hidden : 'width' in inline || 'tab' in inline || ('shows' in inline && !inline.isText)) return this.text[i];
      if ('shows' in inline) return inline.shows.at(step === 1 ? 0 : -1);
    }
    return undefined;
  }

  // As `balanceSpaces` says. One between two words of Latin letters stays as it is.
  private addBalanced(item: Item): void {
    const { font, options, style } = item, wide = this.paragraph.compatibility!.balanceSpaces === 'half' ? font.size / 2 : this.fonts.averageWidth?.(font);
    const isWide = (i: number): boolean => i < item.end && BLANK.test(this.text[i]!)
      && (style.font.hint === 'eastAsian' || BEFORE_WIDE.test(this.beside(i, -1) ?? ' ') || AFTER_WIDE.test(this.beside(i, 1) ?? ''));
    let { start } = item;
    for (let i = start; wide !== undefined && i < item.end; i++) {
      if (!isWide(i)) continue;
      const blank = this.text[i]!, from = i;
      while (this.text[i + 1] === blank && isWide(i + 1)) i++;
      if (from > start) this.items.push({ ...item, start, end: from });
      this.items.push({ ...item, start: from, end: i + 1, spacing: (wide - this.fonts.width(blank, font, options)) * (style.scale ?? 1) + (style.spacing ?? 0) });
      start = i + 1;
    }
    if (item.end > start) this.items.push({ ...item, start, end: item.end });
  }

  // Text that fills a width, as Word's does: too short a one has all letters but the last further apart, runs of any size by
  // the same, one that is too long has narrower letters.
  private fit(breaks: Uint8Array): void {
    const { items } = this, fitOf = (item: Item | undefined) => (item?.kind === 'text' && !item.whole ? item.style.fit : undefined);
    for (let from = 0; from < items.length; from++) {
      const fit = fitOf(items[from]);
      if (!fit) continue;
      let to = from + 1;
      for (let now = fitOf(items[to]); now && (now === fit || (now.id !== undefined && now.id === fit.id)); now = fitOf(items[to])) to++;
      const parts = items.slice(from, to), last = parts.pop()!, text = this.shown.slice(last.start, last.end);
      const end = last.end - (last.shows === undefined ? [...graphemes(text)].at(-1)!.length : last.end - last.start);
      if (end > last.start) parts.push({ ...last, end });
      parts.push({ ...last, start: end });
      const width = parts.reduce((sum, item) => sum + this.measure(item, item.start, item.end), 0), scale = fit.width / width;
      const letters = parts.reduce((sum, item) => sum + letterCount(item.shows ?? this.shown.slice(item.start, item.end)), 0);
      const apart = (fit.width - width) / Math.max(letters - 1, 1);
      items.splice(from, to - from, ...parts.map((item, i): Item => {
        const { style } = item, spacing = item.spacing ?? style.spacing ?? 0;
        return apart >= 0 || width <= 0 ? { ...item, fitted: true, spacing: spacing + (letters > 1 && i === parts.length - 1 ? 0 : Math.max(apart, 0)) }
          : { ...item, fitted: true, spacing: spacing * scale, style: { ...style, scale: (style.scale ?? 1) * scale } };
      }));
      breaks.fill(0, parts[0]!.start + 1, last.end);
      from += parts.length - 1;
    }
  }

  // In a paragraph that runs left to right, Word wants room for the spaces after a right-to-left word at the end of a line,
  // and leaves those of a run marked so where they are (word-stops-rtl-ends in tools/reference/word.ts).
  private staysAtEnd({ level }: Item): boolean {
    return level % 2 === 1 && !this.paragraph.rtl && this.paragraph.compatibility?.breaks !== 'unicode';
  }

  private cut(breaks: Uint8Array): Piece[] {
    const pieces: Piece[] = [];
    let last: Item | undefined;
    for (const item of this.items) {
      const pairs = pairsOf(this.fonts, item.font);
      let start = item.start, space = false;
      const add = (end: number): void => {
        const join = start > item.start && !item.upright ? this.kern(item, start, pairs) : 0;
        pieces.push({ item, start, end, space, ...(space && this.staysAtEnd(item) && { stays: true }), join,
          gap: this.gapBefore(item, start, last) + (start === item.start ? frameBetween(last, item) : 0), width: this.measure(item, start, end),
          breakBefore: start > 0 && (!Number.isInteger(start) || (breaks[start] !== 0 && breaks[start] !== LATE_BREAK)),
          breakLate: breaks[start] === LATE_BREAK });
        start = end;
      };
      if (item.kind === 'text' && item.shows === undefined && !item.fitted) {
        space = this.text.charCodeAt(start) === SPACE;
        const single = hasEmphasis(item.style), compress = this.paragraph.compressPunctuation === true && item.eastAsian,
          hangs = this.paragraph.hangingPunctuation === true && item.eastAsian;
        for (let i = start + 1; i < item.end; i++) {
          const now = this.text.charCodeAt(i) === SPACE;
          if (now !== space || (breaks[i] && !now) || (compress && this.punctuationMeets(i)) || (hangs && HANGS.test(this.text[i]!))
            || (single && !/[\p{M}\udc00-\udfff]/u.test(this.text[i]!))) {
            add(i);
            space = now;
          }
        }
      }
      add(item.end);
      last = item;
    }
    return pieces;
  }

  private readonly emptyIn = ({ item, start, end }: Piece): ReturnType<Analysis['emptyIn']> => {
    const half = item.eastAsian && item.kind === 'text' ? HALF * item.font.size : 0;
    return { before: half && OPENS.test(this.text[start]!) ? half : 0, after: half && CLOSES.test(this.text[end - 1]!) ? half : 0 };
  };

  private readonly spaceGives = (item: Item): number => {
    const { kind, whole, eastAsian, spacing, font, style: { scale = 1 } } = item, { spacesGiveWay, balanceSpaces } = this.paragraph.compatibility ?? {};
    if (!spacesGiveWay || kind !== 'text' || whole || eastAsian || spacing !== undefined) return 0;
    const width = this.measureText(item, ' '), letter = this.fonts.width('i', font), isMono = letter === this.fonts.width('W', font);
    const average = isMono ? letter : balanceSpaces === 'average' ? undefined : this.fonts.averageWidth?.(font), least = balanceSpaces === 'half' ? font.size / 4 : average && average / 2;
    return least === undefined ? 0 : Math.max(0, width - least * scale);
  };

  private punctuationMeets(at: number): boolean {
    const before = this.text[at - 1]!, after = this.text[at]!;
    return (CLOSES.test(before) && (CLOSES.test(after) || OPENS.test(after))) || (OPENS.test(before) && OPENS.test(after));
  }

  // Between East Asian letters and Latin ones or digits there is some room, if the paragraph wants it.
  private gapBefore(item: Item, at: number, last: Item | undefined): number {
    if (item.part) return item.part.gap ?? 0;
    const { autoSpaceLatin, autoSpaceNumbers, grid, compatibility } = this.paragraph;
    if (grid?.characters && !grid.onlyEastAsian) return 0;
    if (at !== item.start || !at || item.kind !== 'text' || (!autoSpaceLatin && !autoSpaceNumbers)) return 0;
    const inline = this.inlineAt[at - 1]!;
    if (!('text' in inline) || inline.hidden || item.shows !== undefined) return 0;
    const a = scriptBefore(this.text, at), b = this.text.codePointAt(at)!;
    if (compatibility?.gapBesideHangul === false && (HANGUL.test(a) || HANGUL.test(String.fromCodePoint(b)))) return 0;
    const isFirst = EAST_ASIAN_LETTER.test(a), other = isFirst ? String.fromCodePoint(b) : EAST_ASIAN_LETTER.test(String.fromCodePoint(b)) ? a : '';
    if (!(autoSpaceLatin && /\p{L}/u.test(other) && !EAST_ASIAN_LETTER.test(other)) && !(autoSpaceNumbers && /\p{Nd}/u.test(other))) return 0;
    const before = last?.font.size ?? item.font.size;
    return compatibility?.gapOfLettersBefore ? before * GAP_IN_WORD : (isFirst ? before : item.font.size) * SCRIPT_GAP;
  }

  // How much closer two letters at the edges of pieces stand than each on its own would.
  private kern({ font, options, style }: Item, at: number, pairs: Map<number, number>): number {
    const first = this.shown.charCodeAt(at - 1), second = this.shown.charCodeAt(at), key = first * 0x300 + second;
    if (first > 0x2ff || second > 0x2ff) return 0;             // East Asian text and marks: no pairs, and many edges
    let kern = pairs.get(key);
    if (kern === undefined) {
      const { fonts } = this, pair = this.shown.slice(at - 1, at + 1), apart = fonts.width(pair[0]!, font, options) + fonts.width(pair[1]!, font, options);
      kern = fonts.width(pair, font, options) - apart;
      if (Math.abs(kern) < 1e-6) kern = 0;
      pairs.set(key, kern);
    }
    return kern * (style.scale ?? 1);
  }

  private readonly measure = (item: Item, start: number, end: number): number => {
    if (item.kind === 'object') return item.part?.width ?? ('width' in item.inline ? item.inline.width : 0);
    return item.kind !== 'text' || end <= start ? 0 : this.measureText(item, item.shows ?? partJoined(this.shown, start, end));
  };

  // Letters below each other are as far apart as the letters of East Asia are high, or, if all are stacked, as lines are.
  private readonly stepOf = ({ font, metrics, style }: Item): number => {
    const vertical = this.paragraph.compatibility?.verticalType;
    if (vertical) return font.size * (style.scale ?? 1) * vertical(font).advance;
    if (this.vertical !== 'stacked') return font.size;
    const { ascent, descent } = fontExtent(metrics, this.paragraph.compatibility?.lineHeight);
    return ascent + descent;
  };

  readonly letterWidths = ({ font, options, style }: Item, text: string): number[] =>
    Array.from(graphemes(text), (letter) => this.fonts.width(letter, font, options) * (style.scale ?? 1));

  private readonly measureText = (item: Item, text: string): number => {
    if (item.whole) return item.whole.width;
    const { style } = item, each = item.spacing ?? style.spacing, spacing = each ? each * letterCount(text) : 0;
    if (item.unit) return letterCount(text) * Math.ceil((item.font.size + (each ?? 0)) / item.unit - 0.01) * item.unit;
    if (item.upright) return letterCount(text) * this.stepOf(item) + spacing;
    return this.fonts.width(text, item.font, item.options) * (style.scale ?? 1) + spacing;
  };
}
