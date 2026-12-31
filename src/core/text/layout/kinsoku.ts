// Which characters may not start or end a line of East Asian text. In Word the lists go by the language that the text says
// it is in: those of the two Chinas and of Japan are not the same, and text in Korean, in any other language or in none has
// no such rules at all. These are Word's own answers for some 200 characters in each language (tools/reference/word.ts:
// word-unicode2). A document may have lists of its own instead, for one language.
import type { LayoutParagraph } from '../layout.ts';
import { isWide, LINE_CLASS, MAY_BREAK, MUST_BREAK } from '../unicode/line-break.ts';

interface Rules { readonly start: ReadonlySet<string>; readonly end: ReadonlySet<string> }
const rules = (start: string, end: string): Rules => ({ start: new Set(start), end: new Set(end) });

// In all of them, and in the first two
const START = '!),.:;?]}¢’”′、。〉》」』】〕！），．：；？］｝', CLOSERS = '%°‰″℃％￠', END = '([{£¥‘“〈《「『【〔（｛', OPENERS = '$＄［￡￥';
const JAPAN = rules(`${START}${CLOSERS}々゛゜ゝゞ・ヽヾ｡｣､･ﾞﾟ`, `${END}${OPENERS}\\｢`);
const SMALL = 'ぁぃぅぇぉっゃゅょゎァィゥェォッャュョヮヵヶーｧｨｩｪｫｬｭｮｯｰ';
const strict = (usual: Rules): Rules => ({ start: new Set([...usual.start, ...SMALL]), end: usual.end });
const STRICT = strict(JAPAN);
const CHINA = rules(`${START}${CLOSERS}·ˇˉ―‖…›∶〃〗〞︶︺︾﹀﹄﹚﹜﹞＂＇｀｜～`, `${END}${OPENERS}·．〖〝﹙﹛﹝`);
const TAIWAN = rules(`${START}､·…〞︶︺︾﹀﹄﹚﹜﹞｜•‥‧﹏﹐﹑﹒﹔﹕﹖﹗︰︱︳︴︸︼﹂`, `${END}〝﹙﹛﹝‵`);
const NONE = rules('', ''), KOREAN_WORDS = rules('', '');

// PowerPoint 16.0.20326, measured with each sign in the fourth and fifth places of a four-letter line.
const FIRST = '!),.:;?]}’”、。〉》」』】〕！），．：；？', LAST = '([{‘“〈《「『【〔（';
const PPT_JAPAN = rules(`${FIRST}］｝′${CLOSERS}々゛゜ゝゞ・ヽヾ｡｣､･ﾞﾟ`, `${LAST}｛${OPENERS}\\｢`), PPT_STRICT = strict(PPT_JAPAN);
const PPT_CHINA = rules(`${FIRST}］｝々·¨ˇ‖…∶〃〗＂＇｀｜～—`, `${LAST}｛［〖·．`);
const PPT_TAIWAN = rules(`${FIRST}′·…〞︶︺︾﹀﹄﹚﹜﹞｜‥﹏﹐﹑﹒﹔﹕﹖﹗︰︱︳︴︸︼﹂—–`, `${LAST}〝﹙﹛﹝‵︵︷︹︻︽︿﹁﹃`);
const PPT_KOREA = rules(`${FIRST}］｝%°℃％￠>`, `${LAST}｛${OPENERS}\\<€￦`);

type LineBreakRules = NonNullable<LayoutParagraph['lineBreakRules']>;
const lists = new WeakMap<LineBreakRules, Rules>();

function rulesFor(language: string, own: LineBreakRules, wordWrap: boolean): Rules {
  const { language: whose, notAtStart, notAtEnd, strict, byLanguage } = own;
  let tag = language.toLowerCase(), usual: Rules;
  if (byLanguage === 'powerPoint') {
    // The two Simplified Chinese locales share one custom list. Even neutral Chinese uses the other one.
    if (/^zh\b/.test(tag)) tag = /-(cn|sg)\b/.test(tag) ? 'zh-cn' : 'zh-tw';
    else if (/^ja\b/.test(tag)) tag = 'ja-jp';
    else if (/^ko\b/.test(tag)) {
      if (wordWrap && tag === 'ko-kr') return KOREAN_WORDS;
      tag = 'ko-kr';
    } else return NONE;
    usual = tag === 'ja-jp' ? (strict ? PPT_STRICT : PPT_JAPAN) : tag === 'zh-cn' ? PPT_CHINA : tag === 'zh-tw' ? PPT_TAIWAN : PPT_KOREA;
  } else usual = tag.startsWith('ja') ? (strict ? STRICT : JAPAN) : !tag.startsWith('zh') ? NONE : /tw|hk|mo|hant/.test(tag) ? TAIWAN : CHINA;
  if ((notAtStart ?? notAtEnd) === undefined || usual === STRICT || (whose && whose.toLowerCase() !== tag)) return usual;
  // A deck supplies the same two lists to every paragraph. A partial list still needs the defaults of the current language.
  if (notAtStart !== undefined && notAtEnd !== undefined) {
    let pair = lists.get(own);
    if (!pair) lists.set(own, (pair = rules(notAtStart, notAtEnd)));
    return pair;
  }
  return { start: notAtStart === undefined ? usual.start : new Set(notAtStart), end: notAtEnd === undefined ? usual.end : new Set(notAtEnd) };
}

const { CM, ZWJ, GL, WJ, SP, ZW, BK, CR, LF, NL, H2, H3, JL, JV, JT } = LINE_CLASS;
// Hangul follows Word's word boundaries. PowerPoint still consults its lists beside Hangul.
const PPT_APART: ReadonlySet<number> = new Set([CM, ZWJ, GL, WJ, SP, ZW, BK, CR, LF, NL, JL, JV, JT]);
const APART: ReadonlySet<number> = new Set([...PPT_APART, H2, H3]);
const TAB = 9, OBJECT = 0xfffc;
export const LATE_BREAK = 3;               // a line may end here if there is no other place in it

// Corrects the breaks beside the letters of East Asia, which Unicode's rules have found for text in no language.
export function keepRules(text: string, breaks: Uint8Array, own: LineBreakRules, classOf: (code: number, index: number) => number, languageAt: (index: number) => string | undefined,
  { wordWrap = true, eastAsianLineBreak = true, western }: Pick<LayoutParagraph, 'wordWrap' | 'eastAsianLineBreak'> & { western: boolean }): void {
  const known = new Map<string | undefined, Rules>();
  const apart = own.byLanguage === 'powerPoint' ? PPT_APART : APART;
  const rulesAt = (index: number): Rules => {
    const language = languageAt(index);
    let found = known.get(language);
    if (!found) known.set(language, (found = rulesFor(language ?? '', own, wordWrap)));
    return found;
  };
  for (let i = 1; i < text.length; i++) {
    const before = text.charCodeAt(i - 1), after = text.codePointAt(i)!;
    if (breaks[i] === MUST_BREAK || (after >= 0xdc00 && after < 0xe000) || before === TAB || after === TAB || before === OBJECT || after === OBJECT) continue;
    const isPair = before >= 0xdc00 && before < 0xe000, first = isPair ? text.codePointAt(i - 2)! : before;
    // When PowerPoint lets Western words break at any letter, its lists also govern the punctuation among those letters.
    if (!(western || isWide(first) || isWide(after)) || apart.has(classOf(first, isPair ? i - 2 : i - 1)) || apart.has(classOf(after, i))) continue;
    const right = rulesAt(i), left = rulesAt(i - 1);
    if (right === KOREAN_WORDS && left === KOREAN_WORDS) breaks[i] = LATE_BREAK;
    else if (!eastAsianLineBreak) breaks[i] = MAY_BREAK;
    else breaks[i] = right.start.has(after > 0xffff ? text.slice(i, i + 2) : text[i]!) || left.end.has(isPair ? text.slice(i - 2, i) : text[i - 1]!) ? 0 : MAY_BREAK;
  }
}
