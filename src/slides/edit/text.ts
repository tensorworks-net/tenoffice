// The commands on text for slides: those of core/text/edit with what slides know of styles, and a few that only
// slides have. Selections are of text, or from one cell of a table to another.
import { drawingAt, type Place } from '../../core/drawing/edit/index.ts';
import { get, type Edit, type Op, type Path } from '../../core/document/op.ts';
import * as common from '../../core/text/edit/index.ts';
import type { TextContext, TextEdit, TextSelection } from '../../core/text/edit/index.ts';
import type { Drawing } from '../../core/drawing/model.ts';
import type { Patch } from '../../core/text/delta.ts';
import type { Bullet, CharacterProps, Hyperlink, ParagraphProps } from '../../core/text/properties.ts';
import { EMPTY_TEXT, isRichText, textLength } from '../../core/text/text.ts';
import type { Presentation } from '../model.ts';
import { TEXT, textOfAll, textsOf } from './context.ts';

type Command<A extends readonly unknown[] = []> = (document: Presentation, selection: TextSelection, ...rest: [...A, context?: TextContext<Presentation>]) => TextEdit;

export const formattingOf = (document: Presentation, selection: TextSelection, context = TEXT): common.Formatting => common.formattingOf(document, selection, context);
export const formatText: Command<[change: Patch<CharacterProps>]> = (document, selection, change, context = TEXT) => common.formatText(document, selection, context, change);
export const toggleText: Command<[what: common.Toggle]> = (document, selection, what, context = TEXT) => common.toggleText(document, selection, context, common.TOGGLES[what]);
export const isOn = (document: Presentation, selection: TextSelection, what: common.Toggle, context = TEXT): boolean => common.isOn(common.formattingOf(document, selection, context), what);
export const formatParagraphs: Command<[change: Patch<ParagraphProps>]> = (document, selection, change, context = TEXT) => common.formatParagraphs(document, selection, context, change);

// Back to what the placeholder or the presentation says. Levels stay.
export const clearFormatting: Command = (document, selection, context = TEXT) => {
  const ranges = context.ranges(document, selection);
  const ops = common.formatParagraphRanges(document, ranges, ({ paragraph }) => common.plainParagraph(paragraph.props, 'level'));
  return { ops: [...ops, ...common.formatRanges(document, ranges, ({ props }) => common.plainCharacter(props))], selection };
};

// The same command for all of the text of several shapes or cells, as `textsOfDrawings` and `textsOfCells` give them.
export function onTexts(document: Presentation, texts: readonly Path[], command: (selection: TextSelection, context: TextContext<Presentation>) => { readonly ops: readonly Op[] }): readonly Op[] {
  const filled = texts.filter((path) => isRichText(get(document, path))), [first] = filled;
  return first ? command(common.select(first, 0, textLength(common.textOf(document, first))), textOfAll(filled)).ops : [];
}

// Puts the caret into a shape. One that had no text yet can have some then.
export function openText(document: Presentation, { path }: Place): Edit<TextSelection | undefined> {
  const drawing = drawingAt(document, path), at = [...path, 'text'];
  if (drawing?.type !== 'shape' || drawing.connector || drawing.locks?.includes('text')) return { ops: [], selection: undefined };
  return { ops: drawing.text ? [] : [{ path: at, set: EMPTY_TEXT }], selection: common.caret(at, drawing.text ? common.paragraphEnd(drawing.text, drawing.text.blocks.length - 1) : 0) };
}

// Of text; a shape has one with `setProperties` of core/drawing/edit. A caret in a link changes it, elsewhere it gets a new one,
// that says `text` or the address. Null: no link.
export const setLink = (document: Presentation, selection: TextSelection, link: Hyperlink | null, text?: string, context = TEXT): TextEdit => common.setLink(document, selection, context, link, text);
export { linkAt } from '../../core/text/edit/index.ts';

// ---- levels and bullets ----

// Tab and Shift+Tab at the start of a paragraph: deeper or higher in the outline.
export const indentParagraphs: Command<[direction: 1 | -1]> = (document, selection, direction, context = TEXT) => ({
  selection, ops: common.formatParagraphRanges(document, context.ranges(document, selection), ({ paragraph: { props } }) => {
    const level = Math.max(0, Math.min(8, (props.level ?? 0) + direction));
    return { level: level || null };
  }),
});

const DOT: Bullet = { type: 'character', text: '•', font: 'Arial' };
const HANG = 22.5;

// Gives the paragraphs bullets or numbers, or takes them away if all have such already. What they would have without
// saying so is not said.
export const toggleBullets: Command<[bullet?: Bullet]> = (document, selection, bullet = DOT, context = TEXT) => {
  const ranges = context.ranges(document, selection), kind = (props: ParagraphProps): string => `${props.bullet?.type ?? 'none'} ${props.bullet?.type === 'number' ? props.bullet.scheme : props.bullet?.type === 'character' ? props.bullet.text : ''}`;
  let all = true;
  common.formatParagraphRanges(document, ranges, ({ paragraph }, { path }) => { all &&= kind(context.paragraph(document, path, paragraph)) === kind({ bullet }); return {}; });
  const ops = common.formatParagraphRanges(document, ranges, ({ paragraph }, { path }) => {
    const { bullet: _, indentStart: __, indentFirst: ___, ...rest } = paragraph.props, plain = context.paragraph(document, path, { ...paragraph, props: rest });
    if (all) return (plain.bullet?.type ?? 'none') === 'none' ? { bullet: null, indentStart: null, indentFirst: null } : { bullet: { type: 'none' }, indentStart: (plain.indentStart ?? 0) + (plain.indentFirst ?? 0), indentFirst: 0 };
    if (kind(plain) === kind({ bullet })) return { bullet: null, indentStart: null, indentFirst: null };
    return { bullet, ...((plain.indentFirst ?? 0) < 0 ? { indentStart: null, indentFirst: null } : { indentStart: (plain.indentStart ?? 0) + HANG, indentFirst: -HANG }) };
  });
  return { ops, selection };
};

// ---- larger and smaller ----

const SIZES = [8, 9, 10, 10.5, 11, 12, 14, 16, 18, 20, 24, 28, 32, 36, 40, 44, 48, 54, 60, 66, 72, 80, 88, 96];

// Each letter to the next size there is in the menu; beyond its ends by ones and tens.
export const resizeText: Command<[direction: 1 | -1]> = (document, selection, direction, context = TEXT) => ({
  selection, ops: common.formatRanges(document, context.ranges(document, selection), ({ props, paragraph }, { path }) => {
    const size = context.character(document, path, paragraph!, props).size ?? 18;
    const next = direction > 0 ? SIZES.find((step) => step > size + 0.01) ?? size + 10 : SIZES.findLast((step) => step < size - 0.01) ?? size - 1;
    return { size: Math.max(1, Math.min(4000, size > 96 && direction < 0 ? Math.max(96, size - 10) : size < 8 && direction > 0 ? Math.min(8, size + 1) : next)) };
  }),
});

// ---- finding ----

export interface Where {
  readonly notes?: boolean;                // default true: in the notes as well
  readonly layouts?: boolean;              // default false: also in what layouts and masters show
}

// What is found on the slides, one after another, each with its notes. Not in charts.
export function find(document: Presentation, query: common.Query, { notes = true, layouts: standing = false }: Where = {}): common.Match[] {
  const { slides, layouts, masters } = document;
  const places: Path[] = slides.flatMap((slide, i): Path[] => [['slides', i, 'shapes'], ...(notes && slide.notes ? [['slides', i, 'notes', 'shapes']] : [])]);
  if (standing) places.push(...Object.keys(masters).map((id) => ['masters', id, 'shapes']), ...Object.keys(layouts).map((id) => ['layouts', id, 'shapes']));
  const texts = places.flatMap((list) => (get(document, list) as readonly Drawing[]).flatMap((drawing, i) => Array.from(textsOf(drawing, [...list, i]), ({ path }) => path)));
  return texts.flatMap((path) => common.find(document, query, TEXT, path));
}

export { replace } from '../../core/text/edit/index.ts';
export function replaceAll<S>(document: Presentation, selection: S, query: common.Query, replacement: common.Replacement, where: Where = {}): Edit<S> & { readonly count: number } {
  const matches = find(document, query, where);
  return { ...common.replace(document, selection, matches, query, replacement), count: matches.length };
}

// The next match after a place, or before it, going round at the end.
export function findNext(document: Presentation, selection: TextSelection | undefined, query: common.Query, direction: 1 | -1 = 1, where: Where = {}): TextSelection | undefined {
  const matches = find(document, query, where);
  if (!selection || !matches.length) return matches[0] && common.selectOf(matches.at(direction > 0 ? 0 : -1)!);
  const { path } = selection.focus, from = Math.min(selection.anchor.offset, selection.focus.offset), to = Math.max(selection.anchor.offset, selection.focus.offset);
  const compare = (match: common.Match): number => comparePlaces(match.path, path) || (match.from >= to ? 1 : match.to <= from ? -1 : 0);
  const next = direction > 0 ? matches.find((match) => compare(match) > 0) ?? matches[0]! : matches.findLast((match) => compare(match) < 0) ?? matches.at(-1)!;
  return common.selectOf(next);
}

// Slides by their number, and in a slide the shapes before the notes, as `find` goes.
function comparePlaces(a: Path, b: Path): number {
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    const [left, right] = [a[i]!, b[i]!];
    if (left === right) continue;
    if (typeof left === 'number' && typeof right === 'number') return left - right;
    return left === 'notes' ? 1 : right === 'notes' ? -1 : String(left) < String(right) ? -1 : 1;
  }
  return a.length - b.length;
}
