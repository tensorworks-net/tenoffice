// Which characters may not start or end a line of Chinese or Japanese in Word. The lists go by the language that the text says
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
const STRICT = rules(`${[...JAPAN.start].join('')}ぁぃぅぇぉっゃゅょゎァィゥェォッャュョヮヵヶーｧｨｩｪｫｬｭｮｯｰ`, [...JAPAN.end].join(''));
const CHINA = rules(`${START}${CLOSERS}·ˇˉ―‖…›∶〃〗〞︶︺︾﹀﹄﹚﹜﹞＂＇｀｜～`, `${END}${OPENERS}·．〖〝﹙﹛﹝`);
const TAIWAN = rules(`${START}､·…〞︶︺︾﹀﹄﹚﹜﹞｜•‥‧﹏﹐﹑﹒﹔﹕﹖﹗︰︱︳︴︸︼﹂`, `${END}〝﹙﹛﹝‵`);
const NONE = rules('', '');

type LineBreakRules = NonNullable<LayoutParagraph['lineBreakRules']>;

function rulesFor(language: string, { language: whose, notAtStart, notAtEnd, strict }: LineBreakRules): Rules {
  const tag = language.toLowerCase(), usual = tag.startsWith('ja') ? (strict ? STRICT : JAPAN) : !tag.startsWith('zh') ? NONE : /tw|hk|mo|hant/.test(tag) ? TAIWAN : CHINA;
  if ((notAtStart ?? notAtEnd) === undefined || usual === STRICT || (whose && whose.toLowerCase() !== tag)) return usual;
  return { start: notAtStart === undefined ? usual.start : new Set(notAtStart), end: notAtEnd === undefined ? usual.end : new Set(notAtEnd) };
}

const { CM, ZWJ, GL, WJ, SP, ZW, BK, CR, LF, NL, H2, H3, JL, JV, JT } = LINE_CLASS;
// Next to these it is not a matter of such rules. Hangul has none, but ends a line at spaces only.
const APART: ReadonlySet<number> = new Set([CM, ZWJ, GL, WJ, SP, ZW, BK, CR, LF, NL, H2, H3, JL, JV, JT]);
const TAB = 9, OBJECT = 0xfffc;

// Corrects the breaks beside the letters of East Asia, which Unicode's rules have found for text in no language.
export function keepRules(text: string, breaks: Uint8Array, own: LineBreakRules, classOf: (code: number, index: number) => number, languageAt: (index: number) => string | undefined): void {
  const known = new Map<string | undefined, Rules>();
  const rulesAt = (index: number): Rules => {
    const language = languageAt(index);
    let found = known.get(language);
    if (!found) known.set(language, (found = rulesFor(language ?? '', own)));
    return found;
  };
  for (let i = 1; i < text.length; i++) {
    const before = text.charCodeAt(i - 1), after = text.codePointAt(i)!;
    if (breaks[i] === MUST_BREAK || (after >= 0xdc00 && after < 0xe000) || before === TAB || after === TAB || before === OBJECT || after === OBJECT) continue;
    const isPair = before >= 0xdc00 && before < 0xe000, first = isPair ? text.codePointAt(i - 2)! : before;
    if (!(isWide(first) || isWide(after)) || APART.has(classOf(first, isPair ? i - 2 : i - 1)) || APART.has(classOf(after, i))) continue;
    breaks[i] = rulesAt(i).start.has(text[i]!) || rulesAt(i - 1).end.has(text[i - 1]!) ? 0 : MAY_BREAK;
  }
}
