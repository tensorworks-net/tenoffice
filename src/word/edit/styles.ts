// Styles: giving them to text, and making, changing and removing them.
import type { Op } from '../../core/document/op.ts';
import { newId, setProps } from '../../core/document/patch.ts';
import { thereIs } from '../../core/error.ts';
import { entryOf } from '../../core/entries.ts';
import type { Patch } from '../../core/text/delta.ts';
import {
  difference, formatParagraphRanges, formatRanges, isCaret, paragraphsIn, piecesIn, plainCharacter, plainParagraph, removeAll, selectWord, textOf, textsIn,
  type TextEdit, type TextRange, type TextSelection,
} from '../../core/text/edit/index.ts';
import type { CharacterProps, ParagraphProps } from '../../core/text/properties.ts';
import { embeds, isEmpty, type Paragraph } from '../../core/text/text.ts';
import type { Style, Table, WordDocument } from '../model.ts';
import { rangesOf, selectedCells } from './cells.ts';
import { builtInStyle, defaultStyle } from './context.ts';
import { formattingOf, formatText } from './format.ts';

// ---- giving ----

// Gives the selection a style, by its id in the document or in Word (`BUILT_IN_STYLES`). A style for paragraphs goes to the text alone
// if only a part of a paragraph is selected and there is a character style linked to it.
export function applyStyle(document: WordDocument, selection: TextSelection, wanted: string): TextEdit {
  const { id, ops: made } = entryOf(document.styles, wanted) ? { id: wanted, ops: [] } : builtInStyle(document, wanted);
  const style = thereIs(entryOf(document.styles, id) ?? (made.findLast(({ path }) => path[1] === id) as { set: Style } | undefined)?.set, `style '${wanted}'`);
  const { ops, selection: after } = give(document, selection, id, style);
  return { ops: ops.length || after !== selection ? [...made, ...ops] : [], selection: after };
}

function give(document: WordDocument, selection: TextSelection, id: string, style: Style): TextEdit {
  switch (style.type) {
    case 'character': return giveCharacters(document, selection, style.default ? null : id);
    case 'table': {
      const cells = selectedCells(document, selection);
      return { ops: cells ? setProps<Table['props']>(document, [...cells.path, 'props'], { style: style.default ? null : id }) : [], selection };
    }
    case 'list': {
      const list = style.paragraph?.list;
      return list ? { ops: formatParagraphRanges(document, rangesOf(document, selection), ({ paragraph }) => ({ list: { id: list.id, level: paragraph.props.list?.level ?? 0 } })), selection } : { ops: [], selection };
    }
    case 'paragraph': {
      const linked = style.linked !== undefined && entryOf(document.styles, style.linked)?.type === 'character' ? style.linked : undefined;
      if (linked !== undefined && isPartOfParagraph(document, selection)) return giveCharacters(document, selection, linked);
      return { ops: giveParagraphs(document, rangesOf(document, selection), style.default ? null : id), selection };
    }
  }
}

function isPartOfParagraph(document: WordDocument, selection: TextSelection): boolean {
  const [range, ...more] = rangesOf(document, selection);
  if (!range || more.length || range.from === range.to) return false;
  const [at, ...others] = paragraphsIn(textOf(document, range.path), range.from, range.to);
  return at !== undefined && !others.length && (range.from > at.start || range.to < at.end - (at.paragraph.open ? 0 : 1));
}

// A character style replaces what it is about: other formatting of the text's own goes.
const giveCharacters = (document: WordDocument, selection: TextSelection, style: string | null): TextEdit => {
  if (isCaret(selection)) {
    const word = selectWord(document, selection);
    if (word.anchor.offset >= selection.focus.offset || word.focus.offset <= selection.focus.offset) return formatText(document, selection, { style });
    return { ...giveCharacters(document, word, style), selection };
  }
  return { ops: formatRanges(document, rangesOf(document, selection), ({ props }) => ({ ...plainCharacter(props), style })), selection };
};

// What a paragraph has of its own goes, its place in a list as well. Of its text, only formatting that holds for most of it goes:
// a word in italics stays one.
function giveParagraphs(document: WordDocument, ranges: readonly TextRange[], style: string | null): Op[] {
  const mostly = new Map<Paragraph, ReadonlySet<string>>();
  const mostlyOf = (paragraph: Paragraph): ReadonlySet<string> => {
    if (!mostly.has(paragraph)) mostly.set(paragraph, mostlyThere(paragraph));
    return mostly.get(paragraph)!;
  };
  return [
    ...formatParagraphRanges(document, ranges, ({ paragraph: { props } }) => ({ ...plainParagraph(props, 'frame'), style })),
    ...formatRanges(document, ranges.map((range) => wholeOf(document, range)), ({ props, mark, paragraph }) => (mark ? plainCharacter(props) : pickNulls(props, mostlyOf(paragraph!)))),
  ];
}

// All of the paragraphs that a range has something of.
function wholeOf(document: WordDocument, { path, from, to }: TextRange): TextRange {
  const paragraphs = [...paragraphsIn(textOf(document, path), from, to)];
  return paragraphs.length ? { path, from: paragraphs[0]!.start, to: paragraphs.at(-1)!.end } : { path, from, to };
}

const pickNulls = (props: CharacterProps, keys: ReadonlySet<string>): Patch<CharacterProps> =>
  Object.fromEntries(Object.keys(props).filter((key) => keys.has(key)).map((key) => [key, null])) as Patch<CharacterProps>;

function mostlyThere({ content }: Paragraph): ReadonlySet<string> {
  const lengths = new Map<string, number>();
  let all = 0;
  for (const { text, props } of content) {
    if (text === undefined) continue;
    all += text.length;
    for (const key of Object.keys(plainCharacter(props))) lengths.set(key, (lengths.get(key) ?? 0) + text.length);
  }
  return new Set([...lengths].filter(([, length]) => length * 2 > all).map(([key]) => key));
}

// ---- the styles themselves ----

export type StyleChange = Patch<Omit<Style, 'character' | 'paragraph' | 'type'>> & { readonly character?: Patch<CharacterProps>; readonly paragraph?: Patch<ParagraphProps> };

const idFrom = (document: WordDocument, name: string): string => {
  const id = name.replace(/[^\p{L}\p{N}]/gu, '') || 'Style';
  return Object.hasOwn(document.styles, id) ? newId(id, document.styles) : id;
};

// A new style from what the selection looks like, which then has it: `name` is all that has to be said.
export function createStyle(document: WordDocument, selection: TextSelection, name: string, type: 'paragraph' | 'character' = 'paragraph', more: Partial<Style> = {}): TextEdit {
  const id = idFrom(document, name), own = ownFormatting(document, selection);
  const basedOn = type === 'paragraph' ? own.paragraph.style ?? defaultStyle(document) : own.character.style;
  const style: Style = {
    type, name, custom: true, quick: true, ...(basedOn !== undefined && { basedOn }), ...said({ character: without(own.character, 'style') }),
    ...(type === 'paragraph' && said({ paragraph: without(own.paragraph, 'style') })), ...more,
  };
  const withStyle = { ...document, styles: { ...document.styles, [id]: style } };
  return { ops: [{ path: ['styles', id], set: style }, ...give(withStyle, selection, id, style).ops], selection };
}

const without = <T extends object>(props: T, key: keyof T): T => {
  const { [key]: _, ...rest } = props;
  return rest as T;
};
const said = <T extends object>(props: T): Partial<T> => Object.fromEntries(Object.entries(props).filter(([, value]) => !isEmpty(value as object))) as Partial<T>;

// What the text has of its own, where the selection begins; of the text of a paragraph, only what all of it has.
function ownFormatting(document: WordDocument, selection: TextSelection): { readonly paragraph: ParagraphProps; readonly character: CharacterProps } {
  const [range] = rangesOf(document, selection);
  if (!range) return { paragraph: {}, character: {} };
  const text = textOf(document, range.path), [at] = paragraphsIn(text, range.from, range.to);
  const [from, to] = range.from === range.to ? [at?.start ?? 0, at?.end ?? 0] : [range.from, range.to];
  let shared: Record<string, unknown> | undefined;
  for (const { text: letters, props } of piecesIn(text, from, to)) {
    if (letters === undefined) continue;
    if (!shared) shared = { ...props };
    else for (const key in shared) if (difference(pickOne(shared, key), pickOne(props, key))) delete shared[key];
  }
  const character = drop((shared ?? at?.paragraph.mark ?? {}) as CharacterProps, plainCharacter), paragraph = drop(at?.paragraph.props ?? {}, plainParagraph);
  return { character, paragraph: without(without(paragraph, 'frame'), 'conditional') };
}
const pickOne = (props: object, key: string): Record<string, unknown> => ({ [key]: entryOf(props as Record<string, unknown>, key) });
// What is formatting: the keys that would be taken away to make it plain.
const drop = <P extends object>(props: P, plain: (props: P) => object): P => {
  const keys = plain(props);
  return Object.fromEntries(Object.entries(props).filter(([key]) => Object.hasOwn(keys, key))) as P;
};

// Changes a style. What of its formatting is null goes.
export const modifyStyle = (document: WordDocument, selection: TextSelection, id: string, change: StyleChange): TextEdit => ({ ops: changed(document, id, change), selection });

function changed(document: WordDocument, id: string, { character, paragraph, ...rest }: StyleChange): Op[] {
  thereIs(entryOf(document.styles, id), `style '${id}'`);
  return [
    ...setProps<Style>(document, ['styles', id], rest),
    ...(character ? setProps<CharacterProps>(document, ['styles', id, 'character'], character) : []),
    ...(paragraph ? setProps<ParagraphProps>(document, ['styles', id, 'paragraph'], paragraph) : []),
  ];
}

// Makes a style what the selection looks like, and takes away there what the style now says.
export function updateStyle(document: WordDocument, selection: TextSelection, id: string): TextEdit {
  const { type } = thereIs(entryOf(document.styles, id), `style '${id}'`);
  if (type !== 'paragraph' && type !== 'character') return { ops: [], selection };
  const own = ownFormatting(document, selection);
  const ops = changed(document, id, { character: without(own.character, 'style'), ...(type === 'paragraph' && { paragraph: without(own.paragraph, 'style') }) });
  if (!ops.length) return { ops, selection };
  const ranges = rangesOf(document, selection).map((range) => (range.from === range.to ? wholeOf(document, range) : range));
  const taken = removeAll(own.character, ['style']);
  return {
    ops: [
      ...ops,
      ...(type === 'paragraph' ? formatParagraphRanges(document, ranges, () => removeAll(own.paragraph, ['style'])) : []),
      ...(isEmpty(taken) ? [] : formatRanges(document, ranges, () => taken)),
    ],
    selection,
  };
}

// Removes a style. What has it gets the one it is based on, and so do the styles based on it. The default one stays.
export function removeStyle(document: WordDocument, selection: TextSelection, id: string): TextEdit {
  const style = thereIs(entryOf(document.styles, id), `style '${id}'`);
  if (style.default) return { ops: [], selection };
  const parent = style.basedOn !== undefined && entryOf(document.styles, style.basedOn) ? style.basedOn : null, isDefault = parent !== null && entryOf(document.styles, parent)!.default;
  const instead = isDefault ? null : parent;
  const ops: Op[] = [];
  for (const { path, text } of textsIn({ ...document, styles: {} })) {
    const whole: TextRange = { path, from: 0, to: Infinity };
    if (style.type === 'paragraph') ops.push(...formatParagraphRanges(document, [whole], ({ paragraph }) => (paragraph.props.style === id ? { style: instead } : {})));
    if (style.type === 'character') ops.push(...formatRanges(document, [whole], ({ props }) => (props.style === id ? { style: instead } : {})));
    if (style.type === 'table') {
      for (const { offset, embed } of embeds(text)) if ((embed as Table).props?.style === id) ops.push(...setProps(document, [...path, offset, 'props'], { style: instead }));
    }
  }
  for (const [key, other] of Object.entries(document.styles)) {
    if (key === id) continue;
    ops.push(...setProps<Style>(document, ['styles', key], {
      ...(other.basedOn === id && { basedOn: parent }), ...(other.next === id && { next: null }), ...(other.linked === id && { linked: null }),
    }));
  }
  return { ops: [...ops, { path: ['styles', id], set: undefined }], selection };
}

// ---- which there are ----

// The styles of the selection: of its paragraphs and of its text, undefined where there are several.
export function stylesOf(document: WordDocument, selection: TextSelection): { readonly paragraph?: string; readonly character?: string } {
  const { character, paragraph } = formattingOf(document, selection), normal = defaultStyle(document);
  const own = paragraph.props.style ?? normal;
  return {
    ...(!paragraph.mixed.includes('style') && own !== undefined && { paragraph: own }),
    ...(!character.mixed.includes('style') && character.props.style !== undefined && { character: character.props.style }),
  };
}
