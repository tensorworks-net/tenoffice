// The text of shapes. A caret or a selection in it is that of core/text/edit, whose commands work here with `TEXT`: it knows
// what the rows of a shape say about its letters. What whole shapes are told goes into these rows, so that text that is
// written later looks the same.
import type { Path } from '../../core/document/op.ts';
import { Draft } from '../../core/drawing/edit/draft.ts';
import type { TextBody } from '../../core/drawing/model.ts';
import * as common from '../../core/text/edit/index.ts';
import type { TextContext, TextEdit, TextSelection } from '../../core/text/edit/index.ts';
import type { Patch } from '../../core/text/delta.ts';
import type { CharacterProps, ParagraphProps } from '../../core/text/properties.ts';
import { EMPTY_TEXT, isParagraph, isRichText, textLength } from '../../core/text/text.ts';
import { placeOf } from '../formula/parse.ts';
import type { Cell, VisioDocument, VisioField } from '../model.ts';
import { bodyCells, characterCells, characterProps, paragraphCells, paragraphProps, textBody } from '../resolve/text.ts';
import type { SheetView } from '../resolve/sheets.ts';
import { tabsRow } from '../vsdx/text.ts';
import { isLocked, nothing, pickedIn, putCell, viewAt, type Command } from './context.ts';
import { keepsLook, leavesOf } from './look.ts';
import { setByHand } from './redirect.ts';

const viewOf = (drawing: VisioDocument, path: Path): SheetView | undefined => (path.at(-1) === 'text' ? viewAt(drawing, path.slice(0, -1)) : undefined);

export const TEXT: TextContext<VisioDocument> = {
  ranges: (drawing, selection) => [common.rangeOf(drawing, selection)],
  paragraph: (drawing, path, { props }) => { const view = viewOf(drawing, path); return view ? { ...paragraphProps(view, props.style, tabsRow(props)), ...props } : props; },
  character: (drawing, path, _, own) => { const view = viewOf(drawing, path); return view ? { ...characterProps(view, own.style), ...own } : own; },
};

type TextCommand<A extends readonly unknown[]> = (drawing: VisioDocument, selection: TextSelection, ...rest: A) => TextEdit;
export const formattingOf = (drawing: VisioDocument, selection: TextSelection): common.Formatting => common.formattingOf(drawing, selection, TEXT);
export const formatText: TextCommand<[change: Patch<CharacterProps>]> = (drawing, selection, change) => common.formatText(drawing, selection, TEXT, change);
export const toggleText: TextCommand<[what: common.Toggle]> = (drawing, selection, what) => common.toggleText(drawing, selection, TEXT, common.TOGGLES[what]);
export const formatParagraphs: TextCommand<[change: Patch<ParagraphProps>]> = (drawing, selection, change) => common.formatParagraphs(drawing, selection, TEXT, change);

// Puts the caret into a shape. One that shows its master's text gets that as its own, and one without any an empty one.
// Undefined: nobody can write in it.
export function openText(drawing: VisioDocument, path: Path): TextEdit | undefined {
  const view = viewAt(drawing, path), at = [...path, 'text'];
  if (!view?.shape || isLocked(view, 'TextEdit') || view.type === 'guide') return undefined;
  const text = view.text ?? EMPTY_TEXT;
  return { ops: view.shape.text ? [] : [{ path: at, set: text }], selection: common.caret(at, common.paragraphEnd(text, text.blocks.length - 1)) };
}

// ---- whole shapes ----

export interface TextLook { readonly character?: Patch<CharacterProps>; readonly paragraph?: Patch<ParagraphProps>; readonly body?: Pick<TextBody, 'anchor' | 'insetLeft' | 'insetRight' | 'insetTop' | 'insetBottom' | 'direction'> }

// All text of the shapes, with what is in groups, also in shapes that have none yet.
export const setTextLook: Command<[look: TextLook]> = (drawing, selection, { character: wanted, paragraph, body }) => {
  const draft = new Draft(drawing), picked = pickedIn(drawing, selection);
  for (const one of leavesOf(drawing, picked)) {
    const { path, shape, view } = one, { color: _, ...colorless } = wanted ?? {}, character = wanted && keepsLook(one, picked) ? colorless : wanted; // a part that keeps its fill needs its color to be read on it
    if (isLocked(view, 'Format')) continue;
    const put = (section: string, row: string, cells: Readonly<Record<string, Cell>>): void => { for (const [name, cell] of Object.entries(cells)) setByHand(draft, path, view, placeOf(name, section, row), cell); };
    const rows = (section: string): readonly string[] => { const all = view.rows(section); return all.includes('0') ? all : ['0', ...all]; };
    if (character) for (const row of rows('Character')) put('Character', row, characterCells(without(character), characterProps(view, row)));
    if (paragraph) for (const row of rows('Paragraph')) put('Paragraph', row, paragraphCells(without(paragraph)));
    if (body) for (const [name, cell] of Object.entries(bodyCells(body))) setByHand(draft, path, view, name, cell);
    // What some letters say themselves would count above that
    if (!shape.text || !(character || paragraph)) continue;
    const at = [...path, 'text'], range = { path: at, from: 0, to: textLength(shape.text) }, none = (change: object): Record<string, null> => Object.fromEntries(Object.keys(change).map((key) => [key, null]));
    if (character) draft.add(common.formatRanges(draft.document, [range], ({ props }) => pickOf(none(character), props)));
    if (paragraph) draft.add(common.formatParagraphRanges(draft.document, [range], ({ paragraph: { props } }) => pickOf(none(paragraph), props)));
  }
  return { ops: draft.ops, selection };
};
const without = <T extends object>(patch: Patch<T>): Partial<T> => Object.fromEntries(Object.entries(patch).filter(([, value]) => value !== null && value !== undefined)) as Partial<T>;
const pickOf = (nulls: Record<string, null>, props: object): Record<string, null> => Object.fromEntries(Object.entries(nulls).filter(([key]) => Object.hasOwn(props, key)));

// What a shape says about its text as a whole, for the buttons of a toolbar.
export const textLookOf = (view: SheetView): { readonly character: CharacterProps; readonly paragraph: ParagraphProps; readonly body: TextBody } => ({ character: characterProps(view), paragraph: paragraphProps(view), body: textBody(view) });

// ---- fields ----

export const FIELDS = { pageNumber: 'PAGENUMBER()', pages: 'PAGECOUNT()', pageName: 'PAGENAME()', width: 'Width', height: 'Height', title: 'TITLE()', author: 'CREATOR()' } as const;

// A value in the text that is always the present one: of a formula, such as 'Prop.Cost', or one of FIELDS.
export function insertField(drawing: VisioDocument, selection: TextSelection, formula: string, format = 'esc(0)'): TextEdit {
  const { path } = selection.focus, view = viewOf(drawing, path);
  if (!view || !isRichText(view.shape?.text)) return nothing(selection);
  const draft = new Draft(drawing), used = view.shape.text.blocks.flatMap((block) => (isParagraph(block) ? block.content.flatMap(({ embed }) => (embed?.type === 'field' ? [Number((embed as VisioField).field)] : [])) : []));
  const row = String(Math.max(-1, ...view.rows('Field').map(Number), ...used) + 1), at = (cell: string) => placeOf(cell, 'Field', row);
  putCell(draft, path.slice(0, -1), at('Value'), { value: 0, formula });
  for (const [cell, value] of [['Format', format], ['Type', 0], ['UICat', 0], ['UICod', 0], ['UIFmt', 0], ['Calendar', 0]] as const) putCell(draft, path.slice(0, -1), at(cell), { value });
  const field: VisioField = { type: 'field', field: row, text: '' }, { ops, selection: after } = common.insertEmbed(draft.document, selection, field);
  draft.add(ops);
  return { ops: draft.ops, selection: after };
}
