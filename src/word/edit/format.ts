// Formatting text in a Word document: the common commands with Word's styles and cells, and with what Word keeps twice, once
// for Latin and East Asian text and once for scripts such as Arabic.
import type { Edit, Path } from '../../core/document/op.ts';
import type { Patch } from '../../core/text/delta.ts';
import {
  applyLook as giveLook, changeCase as inCase, clearFormatting as clear, copyLook as takeLook, find as findIn, findNext as next, formatParagraphs as onParagraphs, formatText as onText, formattingOf as formatting, replace as replaceIn, select, similarText as similar,
  toggleText as toggle, type Formatting, type LetterCase, type Match, type ParagraphAt, type Query, type Replacement, type TextEdit, type TextLook, type TextRange, type TextSelection,
} from '../../core/text/edit/index.ts';
import type { CharacterProps, ParagraphProps } from '../../core/text/properties.ts';
import type { WordDocument } from '../model.ts';
import { WORD } from './context.ts';
import { controlsAt } from './controls.ts';

export const formattingOf = (document: WordDocument, selection: TextSelection): Formatting => formatting(document, selection, WORD);

const TWINS = { bold: 'boldComplex', italic: 'italicComplex', size: 'sizeComplex' } as const;

export function withTwins(change: Patch<CharacterProps>): Patch<CharacterProps> {
  const result: Record<string, unknown> = { ...change };
  for (const [key, twin] of Object.entries(TWINS)) if (Object.hasOwn(change, key) && !(twin in change)) result[twin] = change[key as keyof typeof TWINS];
  return result as Patch<CharacterProps>;
}

export const formatText = (document: WordDocument, selection: TextSelection, change: Patch<CharacterProps>): TextEdit =>
  alike(document, selection, (selection) => onText(document, selection, WORD, withTwins(change)));

// All that is in a content control for plain text looks the same.
function alike(document: WordDocument, selection: TextSelection, format: (selection: TextSelection) => TextEdit): TextEdit {
  const held = controlsAt(document, selection).at(-1);
  if (held?.control.kind !== 'text' || held.control.placeholder || held.from === held.to) return format(selection);
  return { ops: format(select(held.holder, held.from, held.to)).ops, selection };
}

const TOGGLES = {
  bold: { bold: true, boldComplex: true },
  italic: { italic: true, italicComplex: true },
  underline: { underline: 'single' },
  strike: { strike: 'single' },
  doubleStrike: { strike: 'double' },
  superscript: { script: 'super' },
  subscript: { script: 'sub' },
  smallCaps: { caps: 'small' },
  allCaps: { caps: 'all' },
  hidden: { hidden: true },
  shadow: { shadow: true },
  emboss: { emboss: true },
  engrave: { engrave: true },
} as const satisfies Record<string, CharacterProps>;
export type Toggle = keyof typeof TOGGLES;

export const toggleText = (document: WordDocument, selection: TextSelection, what: Toggle): TextEdit =>
  alike(document, selection, (selection) => toggle(document, selection, WORD, TOGGLES[what]));

export function isOn(document: WordDocument, selection: TextSelection, what: Toggle): boolean {
  const { props, mixed } = formattingOf(document, selection).character, [key, value] = Object.entries(TOGGLES[what])[0] as [keyof CharacterProps, unknown];
  return !mixed.includes(key) && props[key] === value;
}

// The sizes that Word goes through.
const SIZES = [8, 9, 10, 10.5, 11, 12, 14, 16, 18, 20, 22, 24, 26, 28, 36, 48, 72];

export function resizeText(document: WordDocument, selection: TextSelection, direction: -1 | 1): TextEdit {
  const { props } = formattingOf(document, { ...selection, anchor: selection.focus }).character, size = props.size ?? 10;
  const next = direction > 0 ? SIZES.find((one) => one > size) ?? size + 10 : SIZES.findLast((one) => one < size) ?? Math.max(1, size - 1);
  return formatText(document, selection, { size: size > 72 && direction < 0 ? Math.max(72, size - 10) : next });
}

export const formatParagraphs = (document: WordDocument, selection: TextSelection, change: Patch<ParagraphProps> | ((at: ParagraphAt, range: TextRange) => Patch<ParagraphProps>)): TextEdit =>
  onParagraphs(document, selection, WORD, change);

// Moves paragraphs in or out by a step, to the next multiple of it.
export function indentParagraphs(document: WordDocument, selection: TextSelection, direction: -1 | 1, step = 36): TextEdit {
  return formatParagraphs(document, selection, ({ paragraph }, { path }) => {
    const { indentStart = 0 } = WORD.paragraph(document, path, paragraph);
    const to = direction > 0 ? Math.floor(indentStart / step + 1.001) * step : Math.max(0, Math.ceil(indentStart / step - 1.001) * step);
    return to === indentStart ? {} : { indentStart: to, indentStartChars: null };
  });
}

export const clearFormatting = (document: WordDocument, selection: TextSelection, what?: 'character' | 'paragraph' | 'all'): TextEdit => clear(document, selection, WORD, what);

// The format painter: take the look of one place and give it to others.
export const copyLook = (document: WordDocument, selection: TextSelection): TextLook | undefined => takeLook(document, selection, WORD);
export const applyLook = (document: WordDocument, selection: TextSelection, look: TextLook): TextEdit => giveLook(document, selection, WORD, look);
export const similarText = (document: WordDocument, selection: TextSelection): TextRange[] => similar(document, selection, [selection.focus.path[0]!]);

export const changeCase = (document: WordDocument, selection: TextSelection, to: LetterCase): TextEdit => inCase(document, selection, WORD, to);

export const find = (document: WordDocument, query: Query, within?: Path): Match[] => findIn(document, query, WORD, within);
export const findNext = next;
export const replace = (document: WordDocument, selection: TextSelection, matches: readonly Match[], by: Replacement): Edit<TextSelection> => replaceIn(document, selection, matches, by);
