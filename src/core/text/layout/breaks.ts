// Where lines may end in office documents. The Unicode rules are the frame; Word departs from them:
// - text without East Asian letters ends a line only after spaces, hyphens and dashes: not after the / of "and/or",
//   but after the hyphen of "COVID-19". Text from LibreOffice (`breaks: 'unicode'`) follows Unicode here.
// - Hangul ends a line at spaces only, unless `wordWrap` is off.
// - Japanese small letters may start a line (the "standard" level of Word's rules).
// - Thai, Lao, Khmer and Burmese, which do not mark where words end, are cut into words by the browser's dictionary.
import type { LayoutParagraph } from '../layout.ts';
import { LINE_BREAK } from '../unicode/data.ts';
import { isWide, lineBreakClassOf, lineBreaks, MAY_BREAK, MUST_BREAK } from '../unicode/line-break.ts';

const classNumber = (name: (typeof LINE_BREAK.values)[number]): number => LINE_BREAK.values.indexOf(name);
const SMALL_KANA = classNumber('CJ'), IDEOGRAPH = classNumber('ID'), COMPLEX = classNumber('SA'), MARK = classNumber('CM'),
  JOINER = classNumber('ZWJ');
const HANGUL = new Set((['H2', 'H3', 'JL', 'JV', 'JT'] as const).map(classNumber));

const SEES_BREAKS = /[^\w\s.,;:'"()\u00a0-\u02ff]/;      // no hyphen, dash or other script: the only breaks are at spaces
// nor anything that may not begin a line
const PLAIN = /^(?:[A-Za-z0-9\u00c0-\u00d6\u00d8-\u00f6\u00f8-\u02af.,;:']| +(?![ .,;:']))*$/;
const COMPLEX_WORDS = /[\u0e00-\u0eff\u1000-\u109f\u1780-\u17ff\u1950-\u19df\u1a20-\u1aaf\ua9e0-\ua9ff\uaa60-\uaadf]+/g;
// after these there is a break in any text
const AFTER = /[\t\-\u00ad\u1680\u2000-\u2006\u2008-\u200b\u2010\u2012-\u2014\u205f\u3000]/;
const LETTER_OR_DIGIT = /[\p{L}\p{N}]/u;

type Rules = Pick<LayoutParagraph, 'wordWrap' | 'eastAsianLineBreak' | 'compatibility'>;

// For each unit of the text whether a line may end before it. `classOf` gives the line breaking class of each.
export function officeBreaks(text: string, rules: Rules,
  classOf: (code: number, index: number) => number = lineBreakClassOf): Uint8Array {
  if (rules.wordWrap === false) return anywhere(text, rules, classOf);
  if (classOf === lineBreakClassOf && PLAIN.test(text)) return afterSpaces(text);
  const breaks = lineBreaks(text,
    { classOf: (code, index) => { const type = classOf(code, index); return type === SMALL_KANA ? IDEOGRAPH : type; } });
  if (SEES_BREAKS.test(text)) {
    const word = rules.compatibility?.breaks !== 'unicode';
    for (let i = 1; i < text.length; i++) {
      const before = text.charCodeAt(i - 1), after = text.charCodeAt(i);
      if (before === 0x20 || breaks[i] === MUST_BREAK) continue;
      if (before < 0x1100 && after < 0x1100) {
        if (!breaks[i]) { if (before === 0x2d && after !== 0x2d && splitsWord(text, i)) breaks[i] = MAY_BREAK; }
        else if (word && !AFTER.test(text[i - 1]!)) breaks[i] = 0;
      } else if (breaks[i]) {
        const a = classOf(before, i - 1), b = classOf(after, i);
        if (HANGUL.has(a) && (HANGUL.has(b) || b === MARK)) breaks[i] = 0;
        else if (word && before !== 0xfffc && after !== 0xfffc && isNarrow(before) && isNarrow(after) && !AFTER.test(text[i - 1]!))
          breaks[i] = 0;
        else if (rules.eastAsianLineBreak === false) breaks[i] = MAY_BREAK;
      } else if (rules.eastAsianLineBreak === false && (isWide(before) || isWide(after)) && after !== 0x20 && classOf(after, i)
        !== MARK) breaks[i] = MAY_BREAK;
    }
    addDictionaryBreaks(text, breaks);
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
const splitsWord = (text: string, i: number): boolean => i > 1 && LETTER_OR_DIGIT.test(text[i - 2]!)
  && LETTER_OR_DIGIT.test(text[i]!);

function anywhere(text: string, rules: Rules, classOf: (code: number, index: number) => number): Uint8Array {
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
function addDictionaryBreaks(text: string, breaks: Uint8Array): void {
  for (const match of text.matchAll(COMPLEX_WORDS)) {
    words ??= new Intl.Segmenter('th', { granularity: 'word' });
    for (const { index } of words.segment(match[0])) {
      const at = match.index + index;
      if (index && lineBreakClassOf(text.charCodeAt(at)) === COMPLEX) breaks[at] = MAY_BREAK;
    }
  }
}
