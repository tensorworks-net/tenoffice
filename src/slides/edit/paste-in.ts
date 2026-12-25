// Pasting what comes from other programs: plain text, HTML and pictures, onto a slide as shapes or into a text there.
import { Draft, insert, picture, addMedia, sizeOf, textBox, type DrawingSelection, type NewDrawing } from '../../core/drawing/edit/index.ts';
import type { TableFrame } from '../../core/drawing/model.ts';
import { DEFAULT_TABLE_STYLE } from '../../core/drawing/paint/table-styles.ts';
import type { Media } from '../../core/document/document.ts';
import type { Edit, Path } from '../../core/document/op.ts';
import { insertFragment, rangeOf, typeText, type TextEdit, type TextSelection } from '../../core/text/edit/index.ts';
import { sliceText } from '../../core/text/delta.ts';
import type { CharacterProps } from '../../core/text/properties.ts';
import { isParagraph, richText, type Inline, type RichText } from '../../core/text/text.ts';
import type { Presentation } from '../model.ts';
import { sheetAt, TEXT } from './context.ts';
import { insertDrawing, insertPictureOn } from './drawings.ts';
import { named } from './explicit.ts';
import { piecesOfHtml, textOfHtml, type HtmlOptions } from './html-in.ts';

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

// Plain text in a box of its own, about a point or in the middle.
export const pasteText = (document: Presentation, list: Path, text: string, options: { readonly at?: Point } = {}): Edit<DrawingSelection> =>
  insert(document, list, stacked(document, [{ text: richText(text.replace(/\r\n?/g, '\n').replace(/\n+$/, '').replace(/[\x00-\x08\x0c\x0e-\x1f]/g, '')) }], options.at));

type Item = { readonly text: RichText } | { readonly table: TableFrame['table'] } | { readonly media: string; readonly width: number; readonly height: number; readonly description?: string };

// One below the other, together in the middle of the slide or about a point.
function stacked({ width: wide, height: high }: Presentation, items: readonly Item[], at?: Point): NewDrawing[] {
  const room = Math.round(wide * 0.75), sized = items.map((item): NewDrawing => {
    if ('text' in item) {
      const longest = Math.max(...item.text.blocks.map((block) => (isParagraph(block) ? block.content.reduce((sum, { text = ' ', props }) => sum + text.length * (props.size ?? 18) * 0.6, 0) + (block.props.indentStart ?? 0) : 0)));
      const width = Math.max(72, Math.min(room, Math.ceil(longest) + 15));
      return textBox({ x: 0, y: 0, width, height: heightOf(item.text, width) }, item.text);
    }
    if ('table' in item) {
      const total = item.table.columns.reduce((sum, column) => sum + column.width, 0), scale = Math.min(1, (wide * 0.9) / Math.max(1, total));
      const table = { style: DEFAULT_TABLE_STYLE, ...item.table, columns: item.table.columns.map((column) => ({ ...column, width: column.width * scale })) };
      return { type: 'table', name: 'Table', locks: ['group'], frame: { x: 0, y: 0, width: total * scale, height: table.rows.reduce((sum, row) => sum + row.height, 0) }, table };
    }
    const scale = Math.min(1, (wide * 0.9) / item.width, (high * 0.9) / item.height);
    return picture(item.media, { x: 0, y: 0, width: item.width * scale, height: item.height * scale }, item.description ? { description: item.description } : {});
  });
  const width = Math.max(0, ...sized.map(({ frame }) => frame!.width)), height = sized.reduce((sum, { frame }) => sum + frame!.height + GAP, -GAP);
  const x = at ? at[0] - width / 2 : (wide - width) / 2;
  let y = at ? at[1] - height / 2 : Math.max(0, (high - height) / 2);
  return sized.map((drawing): NewDrawing => { const own = { ...drawing, frame: { ...drawing.frame!, x, y } }; y += drawing.frame!.height + GAP; return own; });
}

// HTML as text boxes, tables and pictures. A single table or picture goes into an empty placeholder for such.
export function pasteHtml(document: Presentation, list: Path, source: string | Uint8Array, { at, ...options }: HtmlOptions & { readonly at?: Point } = {}): Edit<DrawingSelection> {
  const pieces = piecesOfHtml(source, options), [first] = pieces, none = { ops: [], selection: { drawings: [] } };
  if (!first) return none;
  if (pieces.length === 1 && 'picture' in first) return insertPictureOn(document, list, first.picture, { ...(at && { at }), ...(first.description && { description: first.description }) });
  const draft = new Draft(document), items = pieces.flatMap((piece): Item[] => {
    if (!('picture' in piece)) return [piece];
    const { width = 0, height = 0 } = sizeOf(piece.picture) ?? { width: piece.width ?? 0, height: piece.height ?? 0 }, wide = piece.width ?? (piece.height && height ? (width * piece.height) / height : width), high = piece.height ?? (piece.width && width ? (height * piece.width) / width : height);
    return wide > 0 && high > 0 ? [{ media: addMedia(draft, piece.picture), width: wide, height: high, ...(piece.description && { description: piece.description }) }] : [];
  });
  const drawings = stacked(document, items, at), { ops, selection } = drawings.length === 1 && drawings[0]!.type === 'table' && !at ? insertDrawing(draft.document, list, drawings[0]!) : insert(draft.document, list, drawings);
  draft.add(...ops);
  return { ops: draft.ops, selection };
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

// Text from here or, as HTML or as it is, from elsewhere in place of what is selected.
export function pasteIntoText(document: Presentation, selection: TextSelection, content: { readonly text: string } | { readonly html: string; readonly looks?: boolean } | { readonly fragment: RichText }): TextEdit {
  if ('text' in content) return typeText(document, selection, content.text.replace(/\r\n?/g, '\n'));
  const fragment = 'html' in content ? textOfHtml(content.html, { ...(content.looks && { looks: true }) }) : content.fragment, only = fragment.blocks.length === 1 ? fragment.blocks[0] : undefined;
  if (!fragment.blocks.length) return { ops: [], selection };
  // A single line joins the text, whatever it was at home; but a list item stays one.
  return insertFragment(document, selection, 'html' in content && isParagraph(only) && !only.props.bullet ? { blocks: [{ ...only, open: true }] } : fragment);
}
