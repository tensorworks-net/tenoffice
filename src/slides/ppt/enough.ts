// Whether the records say all there is of a shape's text, so that no DrawingML has to: what write-text.ts can put into them
// in the very values that text-style.ts reads.
import type { Color } from '../../core/color.ts';
import type { Drawing, ListStyle, TextField } from '../../core/drawing/model.ts';
import { languageId, languageTag } from '../../core/text/languages.ts';
import type { Bullet, CharacterProps, FontNames, ParagraphProps, Spacing } from '../../core/text/properties.ts';
import { isEmpty, isParagraph, type Embed } from '../../core/text/text.ts';
import { SCHEME, UNITS } from './names.ts';
import { LEVELS } from './styles.ts';
import { isTextShadow } from './text-shadow.ts';
import { ALIGNMENTS, FONT_ALIGNS, NUMBERINGS, TAB_ALIGNS } from './text-style.ts';

type Checks<T> = { readonly [K in keyof T]?: (value: NonNullable<T[K]>) => boolean };

const always = (): boolean => true;
const isWhole = (value: number): boolean => Math.abs(value - Math.round(value)) < 1e-6;
const isLength = (value: number): boolean => isWhole(value * UNITS);
const isShare = (value: number): boolean => isWhole(value * 100);
const isOneOf = (list: readonly unknown[]) => (value: unknown): boolean => list.includes(value);
const passes = <T extends object>(value: T, checks: Checks<T>): boolean =>
  (Object.entries(value) as [keyof T, T[keyof T]][]).every(([name, each]) => each === undefined || (checks[name]?.(each as NonNullable<T[keyof T]>) ?? false));

const isColor = (color: Color): boolean => !color.changes?.length && ('rgb' in color || ('theme' in color && SCHEME.some((name) => name === color.theme)));
const LONGEST_FONT = 31;
const isFont = (name: string): boolean => name.length > 0 && name.length <= LONGEST_FONT && !name.startsWith('+');
const isLanguage = (tag: string): boolean => { const id = languageId(tag); return id !== undefined && languageTag(id) === tag; };
const isSpacing = (value: Spacing): boolean => (typeof value === 'number' ? value >= 0 && isLength(value) : typeof value === 'object' && value.lines > 0 && isShare(value.lines));

const CHARACTER: Checks<CharacterProps> = {
  bold: always, italic: always, emboss: always, link: always, underline: isOneOf(['none', 'single']), size: isWhole, color: isColor, baseline: isShare,
  font: (font) => passes<FontNames>(font, { latin: isFont, eastAsian: isFont, symbol: isFont, looks: always }), language: isLanguage, languageEastAsian: isLanguage,
  effects: (effects) => !Object.keys(effects).length || isTextShadow(effects),
};
const BULLET: Checks<Bullet> = {
  type: always, text: (text) => text.length === 1, picture: always, scheme: isOneOf(NUMBERINGS), start: isWhole, font: (font) => font === '' || isFont(font), fontLook: always,
  color: (color) => color === 'text' || isColor(color), size: (size) => ('points' in size ? isWhole(size.points) : isShare(size.relative)),
};
const PARAGRAPH: Checks<ParagraphProps> = {
  level: (level) => level < LEVELS, align: isOneOf(ALIGNMENTS), spaceBefore: isSpacing, spaceAfter: isSpacing,
  lineSpacing: (line) => ('multiple' in line ? isShare(line.multiple) : 'exactly' in line && isLength(line.exactly)), verticalAlign: isOneOf(FONT_ALIGNS), rtl: always,
  eastAsianLineBreak: always, wordWrap: always, hangingPunctuation: always, bullet: (bullet) => passes(bullet, BULLET),
};

// Indents and tabs are the shape's, for each level: a paragraph has none of its own.
const RULER: Checks<ParagraphProps> = {
  indentStart: isLength, indentFirst: isLength, defaultTabSize: isLength,
  tabs: (tabs) => tabs.every(({ at, align = 'start', ...rest }) => isLength(at) && isOneOf(TAB_ALIGNS)(align) && !Object.values(rest).some(Boolean)),
};
function isRuler({ base, levels, extra }: ListStyle): boolean {
  const tabs = new Set(levels.slice(0, LEVELS).map(({ paragraph }) => JSON.stringify([paragraph?.defaultTabSize, paragraph?.tabs])));
  return !base && !extra && tabs.size < 2 && levels.every(({ paragraph = {}, character = {} }) => isEmpty(character) && passes(paragraph, RULER));
}

// Fields without a text of their own come back as they were.
const isMark = (embed: Embed): boolean => embed.type === 'field' && /^(slidenum|datetime([1-9]|1[0-3]))$/.test((embed as TextField).field) && Object.keys(embed).length === 2;

// Children of groups have an anchor that is exact. Others have it to an eighth of a point, which is not worth a second copy
// of a picture.
export function isTextEnough(drawing: Drawing, child: boolean): boolean {
  const { frame } = drawing;
  if (!frame || (!child && drawing.type !== 'picture' && [frame.x, frame.y, frame.width, frame.height].some((side) => !isLength(side)))) return false;
  if (drawing.type !== 'shape' || !drawing.text) return true;
  return (!drawing.listStyle || isRuler(drawing.listStyle)) && drawing.text.blocks.every((block) => {
    if (!isParagraph(block)) return false;
    const { props, content, mark = {}, ...rest } = block;
    return Object.keys(rest).length === 1 && passes(props, PARAGRAPH) && passes(mark, CHARACTER)
      && content.every((inline) => (inline.embed ? isMark(inline.embed) : !/[\r\n\f\x0e]/.test(inline.text ?? '')) && passes(inline.props, CHARACTER) && !inline.props.link?.color);
  });
}
