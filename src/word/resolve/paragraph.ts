// What a paragraph finally looks like. From the bottom up (§17.7.2): the document's defaults, the table style with its
// conditions, the paragraph style with all it is based on, and the paragraph itself. The indents and tabs of a list's level
// go in right below whatever names the list: above the paragraph's style if the paragraph does, but below what the style says
// itself if the list comes from the style.
import { luminance, type Color, type Rgba } from '../../core/color.ts';
import { entryOf } from '../../core/entries.ts';
import { NO_LIST, type CharacterProps, type ParagraphProps } from '../../core/text/properties.ts';
import type { ListLevel, WordDocument } from '../model.ts';
import { mergeCharacter, mergeParagraph, NONE, toggleCharacter } from './merge.ts';
import { shadingColor } from './color.ts';
import { STRICT } from './strict.ts';
import { isOlder, isOn, styleSheet, type StyleSheet } from './styles.ts';

// Where a text stands, as far as that changes its looks: in a cell, or on something dark. `resolveTable` gives those of its
// cells, `placeWith` that of a shape. The same place has to be the same object, for what is resolved is remembered by it.
export interface Place {
  readonly paragraph?: ParagraphProps;     // from the style of the table or shape
  readonly character?: CharacterProps;
  readonly background?: Rgba;
  readonly table?: boolean;
}

export interface ResolvedParagraph {
  readonly props: ParagraphProps;          // complete. Indents are in points, those in characters have been converted
  readonly style?: string;                 // its style's id, the default one if it names none
  readonly firstChars?: number;            // how many characters its first line is indented by, which are those of its first text
  readonly level?: ListLevel;              // of `props.list`
  readonly text: TextBase;
}

// What the text of a paragraph starts from, before formatting of its own. `resolveRun` remembers by it.
export interface TextBase {
  readonly props: CharacterProps;
  readonly background?: Rgba;
}

interface Styled {
  readonly paragraph: ParagraphProps;
  readonly character: CharacterProps;
  readonly bases: Map<string, TextBase>;   // by background
  readonly known: WeakMap<ParagraphProps, ResolvedParagraph>;
}
const NOWHERE: Place = Object.freeze({});

// Of a shape whose style has a color for text (`Shape.style.font`). Word takes it where neither the styles of the text nor the
// text itself have one, so that a new shape has white text on blue (fdo83057.docx).
const colored = new WeakMap<Color, Place>();
export function placeWith(color: Color): Place {
  let place = colored.get(color);
  if (!place) colored.set(color, (place = { character: { color } }));
  return place;
}

const styled = new WeakMap<StyleSheet, WeakMap<Place, Map<string, Styled>>>();

export function resolveParagraph(document: WordDocument, props: ParagraphProps, place: Place = NOWHERE): ResolvedParagraph {
  const sheet = styleSheet(document);
  const style = props.style !== undefined && sheet.chain(props.style).length && entryOf(document.styles, props.style)!.type === 'paragraph' ? props.style : sheet.paragraphStyle;
  const below = styledBy(sheet, place, style, props.list === undefined);
  let result = below.known.get(props);
  if (!result) below.known.set(props, (result = resolve(sheet, place, style, below, props)));
  return result;
}

// The list a paragraph is in, from itself or its style.
export function listOf(document: WordDocument, props: ParagraphProps): ParagraphProps['list'] {
  if (props.list === null || props.list?.id === NO_LIST.id) return null;
  if (props.list?.id) return props.list;
  const sheet = styleSheet(document);
  const style = props.style !== undefined && entryOf(document.styles, props.style)?.type === 'paragraph' ? props.style : sheet.paragraphStyle;
  const inherited = style === undefined ? undefined : styledBy(sheet, NOWHERE, style, true).paragraph.list;
  return props.list && inherited ? { id: inherited.id, level: props.list.level } : inherited;
}

function styledBy(sheet: StyleSheet, place: Place, style: string | undefined, listed: boolean): Styled {
  let places = styled.get(sheet);
  if (!places) styled.set(sheet, (places = new WeakMap()));
  let styles = places.get(place);
  if (!styles) places.set(place, (styles = new Map()));
  const key = `${listed ? '' : '-'}${style ?? ''}`;
  let result = styles.get(key);
  if (!result) styles.set(key, (result = applyStyles(sheet, place, style, listed)));
  return result;
}

// Word 2021: numId zero resets the inherited start and first-line indents, even when the
// parent style has no numbering. End indents and the cancelling level's own indents survive.
function withoutList(sheet: StyleSheet, props: ParagraphProps): ParagraphProps {
  if (sheet.document.settings.textRules === 'writer') return { ...props, list: null };
  const { indentStart, indentFirst, indentStartChars, indentFirstChars, ...rest } = props;
  return { ...rest, list: null };
}

function applyStyles(sheet: StyleSheet, place: Place, style: string | undefined, listed: boolean): Styled {
  const { defaults } = sheet.document;
  const chain = sheet.chain(style);
  let paragraph = mergeParagraph(defaults.paragraph, place.paragraph);
  const from = countsSize(sheet, place) ? place.character : without(place.character!, 'size');
  const inTable = mergeCharacter(defaults.character, from);
  let own: CharacterProps = NONE;
  // The first style from which the list is not replaced again: its indents are counted from the list's.
  const naming = listed ? chain.findLastIndex((one) => one.paragraph?.list !== undefined && one.paragraph.list?.id !== '') : -1;
  for (const [i, one] of chain.entries()) {
    let props = one.paragraph ?? NONE as ParagraphProps, text = one.character ?? NONE as CharacterProps;
    if (one.default && i === 0 && place.table) [props, text] = yieldToTable(sheet, place, props, text);
    const { list } = props;
    if (list === null || list?.id === NO_LIST.id) paragraph = withoutList(sheet, paragraph);
    else if (list) {
      // A level that has this style is the one meant, whatever the style says.
      const id = list.id || paragraph.list?.id || '';
      paragraph = { ...paragraph, list: { id, level: levelOfStyle(sheet, id, sheet.document.styles, one) ?? list.level } };
      if (i >= naming && listed) paragraph = mergeParagraph(paragraph, fromLevel(sheet.level(paragraph.list)));
    }
    const { list: _, ...rest } = props;
    paragraph = mergeParagraph(paragraph, rest);
    own = mergeCharacter(own, text);
  }
  return { paragraph, character: toggleCharacter(inTable, own, defaults.character), bases: new Map(), known: new WeakMap() };
}

function levelOfStyle(sheet: StyleSheet, list: string, styles: WordDocument['styles'], style: WordDocument['styles'][string]): number | undefined {
  for (let level = 0; level < 9; level++) {
    const linked = sheet.level({ id: list, level })?.style;
    if (linked !== undefined && entryOf(styles, linked) === style) return level;
  }
  return undefined;
}

// Unless a document asks to be treated by the book, some of what Normal says does not count against a table style: a size of
// 11 or 12 points, and alignment to the left ([MS-DOCX] 2.3.1).
const isStrict = ({ document }: StyleSheet): boolean => isOn(document.settings.compatibility[STRICT]);
// And a table style's own size of 10 points counts for nothing, as word-table-formats.docx CF4 shows: that is what Word has
// where nobody says a size.
const countsSize = (sheet: StyleSheet, { table, character }: Place): boolean => !table || character?.size !== 10 || isStrict(sheet);

function yieldToTable(sheet: StyleSheet, place: Place, paragraph: ParagraphProps, character: CharacterProps): [ParagraphProps, CharacterProps] {
  if (isStrict(sheet)) return [paragraph, character];
  if (place.character?.size !== undefined && countsSize(sheet, place) && (character.size === 11 || character.size === 12)) character = without(character, 'size');
  if (place.paragraph?.align !== undefined && paragraph.align === 'start') paragraph = without(paragraph, 'align');
  return [paragraph, character];
}

function without<T extends object, K extends keyof T>(object: T, key: K): T {
  const { [key]: _, ...rest } = object;
  return rest as T;
}

// Of a level's paragraph properties Word takes only these ([MS-OI29500] 2.1.289).
const fromLevel = (level: ListLevel | undefined): ParagraphProps => {
  const result: Record<string, unknown> = {};
  for (const key of ['align', 'indentStart', 'indentEnd', 'indentFirst', 'indentStartChars', 'indentEndChars', 'indentFirstChars', 'tabs'] as const) {
    if (level?.paragraph?.[key] !== undefined) result[key] = level.paragraph[key];
  }
  return result;
};

function resolve(sheet: StyleSheet, place: Place, style: string | undefined, below: Styled, props: ParagraphProps): ResolvedParagraph {
  let result = below.paragraph;
  let direct = props;
  if (props.list === null || props.list?.id === NO_LIST.id) {
    result = withoutList(sheet, result);
    direct = { ...props, list: null };
  } else if (props.list) {
    const list = { id: props.list.id || result.list?.id || '', level: props.list.level };
    direct = { ...props, list };
    result = mergeParagraph(result, fromLevel(sheet.level(list)));
  }
  result = mergeParagraph(result, direct);
  const { indentFirstChars: firstChars } = result;
  result = inPoints(result, below.character.size ?? 10);
  // Word has no use for these in a table ([MS-OI29500] 2.1.46, 2.1.49, 2.1.66), except that since Word 2013 rows break
  // only where widow control and lines that are kept together let them (word-rules2.docx Q3a, Q3b).
  if (place.table) result = { ...result, mirrorIndents: false, ...(isOlder(sheet.document.settings) && { widowControl: false, keepLines: false }) };
  const heading = /^heading ([1-9])$/i.exec((style !== undefined && entryOf(sheet.document.styles, style)?.name) || '');
  if (heading) result = { ...result, outlineLevel: Number(heading[1]) - 1 };

  const background = shadingColor(result.shading, sheet.colors) ?? place.background;
  const key = background ? background.join() : '';
  let text = below.bases.get(key);
  if (!text) below.bases.set(key, (text = { props: below.character, ...(background && { background }) }));
  const level = sheet.level(result.list);
  return { props: result, ...(style !== undefined && { style }), ...(firstChars && { firstChars }), ...(level && { level }), text };
}

// Indents in characters win over those in points, unless they are 0 ([MS-OI29500] 2.1.44). A character is as wide as the
// paragraph's font is high. The indent of the lines after a hanging first one counts from that, also if there is only one in
// points: with characters for what hangs and none for the indent, the first line begins at the edge (word-paragraph-formats.docx C9,
// word-stops-text.docx PB5).
function inPoints(props: ParagraphProps, size: number): ParagraphProps {
  if (!props.indentStartChars && !props.indentEndChars && !props.indentFirstChars) return props;
  const { indentStartChars, indentEndChars, indentFirstChars, ...rest } = props;
  const hanging = Math.max(0, -(indentFirstChars ? indentFirstChars * size : props.indentFirst ?? 0)), isFromEdge = indentStartChars === undefined && indentFirstChars !== undefined && indentFirstChars < 0;
  return {
    ...rest,
    ...((indentStartChars || isFromEdge) && { indentStart: (indentStartChars ?? 0) * size + hanging }),
    ...(indentEndChars && { indentEnd: indentEndChars * size }),
    ...(indentFirstChars && { indentFirst: indentFirstChars * size }),
  };
}

export const isDark = (background: Rgba | undefined): boolean => background !== undefined && background[3] > 0.5 && luminance(background) < 0.18;
