// Where lines may end in office documents. The Unicode rules are the frame; Word departs from them:
// - text without East Asian letters ends a line only after spaces, hyphens and dashes: not after the / of "and/or",
//   but after the hyphen of "COVID-19", and after any space: also before the ! of "eh !". Text from LibreOffice (`breaks: 'unicode'`) follows Unicode here, but for the
//   slash: "and/or" is only cut if it does not fit into a line of its own (`LATE_BREAK`).
//   Text that Word compresses (`breaks: 'spaces'`) has none after hyphens and dashes either: what is too long for a line is cut anywhere.
// - Hangul ends a line at spaces only, unless `wordWrap` is off.
// - Japanese small letters may start a line (the "standard" level of Word's rules), unless the document is strict about
//   them. It may also have lists of its own.
// - Thai, Lao, Khmer and Burmese use the browser's dictionary, except Thai in Word.
import type { LayoutParagraph } from '../layout.ts';
import { keepRules, LATE_BREAK } from './kinsoku.ts';
import { isWide, LINE_CLASS, lineBreakClassOf, lineBreaks, MAY_BREAK, MUST_BREAK } from '../unicode/line-break.ts';

const { CJ: SMALL_KANA, ID: IDEOGRAPH, SA: COMPLEX, CM: MARK, ZWJ: JOINER, CL, CP, EX, IS, NS, OP, H2, H3, JL, JV, JT, WJ } = LINE_CLASS;
const KEPT_FROM_START = new Set([CL, CP, EX, IS, NS, SMALL_KANA]), HANGUL = new Set([H2, H3, JL, JV, JT]);

const NEVER_FIRST = new Set([MARK, JOINER, WJ]);
const SEES_BREAKS = /[^\w\s.,;:'"()\u00a0-\u02ff]/;      // no hyphen, dash or other script: the only breaks are at spaces
// nor anything that may not begin a line. Said by what is not in it: a pattern for the whole of a text runs out of stack at some million letters
const NOT_PLAIN = /[^A-Za-z0-9\u00c0-\u00d6\u00d8-\u00f6\u00f8-\u02af .,;:']| [.,;:']/;
const COMPLEX_WORDS = /[\u0e00-\u0eff\u1000-\u109f\u1780-\u17ff\u1950-\u19df\u1a20-\u1aaf\ua9e0-\ua9ff\uaa60-\uaadf]+/g;
// after these there is a break in any text: spaces, hyphens and dashes, and the points between syllables of Tibetan and words of Ethiopic
const AFTER = /[\t\-\u00ad\u0f0b\u0f34\u1361\u1680\u2000-\u2006\u2008-\u200b\u2010\u2012-\u2014\u205f\u3000]/;
// scripts without spaces whose lines may end after any syllable, which Unicode knows: Balinese, Javanese, Cham
const SYLLABLES = /[\u1b00-\u1bff\ua980-\ua9df\uaa00-\uaa5f]/;
const DASH = /[-\u2010\u2012-\u2014]/;
const EAST_ASIAN = /[\u2e80-\u9fff\uac00-\ud7a3\ud840-\ud8bf\uf900-\ufaff\uff00-\uffef]/;
// Here every pair is wide and neither half is a mark, space, joiner or Hangul. The language lists decide every boundary.
const ALL_WIDE = /^[\u3001-\u3029\u3041-\u3096\u309b-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uff01-\uff5e]+$/;
const LETTER_OR_DIGIT = /[\p{L}\p{N}]/u, DIGIT = /\d/;

export { LATE_BREAK };

type Rules = Pick<LayoutParagraph, 'wordWrap' | 'eastAsianLineBreak' | 'lineBreakRules' | 'compatibility'>;
type ClassOf = (code: number, index: number) => number;
type LanguageAt = (index: number) => string | undefined;

// With lists of a document's own, only what is in them may not start or end a line.
function withOwnRules(classOf: ClassOf, { notAtStart, notAtEnd }: { notAtStart: string | undefined; notAtEnd: string | undefined }): ClassOf {
  const starts = new Set(Array.from(notAtStart ?? '', (char) => char.codePointAt(0)!)), ends = new Set(Array.from(notAtEnd ?? '', (char) => char.codePointAt(0)!));
  return (code, index) => {
    if (starts.has(code)) return CL;
    if (ends.has(code)) return OP;
    const type = classOf(code, index);
    return (notAtStart !== undefined && KEPT_FROM_START.has(type) || notAtEnd !== undefined && type === OP) && isWide(code) ? IDEOGRAPH : type;
  };
}

// For each unit of the text whether a line may end before it. `classOf` gives the line breaking class of each, `languageAt`
// the language of the letters of East Asia there.
export function officeBreaks(text: string, rules: Rules, classOf: ClassOf = lineBreakClassOf, languageAt: LanguageAt = () => undefined): Uint8Array {
  const { notAtStart, notAtEnd, strict, byLanguage } = rules.lineBreakRules ?? {};
  const slides = byLanguage === 'powerPoint', freely = slides && rules.wordWrap === false && text.length > 0;
  // PowerPoint's Korean option permits breaks between syllables and leaves Western words intact either way.
  if (byLanguage && rules.lineBreakRules && (slides || rules.eastAsianLineBreak !== false) && (freely || EAST_ASIAN.test(text))) {
    const korean = freely && /^ko-kr$/i.test(languageAt(0) ?? ''), { wordWrap = true, eastAsianLineBreak = true } = rules;
    const breaks = classOf === lineBreakClassOf && ALL_WIDE.test(text) ? new Uint8Array(text.length)
      : officeBreaks(text, { wordWrap: korean || wordWrap, ...(rules.compatibility && { compatibility: rules.compatibility }) }, classOf);
    keepRules(text, breaks, rules.lineBreakRules, classOf, languageAt, { wordWrap, eastAsianLineBreak, western: freely && !korean });
    return breaks;
  }
  if ((notAtStart ?? notAtEnd) !== undefined && EAST_ASIAN.test(text))
    return officeBreaks(text, { ...rules, lineBreakRules: { strict: strict === true } }, withOwnRules(classOf, { notAtStart, notAtEnd }));
  if (rules.wordWrap === false) return anywhere(text, rules, classOf);
  if (classOf === lineBreakClassOf && !NOT_PLAIN.test(text)) return afterSpaces(text);
  const breaks = lineBreaks(text,
    { classOf: (code, index) => { const type = classOf(code, index); return type === SMALL_KANA && !strict ? IDEOGRAPH : type; } });
  const { breaks: kind } = rules.compatibility ?? {}, word = kind !== 'unicode';
  if (word || SEES_BREAKS.test(text)) {
    for (let i = 1; i < text.length; i++) {
      const before = text.charCodeAt(i - 1), after = text.charCodeAt(i);
      if (breaks[i] === MUST_BREAK) continue;
      if (before === 0x20) {
        if (word && !breaks[i] && after !== 0x20 && !NEVER_FIRST.has(classOf(after, i))) breaks[i] = MAY_BREAK;
        continue;
      }
      if (kind === 'spaces' && DASH.test(text[i - 1]!) && isNarrow(after)) breaks[i] = 0;
      else if (before < 0x1100 && after < 0x1100) {
        if (!breaks[i]) { if (before === 0x2d && after !== 0x2d && splitsWord(text, i, word)) breaks[i] = MAY_BREAK; }
        else if (word && !AFTER.test(text[i - 1]!)) breaks[i] = 0;
      } else if (breaks[i]) {
        const a = classOf(before, i - 1), b = classOf(after, i);
        if (HANGUL.has(a) && (HANGUL.has(b) || b === MARK)) breaks[i] = 0;
        else if (word && before !== 0xfffc && after !== 0xfffc && isNarrow(before) && isNarrow(after) && !AFTER.test(text[i - 1]!) && !SYLLABLES.test(text[i]!))
          breaks[i] = 0;
        else if (rules.eastAsianLineBreak === false) breaks[i] = MAY_BREAK;
      } else if (rules.eastAsianLineBreak === false && (isWide(before) || isWide(after)) && after !== 0x20 && classOf(after, i)
        !== MARK) breaks[i] = MAY_BREAK;
    }
    if (!word) breakAtSlashes(text, breaks);
    addDictionaryBreaks(text, breaks, kind === 'word');
  }
  return breaks;
}

// As LibreOffice has it, which does begin a line with a slash after a space.
function breakAtSlashes(text: string, breaks: Uint8Array): void {
  for (let at = text.indexOf('/'); at >= 0; at = text.indexOf('/', at + 1)) {
    if (text[at - 1] === ' ') breaks[at] = MAY_BREAK;
    if (breaks[at + 1] === MAY_BREAK) breaks[at + 1] = LATE_BREAK;
  }
}

// In a Visio column, a space takes precedence over any break between
// upright letters. A word longer than a column is split by the filler
// at the last grapheme that fits, even before punctuation.
export function columnBreaks(text: string): Uint8Array {
  const breaks = new Uint8Array(text.length);
  for (let i = 1; i < text.length; i++) {
    if (text[i] !== ' ' && (text[i - 1] === ' ' || AFTER.test(text[i - 1]!))) breaks[i] = MAY_BREAK;
  }
  return breaks;
}

function afterSpaces(text: string): Uint8Array {
  const breaks = new Uint8Array(text.length);
  for (let at = text.indexOf(' '); at >= 0; at = text.indexOf(' ', at + 1)) if (at + 1 < text.length && text[at + 1] !== ' ')
    breaks[at + 1] = MAY_BREAK;
  return breaks;
}

// the halves of pairs are left as they are
const isNarrow = (unit: number): boolean => (unit < 0xd800 || unit > 0xdfff) && !isWide(unit);

// A hyphen between letters or digits: 'B-52', '555-1234', but not '-5'.
// LibreOffice cuts "11-19" and "well-known", but not "COVID-19".
const splitsWord = (text: string, i: number, word: boolean): boolean => i > 1 && LETTER_OR_DIGIT.test(text[i - 2]!)
  && LETTER_OR_DIGIT.test(text[i]!) && (word || !DIGIT.test(text[i]!) || DIGIT.test(text[i - 2]!));

function anywhere(text: string, rules: Rules, classOf: ClassOf): Uint8Array {
  const breaks = lineBreaks(text, { classOf });
  for (let i = 1; i < text.length; i++) {
    const before = text.charCodeAt(i - 1), after = text.charCodeAt(i);
    if (breaks[i] || after === 0x20 || (after >= 0xdc00 && after < 0xe000) || before === 0x200d) continue;
    const type = classOf(after, i);
    if (type !== MARK && type !== JOINER
      && (rules.eastAsianLineBreak === false
      || (LETTER_OR_DIGIT.test(text[i - 1]!) && LETTER_OR_DIGIT.test(text[i]!)))) breaks[i] = MAY_BREAK;
  }
  return breaks;
}

let words: Intl.Segmenter | undefined;
function addDictionaryBreaks(text: string, breaks: Uint8Array, word: boolean): void {
  for (const match of text.matchAll(COMPLEX_WORDS)) {
    // Word keeps Thai together until it has to split a long word. Explicit
    // zero-width spaces still break (word-unicode2 T1 to T3, word-stops-thai TH1).
    if (word && /^[\u0e00-\u0e7f]+$/.test(match[0])) continue;
    words ??= new Intl.Segmenter('th', { granularity: 'word' });
    for (const { index } of words.segment(match[0])) {
      const at = match.index + index;
      if (index && lineBreakClassOf(text.charCodeAt(at)) === COMPLEX) breaks[at] = MAY_BREAK;
    }
  }
}
