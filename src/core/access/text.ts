// The text of a paragraph that has been laid out, or of some of its lines: pieces of one look each, in the order they are read,
// which is not always that from left to right. Links, comments and tracked changes go around the pieces they are about.
import type { Rect } from '../paint/scene.ts';
import type { Fragment, Line, TextStyle } from '../text/layout.ts';
import { equal } from '../equal.ts';
import type { AccessLook, AccessNode } from './tree.ts';

// Something that goes around a stretch of the text.
export interface TextMark {
  readonly from: number;                   // offsets in the paragraph
  readonly to: number;
  readonly node: AccessNode;               // without children, which it gets here
}

export interface TextOptions {
  readonly marks?: readonly TextMark[];    // from the outermost to the innermost
  // An object in the line, where it is, and the text that is shown for it, if there is any, as it would come in without this:
  // undefined leaves it so. Null: it says nothing.
  readonly object?: (fragment: Fragment, box: Rect, shown: AccessNode | undefined) => AccessNode | null | undefined;
  readonly language?: string;              // of the paragraph: pieces only say theirs if it is another
}

interface Piece {
  readonly from: number;
  readonly to: number;
  readonly node: AccessNode;
  readonly link?: TextStyle['link'];
}

// Boxes and offsets count from where the first of these lines begins, x being that of the text area.
export function textNodes(lines: readonly Line[], options: TextOptions = {}): readonly AccessNode[] {
  const { marks = [] } = options, start = lines[0]?.start ?? 0, pieces: Piece[] = [];
  const top = lines.length ? Math.min(lines[0]!.top, lines.at(-1)!.top) : 0;
  for (const line of lines) for (const piece of piecesOf(line, line.top - top, options)) pieces.push(...cutAt(piece, marks));
  if (start) for (const [i, piece] of pieces.entries()) if (piece.node.start !== undefined) pieces[i] = { ...piece, node: { ...piece.node, start: piece.node.start - start } };
  return nested(pieces.length && !marks.length && pieces.every(({ link }) => !link) ? pieces : pieces.map((piece) => ({ ...piece, around: around(piece, marks) })));
}

// ---- pieces ----

function piecesOf(line: Line, y: number, { object, language }: TextOptions): Piece[] {
  const pieces: Piece[] = [], ordered = line.fragments.some(({ rtl }) => rtl) ? line.fragments.toSorted((a, b) => rank(a) - rank(b) || a.start - b.start) : line.fragments;
  for (const [i, fragment] of ordered.entries()) {
    const { kind, start, end, x, width, style, embed } = fragment, box: Rect = { x, y, width, height: line.height };
    const text = textOf(fragment), other = style.language && style.language !== language ? style.language : undefined, link = style.link && { link: style.link };
    const look = kind === 'tab' || text === '\n' || !fragment.text ? undefined : lookOf(fragment);
    const node: AccessNode | undefined = text ? { role: 'text', text, start, box, ...(look && { look, baseline: fragment.baseline }), ...(other && { language: other }), ...(fragment.rtl && { rtl: true }) } : undefined;
    const thing = embed && object?.(fragment, { x, y: y + fragment.y, width, height: fragment.height }, node);
    if (thing) pieces.push({ from: start, to: end, node: thing, ...link });
    if (!node || thing !== undefined) continue;
    const before = pieces.at(-1), last = before?.node;
    // A label, or a number that stands for one object, stays by itself, so that letters can be counted in all others.
    if (last?.text !== undefined && last.look && look && before!.to === start && isLiteral(before!) && text.length === end - start && last.language === other && last.baseline === fragment.baseline
      && !fragment.rtl && !last.rtl && sameLook(last.look, look) && equal(before!.link, style.link)) {
      const { x: left } = last.box!;
      pieces[pieces.length - 1] = { ...before!, to: end, node: { ...last, text: last.text + text, box: { ...box, x: left, width: x + width - left } } };
      continue;
    }
    pieces.push({ from: start, to: end, node, ...link });
    // Between a label and the text is a room, or nothing that says so.
    if (kind === 'label' && fragment.text && ordered[i + 1]?.kind !== 'label') pieces.push({ from: start, to: end, node: { role: 'text', text: ' ', start, box: { ...box, x: x + width, width: 0 } } });
  }
  return pieces;
}

const isLiteral = ({ from, to, node }: Piece): boolean => node.text?.length === to - from;
const rank = ({ kind }: Fragment): number => (kind === 'label' ? 0 : 1); // a label begins where the text does

function textOf({ kind, text = '', start, end, embed }: Fragment): string {
  switch (kind) {
    case 'tab': return '\t';
    case 'break': return '\n';
    case 'label': return text.replace(/[\ue000-\uf8ff]/g, '•') || ' '; // the room after it is one too
    // A hyphen that is not in the document would break the word for whoever searches or listens.
    case 'text': return start === end && !embed ? '' : text.replace(/[\u00ad\ue000-\uf8ff]/g, '');
    default: return '';
  }
}

const sameLook = (a: AccessLook, b: AccessLook): boolean => a === b || equal(a, b);

const looks = new WeakMap<TextStyle, Map<string, AccessLook>>();

function lookOf({ style, font, wordSpacing, spacing, features }: Fragment): AccessLook {
  const key = `${font?.family}|${font?.size}|${font?.bold}|${font?.italic}|${wordSpacing}|${spacing}|${features?.join()}`;
  let known = looks.get(style);
  if (!known) looks.set(style, (known = new Map()));
  let look = known.get(key);
  if (!look) {
    known.set(key, (look = {
      family: font?.family ?? style.font.latin, size: font?.size ?? style.size, ...(font?.bold && { bold: true }), ...(font?.italic && { italic: true }),
      ...(style.underline && { underline: true }), ...(style.strike && { strike: true }), ...(style.shift?.raise && style.shift.scale < 1 && { raised: style.shift.raise > 0 ? 1 as const : -1 as const }),
      ...(features?.length && { features }), ...(spacing && { letterSpacing: spacing }), ...(wordSpacing && { wordSpacing }),
    }));
  }
  return look;
}

// ---- what goes around them ----

// A piece is cut where a mark begins or ends in it. Mostly none does, for what is marked also looks different.
function cutAt(piece: Piece, marks: readonly TextMark[]): Piece[] {
  const { from, to, node } = piece, { text = '', box } = node;
  if (!isLiteral(piece)) return [piece];
  const cuts = [...new Set(marks.flatMap((mark) => [mark.from, mark.to]).filter((at) => at > from && at < to))].sort((a, b) => a - b);
  if (!cuts.length) return [piece];
  return [from, ...cuts].map((start, i): Piece => {
    const end = cuts[i] ?? to, part = box!.width / (to - from); // about where it is: letters differ
    return { ...piece, from: start, to: end, node: { ...node, start, text: text.slice(start - from, end - from), box: { ...box!, x: box!.x + part * (start - from), width: part * (end - start) } } };
  });
}

interface Wrapped extends Piece { readonly around?: readonly TextMark[] }

function around({ from, to, link }: Piece, marks: readonly TextMark[]): readonly TextMark[] {
  const own = marks.filter((mark) => mark.from <= from && mark.to >= to && to > from); // a label is before all of the text
  return link ? [...own, linkMark(link)] : own;
}

const links = new WeakMap<object, TextMark>();
function linkMark(link: NonNullable<TextStyle['link']>): TextMark {
  let mark = links.get(link);
  if (!mark) links.set(link, (mark = { from: 0, to: Infinity, node: { role: 'link', ...(link.url && { url: link.url }), ...(link.anchor && { anchor: link.anchor }) } }));
  return mark;
}
const sameMark = (a: TextMark | undefined, b: TextMark | undefined): boolean => a === b || (a !== undefined && b !== undefined && a.from === b.from && a.to === b.to && equal(a.node, b.node));

// Neighbors that are in the same mark share one.
function nested(pieces: readonly Wrapped[], depth = 0): readonly AccessNode[] {
  const nodes: AccessNode[] = [];
  for (let i = 0; i < pieces.length;) {
    const mark = pieces[i]!.around?.[depth];
    if (!mark) {
      nodes.push(pieces[i++]!.node);
      continue;
    }
    const first = i;
    while (i < pieces.length && sameMark(pieces[i]!.around?.[depth], mark)) i++;
    nodes.push({ ...mark.node, children: nested(pieces.slice(first, i), depth + 1) });
  }
  return nodes;
}
