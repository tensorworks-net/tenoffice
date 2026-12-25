// Whether the records say all there is of a shape's text, so that no DrawingML has to: what write-text.ts can put into them
// in the very values that text-style.ts reads.
import type { Color } from '../../core/color.ts';
import type { Drawing, TextField } from '../../core/drawing/model.ts';
import { languageId, languageTag } from '../../core/text/languages.ts';
import type { Bullet, CharacterProps, FontNames, ParagraphProps, Spacing } from '../../core/text/properties.ts';
import { isParagraph, type Embed, type Paragraph } from '../../core/text/text.ts';
import { SCHEME, UNITS } from './names.ts';
import { LEVELS } from './styles.ts';
import { ALIGNMENTS, FONT_ALIGNS, NUMBERINGS, TAB_ALIGNS, TEXT_SHADOW } from './text-style.ts';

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
  font: (font) => passes<FontNames>(font, { latin: isFont, eastAsian: isFont, symbol: isFont }), language: isLanguage, languageEastAsian: isLanguage,
  effects: (effects) => !Object.keys(effects).length || JSON.stringify(effects) === JSON.stringify(TEXT_SHADOW),
};
const BULLET: Checks<Bullet> = {
  type: always, text: (text) => text.length === 1, picture: always, scheme: isOneOf(NUMBERINGS), start: isWhole, font: (font) => font === '' || isFont(font),
  color: (color) => color === 'text' || isColor(color), size: (size) => ('points' in size ? isWhole(size.points) : isShare(size.relative)),
};
const PARAGRAPH: Checks<ParagraphProps> = {
  level: (level) => level < LEVELS, align: isOneOf(ALIGNMENTS), spaceBefore: isSpacing, spaceAfter: isSpacing, indentStart: isLength, indentFirst: isLength, defaultTabSize: isLength,
  lineSpacing: (line) => ('multiple' in line ? isShare(line.multiple) : 'exactly' in line && isLength(line.exactly)), verticalAlign: isOneOf(FONT_ALIGNS), rtl: always,
  tabs: (tabs) => tabs.every(({ at, align = 'start', ...rest }) => isLength(at) && isOneOf(TAB_ALIGNS)(align) && !Object.values(rest).some(Boolean)),
  eastAsianLineBreak: always, wordWrap: always, hangingPunctuation: always, bullet: (bullet) => passes(bullet, BULLET),
};

// Fields without a text of their own come back as they were.
const isMark = (embed: Embed): boolean => embed.type === 'field' && /^(slidenum|datetime([1-9]|1[0-3]))$/.test((embed as TextField).field) && Object.keys(embed).length === 2;

// Indents and tabs are said once for all paragraphs of a level.
const rulerOf = ({ props: { indentStart, indentFirst, defaultTabSize, tabs } }: Paragraph): string => JSON.stringify([indentStart, indentFirst, defaultTabSize, tabs]);

// Children of groups have an anchor that is exact.
export function isTextEnough(drawing: Drawing, child: boolean): boolean {
  const { frame } = drawing;
  if (!frame || (!child && [frame.x, frame.y, frame.width, frame.height].some((side) => !isLength(side)))) return false;
  if (drawing.type !== 'shape' || !drawing.text) return true;
  const rulers = new Map<number, string>();
  return drawing.text.blocks.every((block) => {
    if (!isParagraph(block)) return false;
    const { props, content, mark = {}, ...rest } = block, { level = 0 } = props, ruler = rulerOf(block);
    if ((rulers.get(level) ?? ruler) !== ruler) return false;
    rulers.set(level, ruler);
    return Object.keys(rest).length === 1 && passes(props, PARAGRAPH) && passes(mark, CHARACTER)
      && content.every((inline) => (inline.embed ? isMark(inline.embed) : !/[\r\n\f\x0e]/.test(inline.text ?? '')) && passes(inline.props, CHARACTER));
  });
}
