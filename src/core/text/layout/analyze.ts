// A paragraph made ready for breaking into lines, which does not depend on how wide they will be. The text is cut into
// items, stretches of one formatting, font and direction, and those into pieces: words, runs of spaces, tabs, objects.
// A line is a row of pieces. This is remembered for each paragraph, so laying it out again in another place is cheap.
import { entryOf } from '../../entries.ts';
import type { Fonts, FontMetrics, TextOptions } from '../../fonts/fonts.ts';
import { isItself } from '../../fonts/substitutes.ts';
import { isSymbolFont, symbolFor } from '../../fonts/symbols.ts';
import type { Font } from '../../paint/scene.ts';
import type { LayoutInline, LayoutParagraph, ObjectPiece, TextStyle } from '../layout.ts';
import { bidiClassOf, bidiLevels, hasRightToLeft, L, R } from '../unicode/bidi.ts';
import { BIDI_CLASS, LINE_BREAK } from '../unicode/data.ts';
import { lineBreakClassOf } from '../unicode/line-break.ts';
import { officeBreaks } from './breaks.ts';
import { fontExtent } from './height.ts';
import { capitals, familyFor, fontRole, graphemes, letterCount, SMALL_CAPITALS, type FontRole } from './characters.ts';

export type Vertical = 'eastAsian' | 'stacked' | undefined;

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
  readonly shows?: string;                // text that stands for the one character this is
  readonly upright: boolean;
  readonly eastAsian: boolean;
  readonly spacing?: number;               // instead of the style's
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
  readonly space: boolean;                // only spaces: hangs at the end of a line
  readonly breakBefore: boolean;          // a line may end before it
}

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
}

const OBJECT = '\ufffc', SPACE = 0x20, TAB = 9;
const BREAKS: Readonly<Record<string, 'line' | 'page' | 'column'>> = {
  '\v': 'line', '\n': 'line', '\u2028': 'line', '\f': 'page', '\x0e': 'column',
};
export const breakKind = (char: string): 'line' | 'page' | 'column' | undefined => entryOf(BREAKS, char);

const lineClass = (name: (typeof LINE_BREAK.values)[number]): number => LINE_BREAK.values.indexOf(name);
const MARK = lineClass('CM'), JOINER = lineClass('ZWJ'), IDEOGRAPH = lineClass('ID'), LETTER = lineClass('AL'),
  SEPARATOR = lineClass('BA');
const BOUNDARY_NEUTRAL = BIDI_CLASS.values.indexOf('BN');

const ASCII = /^[ -~]*$/;
const EAST_ASIAN_LETTER = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Bopomofo}々〆ー]/u;
export const HANGS = /^[、。，．､｡,.]$/;  // punctuation that may stand in the margin after a letter of East Asia
const SCRIPT_GAP = 0.2;                    // of the size, as in LibreOffice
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
const remembered = new WeakMap<LayoutParagraph, Remembered>();

export function analyze(paragraph: LayoutParagraph, fonts: Fonts, vertical?: Vertical): Analysis {
  const known = remembered.get(paragraph);
  if (known && known.fonts === fonts && known.vertical === vertical) return known.analysis;
  const analysis = new Analyzer(paragraph, fonts, vertical).run();
  remembered.set(paragraph, { fonts, vertical, analysis });
  return analysis;
}

// ---- fonts ----

interface Setting { readonly font: Font; readonly options: TextOptions }
const settings = new WeakMap<TextStyle, (Setting | undefined)[]>();
const ROLES: readonly FontRole[] = ['latin', 'other', 'eastAsian', 'complex', 'symbol'];

// The font of a style for one of its roles, at the size it is shown in, and the features to measure and draw it with:
// kerning unless the style says no, ligatures only if it asks for them. The same objects for the same style, which is
// what makes looking them up in `Fonts` quick.
export function settingOf(style: TextStyle, role: FontRole = 'latin', small = false, rtl = false): Setting {
  let known = settings.get(style);
  if (!known) settings.set(style, (known = []));
  return (known[ROLES.indexOf(role) * 4 + Number(small) * 2 + Number(rtl)] ??= makeSetting(style, role, small, rtl));
}

function makeSetting(style: TextStyle, role: FontRole, small: boolean, rtl: boolean): Setting {
  const complex = role === 'complex';
  const size = ((complex && style.sizeComplex) || style.size) * (style.shift?.scale ?? 1) * (small ? SMALL_CAPITALS : 1);
  const bold = (complex ? style.boldComplex : undefined) ?? style.bold,
    italic = (complex ? style.italicComplex : undefined) ?? style.italic;
  const features = [...(style.kerning === false ? ['-kern'] : []), ...(style.features?.includes('liga') ? [] : ['-liga', '-clig']),
    ...(style.features ?? [])];
  return {
    font: { family: familyFor(style, role), size, ...(bold && { bold }), ...(italic && { italic }) },
    options: { ...(rtl && { rtl }), features, ...(style.language && { language: style.language }) },
  };
}

// The text of a style as it is shown: with capitals, and with characters for the pictures of a symbol font that is
// missing. For letters that become longer than one unit, `longer` is told instead.
function asShown(text: string, style: TextStyle, fonts: Fonts, longer: (index: number, text: string) => void): string {
  const letters = symbolFamily(style, fonts), signs = symbolFamily(style, fonts, true);
  if (!letters && !signs) return style.caps ? capitals(text, style.language) : text;
  let shown = '';
  for (let i = 0; i < text.length; i++) {
    const char = text[i]!, family = isSign(char.charCodeAt(0)) ? signs : letters;
    const symbol = !family || char < ' ' ? char : symbolFor(family, char);
    if (symbol.length === 1) shown += symbol;
    else { longer(i, symbol); shown += char; }
  }
  return shown;
}

const isSign = (code: number): boolean => code >= 0xf000 && code <= 0xf0ff;

// The symbol font that a style's letters are in, or its `signs` (U+F000 to U+F0FF), if it has to be replaced. A symbol font
// beside others is for the signs only: PowerPoint gives it to the words after an arrow, too.
export function symbolFamily({ font }: TextStyle, fonts: Fonts, signs = false): string | undefined {
  const family = signs ? font.symbol ?? font.latin : font.latin;
  return isSymbolFont(family) && !isItself(family, fonts.resolve(family)) ? family : undefined;
}

export const hasEmphasis = ({ style }: Item): boolean => style.emphasis !== undefined && style.emphasis !== 'none';

// Kerning of pairs of letters by font. The object of `settingOf` stands for the options too.
const kerned = new WeakMap<Fonts, WeakMap<Font, Map<string, number>>>();
function pairsOf(fonts: Fonts, font: Font): Map<string, number> {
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
    this.itemize(bidi ? bidiLevels(this.text, baseLevel ? 'rtl' : 'ltr', { classOf: this.directionOf }).levels : undefined);
    const pieces = this.cut(officeBreaks(this.text, paragraph,
      paragraph.inlines.every((inline) => 'text' in inline && !inline.hidden) ? undefined : this.breakClassOf));
    return {
      text: this.text, shown: this.shown, pieces, baseLevel, measure: this.measure, measureText: this.measureText,
      letterWidths: this.letterWidths, emptyIn: this.emptyIn,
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
    // A run marked as right to left turns the punctuation in it, which has no direction of its own.
    return inline.style.rtl && code >= SPACE && /[\p{P}\p{S}\p{Zs}]/u.test(String.fromCodePoint(code)) ? R : bidiClassOf(code);
  };

  private readonly breakClassOf = (code: number, index: number): number => {
    const inline = this.inlineAt[index]!;
    if (!('embed' in inline)) return inline.hidden ? MARK : lineBreakClassOf(code);
    return 'shows' in inline ? LETTER : 'width' in inline ? IDEOGRAPH : 'tab' in inline ? SEPARATOR : MARK;
  };

  private itemize(levels: Uint8Array | undefined): void {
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
    const forced = style.rtl || style.complex ? 'complex' : undefined, smallCaps = style.caps === 'small';
    // by far the most
    if (!levels && !forced && !smallCaps && !longer.size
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
      let now = forced ?? (style.font.symbol && isSign(code) ? 'symbol' : fontRole(code, style.font.hint)), nowSmall = smallCaps && shown[i] !== text[i];
      if (i > start && code >= 0x300) {                       // a mark stays with the letter it belongs to
        const type = lineBreakClassOf(code);
        if (type === MARK || type === JOINER || text[i - 1] === '\u200d') {
          now = role;
          nowSmall = small;
        }
      }
      const changes = nowSmall !== small
        || (now !== role && settingOf(style, now).font.family !== settingOf(style, role).font.family)
        || (now === 'complex') !== (role === 'complex') || (now === 'eastAsian') !== (role === 'eastAsian');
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
    const { font, options } = settingOf(style, role, small, (level & 1) === 1);
    const unit = kind === 'text' && role === 'eastAsian' && !style.offGrid ? this.paragraph.grid?.characters : undefined;
    const metrics = this.fonts.metrics(font, kind === 'text' && role !== 'latin'
      ? shows ?? this.shown.slice(start, end) : undefined);
    const item: Item = {
      kind, start, end, inline, style, level, font, options, eastAsian: role === 'eastAsian',
      upright: kind === 'text' && (this.vertical === 'stacked' || (this.vertical === 'eastAsian' && role === 'eastAsian')),
      metrics: this.vertical === 'stacked' && this.paragraph.compatibility?.lineHeight === 'slides'
        ? loosened(metrics, font.size) : metrics,
      ...(shows !== undefined && { shows }), ...(unit && { unit }),
    };
    if (kind === 'text' && !item.upright && !unit && shows === undefined && (style.spacing ?? 0) < -NARROW * font.size) this.addPiled(item);
    else this.items.push(item);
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

  private cut(breaks: Uint8Array): Piece[] {
    const pieces: Piece[] = [];
    for (const item of this.items) {
      const pairs = pairsOf(this.fonts, item.font);
      let start = item.start, space = false;
      const add = (end: number): void => {
        const join = start > item.start && !item.upright ? this.kern(item, start, pairs) : 0;
        pieces.push({ item, start, end, space, join, gap: this.gapBefore(item, start), width: this.measure(item, start, end),
          breakBefore: start > 0 && (!Number.isInteger(start) || breaks[start] !== 0) });
        start = end;
      };
      if (item.kind === 'text' && item.shows === undefined) {
        space = this.text.charCodeAt(start) === SPACE;
        const single = hasEmphasis(item), compress = this.paragraph.compressPunctuation === true && item.eastAsian,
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
    }
    return pieces;
  }

  private readonly emptyIn = ({ item, start, end }: Piece): ReturnType<Analysis['emptyIn']> => {
    const half = item.eastAsian && item.kind === 'text' ? HALF * item.font.size : 0;
    return { before: half && OPENS.test(this.text[start]!) ? half : 0, after: half && CLOSES.test(this.text[end - 1]!) ? half : 0 };
  };

  private punctuationMeets(at: number): boolean {
    const before = this.text[at - 1]!, after = this.text[at]!;
    return (CLOSES.test(before) && (CLOSES.test(after) || OPENS.test(after))) || (OPENS.test(before) && OPENS.test(after));
  }

  // Between East Asian letters and Latin ones or digits there is some room, if the paragraph wants it.
  private gapBefore(item: Item, at: number): number {
    if (item.part) return item.part.gap ?? 0;
    const { autoSpaceLatin, autoSpaceNumbers, grid } = this.paragraph;
    if (grid?.characters) return 0;
    if (at !== item.start || !at || item.kind !== 'text' || (!autoSpaceLatin && !autoSpaceNumbers)) return 0;
    const before = this.inlineAt[at - 1]!;
    if (!('text' in before) || before.hidden || item.shows !== undefined) return 0;
    const a = scriptBefore(this.text, at), b = this.text.codePointAt(at)!;
    const other = EAST_ASIAN_LETTER.test(a) ? String.fromCodePoint(b) : EAST_ASIAN_LETTER.test(String.fromCodePoint(b)) ? a : '';
    return (autoSpaceLatin && /\p{L}/u.test(other) && !EAST_ASIAN_LETTER.test(other))
      || (autoSpaceNumbers && /\p{Nd}/u.test(other)) ? item.font.size * SCRIPT_GAP : 0;
  }

  // How much closer two letters at the edges of pieces stand than each on its own would.
  private kern({ font, options, style }: Item, at: number, pairs: Map<string, number>): number {
    const a = this.shown[at - 1]!, b = this.shown[at]!, pair = a + b;
    if (a > '\u02ff' || b > '\u02ff') return 0;                // East Asian text and marks: no pairs, and many edges
    let kern = pairs.get(pair);
    if (kern === undefined) {
      const { fonts } = this, apart = fonts.width(a, font, options) + fonts.width(b, font, options);
      kern = (fonts.width(pair, font, options) - apart) * (style.scale ?? 1);
      if (Math.abs(kern) < 1e-6) kern = 0;
      pairs.set(pair, kern);
    }
    return kern;
  }

  private readonly measure = (item: Item, start: number, end: number): number => {
    if (item.kind === 'object') return item.part?.width ?? ('width' in item.inline ? item.inline.width : 0);
    return item.kind !== 'text' || end <= start ? 0 : this.measureText(item, item.shows ?? this.shown.slice(start, end));
  };

  // Letters below each other are as far apart as the letters of East Asia are high, or, if all are stacked, as lines are.
  private readonly stepOf = ({ font, metrics }: Item): number => {
    if (this.vertical !== 'stacked') return font.size;
    const { ascent, descent } = fontExtent(metrics, this.paragraph.compatibility?.lineHeight);
    return ascent + descent;
  };

  readonly letterWidths = ({ font, options, style }: Item, text: string): number[] =>
    Array.from(graphemes(text), (letter) => this.fonts.width(letter, font, options) * (style.scale ?? 1));

  private readonly measureText = (item: Item, text: string): number => {
    const { style } = item, each = item.spacing ?? style.spacing, spacing = each ? each * letterCount(text) : 0;
    if (item.unit) return letterCount(text) * Math.ceil(item.font.size / item.unit - 0.01) * item.unit;
    if (item.upright) return letterCount(text) * this.stepOf(item) + spacing;
    return this.fonts.width(text, item.font, item.options) * (style.scale ?? 1) + spacing;
  };
}
