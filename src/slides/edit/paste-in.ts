// Pasting what comes from other programs: plain text and pictures, onto a slide as shapes or into a text there. HTML is in
// `clipboard`, with all that it needs.
import { Draft, insert, picture, textBox, type DrawingSelection, type NewDrawing } from '../../core/drawing/edit/index.ts';
import type { TableFrame } from '../../core/drawing/model.ts';
import { DEFAULT_TABLE_STYLE } from '../../core/drawing/paint/table-styles.ts';
import type { Media } from '../../core/document/document.ts';
import { chain, mapPosition, samePath, type Edit, type Path, type TextPosition } from '../../core/document/op.ts';
import {
  caret, deleteSelection, insertFragment, isWords, lettersOf, mapSelection, putWords, rangeOf, selectGap, textOf, typeText, type TextEdit, type TextSelection,
} from '../../core/text/edit/index.ts';
import { sliceText } from '../../core/text/delta.ts';
import type { CharacterProps } from '../../core/text/properties.ts';
import { isParagraph, richText, type Inline, type RichText } from '../../core/text/text.ts';
import type { Presentation } from '../model.ts';
import { sheetAt, TEXT } from './context.ts';
import { insertPictureOn } from './drawings.ts';
import { named } from './explicit.ts';

type Point = readonly [x: number, y: number];
const GAP = 12;

// How high a text of this size will be, more or less: what is pasted under it must not cover it. `settled` fits the box.
function heightOf({ blocks }: RichText, width: number): number {
  let height = 7.2;
  for (const block of blocks) {
    if (!isParagraph(block)) continue;
    const size = Math.max(...block.content.map(({ props }) => props.size ?? 18), block.content.length ? 0 : 18), letters = block.content.reduce((sum, { text = ' ' }) => sum + text.length, 0), breaks = block.content.reduce((sum, { text = '' }) => sum + text.split('\v').length - 1, 0);
    height += (Math.max(1, Math.ceil((letters * size * 0.5) / Math.max(1, width - 14.4))) + breaks) * size * 1.2;
  }
  return height;
}

// Rows are as high as what is in them needs.
const heightOfTable = ({ columns, rows }: TableFrame['table']): number => rows.reduce((sum, { height, cells }) => sum + Math.max(height, ...cells.map(({ text, merged, rowSpan = 1, columnSpan = 1 }, i) =>
  (merged || rowSpan > 1 ? 0 : heightOf(text, columns.slice(i, i + columnSpan).reduce((wide, { width }) => wide + width, 0))))), 0);

// Plain text in a box of its own, about a point or in the middle.
export const pasteText = (document: Presentation, list: Path, text: string, options: { readonly at?: Point } = {}): Edit<DrawingSelection> =>
  insert(document, list, stacked(document, [{ text: richText(text.replace(/\r\n?/g, '\n').replace(/(?<!\n)\n+$/, '').replace(/[\x00-\x08\x0c\x0e-\x1f]/g, '')) }], options.at));

export type Item = { readonly text: RichText } | { readonly table: TableFrame['table'] } | { readonly media: string | undefined; readonly linked?: string; readonly width: number; readonly height: number; readonly description?: string };

// One below the other, together in the middle of the slide or about a point.
export function stacked({ width: wide, height: high }: Presentation, items: readonly Item[], at?: Point): NewDrawing[] {
  const room = Math.round(wide * 0.75), sized = items.map((item): NewDrawing => {
    if ('text' in item) {
      const longest = Math.max(...item.text.blocks.map((block) => (isParagraph(block) ? block.content.reduce((sum, { text = ' ', props }) => sum + text.length * (props.size ?? 18) * 0.6, 0) + (block.props.indentStart ?? 0) : 0)));
      const width = Math.max(72, Math.min(room, Math.ceil(longest) + 15));
      return textBox({ x: 0, y: 0, width, height: heightOf(item.text, width) }, item.text);
    }
    if ('table' in item) {
      const total = item.table.columns.reduce((sum, column) => sum + column.width, 0), scale = Math.min(1, (wide * 0.9) / Math.max(1, total));
      const table = { style: DEFAULT_TABLE_STYLE, ...item.table, columns: item.table.columns.map((column) => ({ ...column, width: column.width * scale })) };
      return { type: 'table', name: 'Table', locks: ['group'], frame: { x: 0, y: 0, width: total * scale, height: heightOfTable(table) }, table };
    }
    const scale = Math.min(1, (wide * 0.9) / item.width, (high * 0.9) / item.height);
    return picture(item.media ?? '', { x: 0, y: 0, width: item.width * scale, height: item.height * scale }, { ...(item.description && { description: item.description }), ...(item.media === undefined && { image: { type: 'image', url: item.linked! } }) });
  });
  const width = Math.max(0, ...sized.map(({ frame }) => frame!.width)), height = sized.reduce((sum, { frame }) => sum + frame!.height + GAP, -GAP);
  const x = at ? at[0] - width / 2 : (wide - width) / 2;
  let y = at ? at[1] - height / 2 : Math.max(0, (high - height) / 2);
  return sized.map((drawing): NewDrawing => { const own = { ...drawing, frame: { ...drawing.frame!, x, y } }; y += drawing.frame!.height + GAP; return own; });
}

export const pastePicture = (document: Presentation, list: Path, media: Media, options: { readonly at?: Point; readonly selection?: DrawingSelection } = {}): Edit<DrawingSelection> => insertPictureOn(document, list, media, options);

// ---- into a text ----

// The selected text to paste elsewhere. With its looks it says all that it takes from around it.
export function copyText(document: Presentation, selection: TextSelection, looks = false): RichText {
  const { path, from, to } = rangeOf(document, selection), text = new Draft(document).get<RichText>(path), sheet = sheetAt(document, path);
  if (!text || from === to) return { blocks: [] };
  const slice = sliceText(text, from, to);
  if (!looks || !sheet) return slice;
  return { blocks: slice.blocks.map((block) => {
    if (!isParagraph(block)) return block;
    const own = (props: CharacterProps): CharacterProps => named(TEXT.character(document, path, block, props), sheet);
    const { level, ...rest } = named(TEXT.paragraph(document, path, block), sheet);
    return { ...block, props: { ...rest, ...(level && { level }) }, content: block.content.map((inline): Inline => ({ ...inline, props: own(inline.props) })) };
  }) };
}

// Whether what is selected is whole words. Those get the spaces that they need where they go.
export function areWords(document: Presentation, selection: TextSelection): boolean {
  const { path, from, to } = rangeOf(document, selection);
  return from !== to && isWords(textOf(document, path), from, to);
}

// In place of what is selected, and selected there.
function put(document: Presentation, selection: TextSelection, fragment: RichText, words: boolean): TextEdit {
  const [only] = fragment.blocks;
  if (words && isParagraph(only)) return putWords(document, selection, lettersOf(only), (document, selection, skip, keep) => insertFragment(document, selection, sliceText(fragment, skip, skip + keep)));
  const { ops, selection: after } = insertFragment(document, selection, fragment), start = ops.reduce<TextPosition | undefined>((at, op) => at && mapPosition(at, op, -1), selection.focus);
  return { ops, selection: start ? { anchor: start, focus: after.focus } : after };
}

// What is selected goes to another place in a text, there or in another shape, or a copy of it does, and is selected there.
export function dropText(document: Presentation, selection: TextSelection, at: TextPosition, copying = false): TextEdit {
  const { path, from, to } = rangeOf(document, selection), text = copyText(document, selection), words = areWords(document, selection);
  if (!text.blocks.length || (samePath(path, at.path) && at.offset >= from && at.offset <= to)) return { ops: [], selection };
  return chain<Presentation, TextSelection>(document, { anchor: at, focus: at },
    (document, place) => {
      const { ops } = copying ? { ops: [] } : deleteSelection(document, selectGap(document, selection));
      return { ops, selection: mapSelection(place, ops, document) };
    },
    (document, place) => put(document, place, text, words));
}

// Text from here, as `copyText` gave it, or plain from elsewhere, in place of what is selected. `words`: it was whole words (`areWords`).
export function pasteIntoText(document: Presentation, selection: TextSelection, content: { readonly text: string } | { readonly fragment: RichText; readonly words?: boolean }): TextEdit {
  if ('text' in content) return typeText(document, selection, content.text.replace(/\r\n?/g, '\n'));
  if (!content.fragment.blocks.length) return { ops: [], selection };
  const { ops, selection: { focus } } = put(document, selection, content.fragment, content.words === true);
  return { ops, selection: caret(focus.path, focus.offset) };
}
