// Pasting a page, or a piece of one: onto a slide as shapes, or into a text there.
import { addMedia, Draft, insert, sizeOf, type DrawingSelection } from '../../../core/drawing/edit/index.ts';
import type { Edit, Path } from '../../../core/document/op.ts';
import { insertFragment, type TextEdit, type TextSelection } from '../../../core/text/edit/index.ts';
import { isParagraph } from '../../../core/text/text.ts';
import type { Presentation } from '../../model.ts';
import { insertDrawing, insertPictureOn } from '../drawings.ts';
import { stacked, type Item } from '../paste-in.ts';
import { piecesOfHtml, textOfHtml, type HtmlOptions } from './html-in.ts';

// HTML as text boxes, tables and pictures. A single table or picture goes into an empty placeholder for such.
export function pasteHtml(document: Presentation, list: Path, source: string | Uint8Array, { at, ...options }: HtmlOptions & { readonly at?: readonly [x: number, y: number] } = {}): Edit<DrawingSelection> {
  const pieces = piecesOfHtml(source, options), [first] = pieces, none = { ops: [], selection: { drawings: [] } };
  if (!first) return none;
  if (pieces.length === 1 && 'picture' in first) return insertPictureOn(document, list, first.picture, { ...(at && { at }), ...(first.description && { description: first.description }) });
  const draft = new Draft(document), items = pieces.flatMap((piece): Item[] => {
    if ('linked' in piece) return [{ ...piece, media: undefined }];
    if (!('picture' in piece)) return [piece];
    const { width = 0, height = 0 } = sizeOf(piece.picture) ?? { width: piece.width ?? 0, height: piece.height ?? 0 }, wide = piece.width ?? (piece.height && height ? (width * piece.height) / height : width), high = piece.height ?? (piece.width && width ? (height * piece.width) / width : height);
    return wide > 0 && high > 0 ? [{ media: addMedia(draft, piece.picture), width: wide, height: high, ...(piece.description && { description: piece.description }) }] : [];
  });
  const drawings = stacked(document, items, at), { ops, selection } = drawings.length === 1 && drawings[0]!.type === 'table' && !at ? insertDrawing(draft.document, list, drawings[0]!) : insert(draft.document, list, drawings);
  draft.add(ops);
  return { ops: draft.ops, selection };
}

export function pasteHtmlIntoText(document: Presentation, selection: TextSelection, source: string, options: HtmlOptions = {}): TextEdit {
  const { blocks } = textOfHtml(source, options), only = blocks.length === 1 ? blocks[0] : undefined;
  if (!blocks.length) return { ops: [], selection };
  // A single line joins the text, whatever it was at home; but a list item stays one.
  return insertFragment(document, selection, { blocks: isParagraph(only) && !only.props.bullet ? [{ ...only, open: true }] : blocks });
}
