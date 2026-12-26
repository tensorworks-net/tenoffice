// Which signs of East Asia look different where the lines run down the page: some are turned with the line, others stand
// elsewhere in their square. Fonts have shapes of their own for that (the feature 'vert'), but not every one of them, and a
// canvas has no means to ask for them. Turned or moved about, the usual shapes come to the same: in Noto Sans CJK, Noto Serif
// CJK, IPA Mincho and IPA Gothic to within a few hundredths of the size.

export interface Standing {
  readonly turned?: boolean;               // goes with the line, by a quarter clockwise
  readonly right?: number;                 // how far it is moved, in parts of the size
  readonly up?: number;
}

const TURNED: Standing = { turned: true }, COMMA: Standing = { right: 0.62, up: 0.62 }, SMALL: Standing = { right: 0.12, up: 0.12 },
  CHINESE: Standing = { right: 0.47, up: 0.1 }, VOICED: Standing = { right: 0.68, up: -0.67 }, PLAIN: Standing = {};

const groups: readonly (readonly [string, Standing])[] = [
  ['ー—―‐–…‥〜～（）［］｛｝｟｠「」『』【】〔〕〈〉《》〖〗〘〙〚〛〝〞〟＝｜＿￣゠：←→↔“”‘’', TURNED],
  ['、。，．', COMMA],
  ['ぁぃぅぇぉっゃゅょゎゕゖァィゥェォッャュョヮヵヶㇰㇱㇲㇳㇴㇵㇶㇷㇸㇹㇺㇻㇼㇽㇾㇿ', SMALL],
  ['゛゜', VOICED],
];
const signs = new Map(groups.flatMap(([letters, standing]) => [...letters].map((letter) => [letter, standing] as const)));

// In China these stand in a corner of the square as commas do, in Taiwan and Hong Kong all stand in its middle.
const LEFT_IN_CHINA = new Set('：；！？'), IN_TAIWAN = /^zh-(?:tw|hk|mo|hant)/i, IN_CHINA = /^zh(?!-(?:tw|hk|mo|hant))/i;

export function standingOf(letter: string, language = ''): Standing {
  if (LEFT_IN_CHINA.has(letter) && IN_CHINA.test(language)) return CHINESE;
  const standing = signs.get(letter) ?? PLAIN;
  return (standing === COMMA || letter === '：') && IN_TAIWAN.test(language) ? PLAIN : standing;
}

// Katakana and signs of half the width are turned like Latin letters.
export const isHalfWide = (code: number): boolean => code >= 0xff61 && code <= 0xffdc;
