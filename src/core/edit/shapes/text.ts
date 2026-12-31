// What formatted text has to be like: core/text/properties.ts and text.ts.
import type { Color, ColorChange } from '../../color.ts';
import type { Effects, Fill, Line } from '../../drawing/model.ts';
import type {
  BorderLine, BoxShadow, Bullet, CharacterProps, EastAsianLayout, FontLook, FontLooks, FontNames, Hyperlink, LineSpacing, ParagraphProps, Revision, Shading, Spacing, TabStop,
} from '../../text/properties.ts';
import { isParagraph, isRichText, type Embed, type Inline, type RichText } from '../../text/text.ts';
import { between, either, later, listOf, objectOf, oneOf, only, TEXT, tupleOf, whole, WORD, XML, type Shape } from './shape.ts';

export const NUMBER = between(-1e10, 1e10), INTEGER = whole(-1e10, 1e10), COUNT = whole(0, 1e4), LEVEL = whole(0, 100); // lists in lists are written one inside the other

export const COLOR = oneOf<Color>(
  { rgb: TEXT, theme: WORD, system: WORD, preset: WORD, indexed: NUMBER, auto: only(true) },
  { changes: listOf(tupleOf(WORD, NUMBER)) },
);
export const FONT_LOOK = objectOf<FontLook>({ name: TEXT }, { panose: TEXT, pitchFamily: NUMBER, charset: NUMBER });
export const FONT_LOOKS = objectOf<FontLooks>({}, { latin: FONT_LOOK, eastAsian: FONT_LOOK, complex: FONT_LOOK, symbol: FONT_LOOK });
export const FONT = objectOf<FontNames>({}, { latin: TEXT, eastAsian: TEXT, complex: TEXT, symbol: TEXT, other: TEXT, hint: WORD, role: only('major', 'minor'), looks: FONT_LOOKS });
export const BORDER = objectOf<BorderLine>({ style: WORD, width: NUMBER }, { color: COLOR, space: NUMBER });
export const SHADING = objectOf<Shading>({}, { fill: COLOR, pattern: WORD, color: COLOR });
export const LINK = objectOf<Hyperlink>({}, { url: TEXT, anchor: TEXT, tooltip: TEXT, action: TEXT, target: TEXT, color: WORD });

const WHO = { id: TEXT, author: TEXT, date: TEXT, utc: TEXT };
export const REVISION = objectOf<Revision>({}, WHO);
export const changeOf = <T>(of: () => Shape<T>): Shape<Revision & { readonly before: T }> => objectOf<Revision & { readonly before: T }>({ before: later(of) } as never, WHO as never);

// What a drawing's shapes are is in drawing.ts, which needs those of text itself.
export const charactersOf = (fill: Shape<Fill>, line: Shape<Line>, effects: Shape<Effects>): Shape<CharacterProps> => {
  const characters: Shape<CharacterProps> = objectOf<CharacterProps>({}, {
    style: TEXT, font: FONT, size: NUMBER, sizeComplex: NUMBER, underline: WORD, underlineColor: COLOR, underlineLine: line, strike: WORD, color: COLOR, fill, outline: either(line, only(true)), effects,
    highlight: COLOR, shading: SHADING, border: BORDER, caps: WORD, script: WORD, raise: NUMBER, baseline: NUMBER, spacing: NUMBER, scale: NUMBER, kerning: NUMBER, ligatures: WORD, numberForm: WORD,
    numberSpacing: WORD, stylisticSets: listOf(NUMBER), fitText: objectOf<{ width: number; id?: string }>({ width: NUMBER }, { id: TEXT }), eastAsianLayout: objectOf<EastAsianLayout>({}, { id: TEXT, combine: WORD }),
    emphasis: WORD, language: TEXT, languageEastAsian: TEXT, languageComplex: TEXT, link: LINK, hoverLink: LINK, inserted: REVISION, deleted: REVISION, movedFrom: REVISION, movedTo: REVISION,
    formatChange: changeOf(() => characters), extra: XML,
  });
  return characters;
};

const SPACING: Shape<Spacing> = either(NUMBER, objectOf<{ lines: number }>({ lines: NUMBER }, {}), only('auto'));
const BULLET = objectOf<Bullet>({}, {
  type: WORD, text: TEXT, scheme: WORD, start: INTEGER, picture: TEXT, font: TEXT, fontLook: FONT_LOOK, color: either(COLOR, only('text')), size: oneOf<Exclude<Bullet['size'], undefined>>({ relative: NUMBER, points: NUMBER }, {}),
});

// `frame` and `section` are what an application has there.
export const paragraphsOf = (frame: Shape, section: Shape): Shape<ParagraphProps> => {
  const paragraphs: Shape<ParagraphProps> = objectOf<ParagraphProps>({}, {
    style: TEXT, align: WORD, indentStart: NUMBER, indentEnd: NUMBER, indentFirst: NUMBER, indentStartChars: NUMBER, indentEndChars: NUMBER, indentFirstChars: NUMBER, spaceBefore: SPACING, spaceAfter: SPACING,
    lineSpacing: oneOf<LineSpacing>({ multiple: NUMBER, atLeast: NUMBER, exactly: NUMBER }, {}), lineHeight: WORD, tabs: listOf(objectOf<TabStop>({ at: NUMBER }, { align: WORD, leader: WORD })),
    borderTop: BORDER, borderBottom: BORDER, borderStart: BORDER, borderEnd: BORDER, borderBetween: BORDER, borderBar: BORDER, boxShadow: either(objectOf<BoxShadow>({ color: COLOR, x: NUMBER, y: NUMBER }, {}), only('none')), shading: SHADING,
    list: either(objectOf<{ id: string; level: number }>({ id: TEXT, level: LEVEL }, {}), only(null)), bullet: BULLET, level: LEVEL, outlineLevel: LEVEL, verticalAlign: WORD, defaultTabSize: NUMBER,
    widows: COUNT, orphans: COUNT, frame, frameDirection: WORD, section, conditional: TEXT, formatChange: changeOf(() => paragraphs), extra: XML,
  });
  return paragraphs;
};

// The looks of its letters and of its paragraphs are at `props` and `paragraph`, what stands among the letters at '*'. That
// its blocks are what blocks have to be has been seen to: check.ts asks that of everything that comes.
export const textOf = (characters: Shape<CharacterProps>, paragraphs: Shape<ParagraphProps>, embeds: Shape): Shape<RichText> => {
  const isInline = ({ props, embed }: Inline): boolean => characters.is(props) && (!embed || embeds.is(embed));
  return {
    is: (value) => isRichText(value) && value.blocks.every((block) =>
      (isParagraph(block) ? paragraphs.is(block.props) && characters.is(block.mark ?? {}) && block.content.every(isInline) : embeds.is(block satisfies Embed))),
    at: (key) => (key === '*' ? embeds : key === 'props' ? characters : key === 'paragraph' ? paragraphs : undefined),
  };
};
