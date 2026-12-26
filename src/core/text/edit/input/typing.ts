// Keyboards do more than type letters: they compose signs from several, put another word in place of the one before the caret,
// correct what was written a while ago, and take letters away without saying which key did it. What they all need is to see the
// text around the caret. So they get a field with it, in which they may do what they like; what has changed there is what has
// been typed, and is done to the document. No kind of keyboard has to be known by name.
import { chain, type Path } from '../../../document/op.ts';
import { entryOf } from '../../../entries.ts';
import { blockStarts, isParagraph, locate, textLength, type Block, type RichText } from '../../text.ts';
import { BLOCK, lettersOf, MARKER, OBJECT } from '../letters.ts';
import { isMarker } from '../markers.ts';
import { rangeOf, textOf, type TextEdit, type TextSelection } from '../selection.ts';
import { withoutSpace } from '../spacing.ts';
import { typeText } from '../type.ts';

// The text around a selection as somebody sees it who can only see letters: a paragraph ends in \n, objects are \ufffc.
export interface Field {
  readonly text: string;
  readonly from: number;                   // what is selected
  readonly to: number;
  // Where lines end on the page without a sign that says so. Who has the text read aloud line by line hears those of the page then.
  readonly lines?: readonly number[];
  readonly quiet?: true;                   // a shape or a cell is selected, and nothing is written in: the keyboard on the screen stays away
}

const REACH = 500;                         // letters on each side, and as many again to the edge of a paragraph
const MOST = 200;                          // that may be selected to be shown. More is one object

// `linesOf` gives the offsets where lines begin on the page, between two others.
export function fieldOf(document: unknown, selection: TextSelection, reach = REACH, linesOf?: (path: Path, from: number, to: number) => readonly number[]): Field {
  const { path, from, to } = rangeOf(document, withoutSpace(document, selection)), text = textOf(document, path), [first, last] = [edgeAt(text, from, -reach), edgeAt(text, to, reach)];
  const before = seen(text, first, from), isFar = to - from > MOST, selected = isFar ? OBJECT : seen(text, from, to), field = before + selected + seen(text, to, last);
  const lines = linesOf?.(path, first, last).flatMap((offset) => {
    const isBehind = isFar && offset >= to, at = isFar && offset > from && offset < to ? 0 : isBehind ? before.length + 1 + seen(text, to, offset).length : seen(text, first, offset).length;
    return at > 0 && at < field.length && field[at - 1] !== '\n' ? [at] : [];
  });
  return { text: field, from: before.length, to: before.length + selected.length, ...(lines?.length && { lines }) };
}

// So far from an offset, or on from there to the edge of the paragraph if that is no further once more: a keyboard does not mind
// half a paragraph, but who has it read aloud does.
function edgeAt(text: RichText, offset: number, reach: number): number {
  const starts = blockStarts(text), length = textLength(text), at = Math.min(Math.max(offset + reach, 0), length), { index } = locate(text, at);
  const edge = reach < 0 ? starts[index]! : at === starts[index] ? at : Math.min(starts[index + 1] ?? length, length);
  return Math.abs(edge - at) <= Math.abs(reach) ? edge : at;
}

const signsOf = (block: Block): string => (isParagraph(block) ? lettersOf(block) + (block.open ? '' : '\n') : isMarker(block) ? MARKER : BLOCK);
const SHOWN: Readonly<Record<string, string>> = { [MARKER]: '', [BLOCK]: OBJECT, '\v': '\n', '\f': '\n', '\x0e': '\n' };
const seen = (text: RichText, from: number, to: number): string => signs(text, from, to).replace(/[\u2060\ufdd0\v\f\x0e]/g, (sign) => entryOf(SHOWN, sign)!);

function signs(text: RichText, from: number, to: number): string {
  const starts = blockStarts(text);
  let result = '';
  for (let index = locate(text, from).index; index < text.blocks.length && starts[index]! < to; index++) result += signsOf(text.blocks[index]!).slice(Math.max(0, from - starts[index]!), to - starts[index]!);
  return result;
}

// ---- what has been typed ----

export interface Typing {
  readonly from: number;                   // what goes, in letters from where the selection begins: -2 for the two before it
  readonly to: number;                     // and from where it ends
  readonly text: string;                   // what comes in its place
  readonly select: readonly [from: number, to: number]; // what is selected then, in letters from the end of that
}

// From what was in the field and what is there now. Where that could have come about in several ways, it was at the caret.
export function typingOf(before: Field, after: Field): Typing {
  const isCaret = before.from === before.to, [a, b] = [before.text, after.text];
  const behind = isCaret ? b.length - after.to : a.length - before.to, end = same(a, b, behind, true);
  const start = same(a.slice(0, a.length - end), b.slice(0, b.length - end), isCaret ? Infinity : before.from, false);
  let gone = a.slice(start, a.length - end), text = b.slice(start, b.length - end);
  // Something further away from the caret: what is between the two is the same.
  const between = isCaret ? same(gone, text, Infinity, true) : 0;
  [gone, text] = [gone.slice(0, gone.length - between), text.slice(0, text.length - between)];
  const at = start + text.length;
  return { from: start - before.from, to: start + gone.length - before.to, text: text.replaceAll(OBJECT, ''), select: [after.from - at, after.to - at] };
}

// How many letters two texts have in common at their start or end. Never half of a pair of surrogates.
function same(a: string, b: string, most: number, atEnd: boolean): number {
  const limit = Math.min(a.length, b.length, most), of = (text: string, i: number): number => text.charCodeAt(atEnd ? text.length - 1 - i : i);
  let count = 0;
  while (count < limit && of(a, count) === of(b, count)) count++;
  const isHalf = (text: string): boolean => count < text.length && (atEnd ? (of(text, count) & 0xfc00) === 0xd800 : (of(text, count) & 0xfc00) === 0xdc00);
  return count && (isHalf(a) || isHalf(b)) ? count - 1 : count;
}

export const isNothing = ({ from, to, text, select }: Typing): boolean => from === 0 && to === 0 && !text && select[0] === 0 && select[1] === 0;

// Does to the document what has been typed. `type` is what the application types with.
export function typeOver<D>(document: D, selection: TextSelection, { from, to, text, select }: Typing, type: (document: D, selection: TextSelection, text: string) => TextEdit = typeText): TextEdit {
  return chain<D, TextSelection>(document, selection,
    (document, selection) => {
      const range = rangeOf(document, selection), isSame = from === 0 && to === 0, over = text.trim() ? withoutSpace(document, selection) : selection, at = isSame ? over : ends(document, over, from, to);
      return isSame && !text && (range.from === range.to || select[0] !== select[1]) ? { ops: [], selection } : type(document, at, text);
    },
    (document, after) => ({ ops: [], selection: select[0] === 0 && select[1] === 0 ? after : { ...ends(document, after, select[0], select[1]) } }));
}

// A selection whose ends are so many letters further on, or back.
function ends(document: unknown, selection: TextSelection, from: number, to: number): TextSelection {
  const range = rangeOf(document, selection), text = textOf(document, range.path), at = (offset: number) => ({ path: range.path, offset });
  return { ...(selection.pending && { pending: selection.pending }), anchor: at(walk(text, range.from, from)), focus: at(walk(text, range.to, to)) };
}

// The offset so many letters after another one, or before it if there are less than none. Markers are not seen, so they do not count.
export function walk(text: RichText, offset: number, letters: number): number {
  const length = textLength(text), step = letters < 0 ? -1 : 1, starts = blockStarts(text);
  let left = Math.abs(letters), { index } = locate(text, offset), own = text.blocks[index] ? signsOf(text.blocks[index]!) : '';
  while (left > 0) {
    const next = step < 0 ? offset - 1 : offset;
    if (next < 0 || next >= length) break;
    while (next < starts[index]! || next >= starts[index + 1]!) own = signsOf(text.blocks[(index += step)]!);
    if (own[next - starts[index]!] !== MARKER) left--;
    offset += step;
  }
  return offset;
}
