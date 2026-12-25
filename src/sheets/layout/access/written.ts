// The text of a cell where it stands, as pieces for core/access. They are made of what `placeText` lays out for the painter, so
// that both have it at the same place. What the painter shows as ##### or without its line breaks is said as it is.
import { textNodes } from '../../../core/access/text.ts';
import type { AccessLook, AccessNode } from '../../../core/access/tree.ts';
import type { TextBlock } from '../block.ts';
import { lineOf, type LineOptions, type TextLine } from '../line.ts';
import type { Look, Looks } from '../look.ts';
import type { PlacedText } from '../place.ts';
import type { CellView } from '../view.ts';

export function writtenNodes({ value }: CellView, placed: PlacedText, looks: Looks, options: LineOptions): readonly AccessNode[] {
  const { x, y, width, height, transform, content, spread } = placed, { look } = content, whole = transform ? content.width : width;
  if (value === undefined) return [];
  const pieces = 'block' in content ? ofBlock(content.block, spread)
    : content.line.shown.overflow ? [pieceOf(lineOf(value, look, looks, options).shown.text || String(value), 0, whole, look)] : ofLine(content.line, look, whole);
  if (!transform) return pieces.map((piece) => ({ ...piece, box: { ...piece.box!, x: piece.box!.x + x, y: piece.box!.y + y } }));
  const [a, b, c, d, left, top] = transform;
  return [{ role: 'group', box: { x: left, y: top, width: whole, height: content.height || height }, turn: [a, b, c, d], children: pieces }];
}

const letters = new WeakMap<Look, AccessLook>();
function lettersOf(look: Look): AccessLook {
  const { font: { family, size, bold, italic }, text: { underline, strike, shift } } = look;
  let known = letters.get(look);
  if (!known) {
    letters.set(look, (known = {
      family, size, ...(bold && { bold }), ...(italic && { italic }), ...(underline && { underline: true }), ...(strike && { strike: true }),
      ...(shift?.raise && { raised: shift.raise > 0 ? 1 as const : -1 as const }),
    }));
  }
  return known;
}

const pieceOf = (text: string, x: number, width: number, look: Look): AccessNode =>
  ({ role: 'text', text, box: { x, y: 0, width, height: look.line.height }, baseline: look.line.ascent - (look.text.shift?.raise ?? 0), look: lettersOf(look) });

// A line has several pieces where its format leaves a room in it: "$" at one side of the cell and "12.00" at the other.
function ofLine({ shown: { text }, kind, layout, pieces, width, fill }: TextLine, look: Look, whole: number): readonly AccessNode[] {
  if (layout) {
    const down = look.line.ascent - layout.lines[0]!.baseline;
    return textNodes(layout.lines).map((node) => ({ ...node, box: { ...node.box!, y: node.box!.y + down } }));
  }
  if (kind === 'text' && pieces.length === 1) return [pieceOf(text.replace(/[\n\r\t\v]+/g, ' '), pieces[0]!.x, pieces[0]!.width, look)];
  const gap = fill ? Math.max(0, whole - width) : 0;
  return pieces.map((piece, i) => pieceOf(piece.text, piece.x + (fill && i >= fill.after ? gap : 0), piece.width, look));
}

function ofBlock({ lines }: TextBlock, spread: number): readonly AccessNode[] {
  let before: AccessNode | undefined;
  return lines.flatMap(({ line, top }, i) => {
    if (!line) return [];
    const down = top + i * spread, own = textNodes([line]).map((node) => ({ ...node, box: { ...node.box!, y: node.box!.y + down } }));
    // The first line of a paragraph: the one before it has ended with a sign.
    const end: AccessNode[] = before && line.start === 0 ? [{ role: 'text', text: '\n', box: { ...before.box!, x: before.box!.x + before.box!.width, width: 0 } }] : [];
    before = own.at(-1) ?? { role: 'text', text: '', box: { x: line.x, y: down, width: 0, height: line.height } };
    return [...end, ...own];
  });
}
