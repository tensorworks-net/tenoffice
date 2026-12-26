// Writing in the equations of a text, for every application: what keys, typing and the pointer come to there. What is selected is then
// the equation as a whole, which a text has as one letter, and `equation` in the selection says where in it. So commands that know
// nothing of this do to the equation what they do to a letter.
//
// Each of these gives undefined for what is not up to it: nobody is in an equation, or the key leads out of it and means there what it
// does with the equation selected.
import { samePath, type Path, type TextPosition } from '../../document/op.ts';
import { invertMatrix, transformPoint } from '../../paint/scene.ts';
import { deleteSelection } from '../../text/edit/delete.ts';
import { equationOf, isCaret as isTextCaret, select, type TextEdit, type TextSelection } from '../../text/edit/selection.ts';
import type { Clipboard, Field, Input, Press, Typing } from '../../text/edit/input/index.ts';
import { nextPlace, selectedRange, type MathSelection } from '../caret.ts';
import { equationMove, equationPlaceAt, type PlacedText } from '../in-text.ts';
import { fromLinear } from '../linear/read.ts';
import { toLinear } from '../linear/write.ts';
import { isStructure, rowAt, rowLength, type Equation, type MathPlace, type Row } from '../model.ts';
import { formatMath, formattingAt } from './format.ts';
import { editEquation, equationAt, settled } from './index.ts';
import { isCaret, rowOf, slice, type MathChange, type MathState } from './rows.ts';
import { breakLine, deleteText, insertRow, typeText } from './typing.ts';

export { tracking } from './tracking.ts';

type Placing = (at: TextPosition) => PlacedText | undefined;
type Recording = (path: Path, change: MathChange) => MathChange; // for changes that are tracked

interface Within {
  readonly path: Path;                     // of the equation
  readonly state: MathState;
}

const OBJECT = '\ufffc';

// Where somebody writes, if that is still there: others may have changed the equation, or taken it away.
export function within(document: unknown, selection: TextSelection): Within | undefined {
  const place = equationOf(selection), { equation } = selection;
  if (!place || !equation) return undefined;
  const path = [...place.path, place.offset], own = equationAt(document, path);
  return own && { path, state: { equation: own, selection: { anchor: settled(own, equation.anchor), focus: settled(own, equation.focus) } } };
}

const whole = (path: Path): TextSelection => select(path.slice(0, -1), path.at(-1) as number, (path.at(-1) as number) + 1);
const at = (path: Path, equation: MathSelection): TextSelection => ({ ...whole(path), equation });
const beside = (path: Path, isAfter: boolean): TextSelection => select(path.slice(0, -1), (path.at(-1) as number) + (isAfter ? 1 : 0));
const lineEnd = ({ lines }: Equation, line: number): MathPlace => ({ row: [line], offset: rowLength(lines[line] ?? []) });
const placed = (path: Path, place: MathPlace, anchor = place): TextEdit => ({ ops: [], selection: at(path, { anchor, focus: place }) });

// To the start of an equation, or to its end.
export function enter(document: unknown, path: Path, atEnd = false): TextSelection | undefined {
  const own = equationAt(document, path), place = own && (atEnd ? lineEnd(own, own.lines.length - 1) : { row: [0], offset: 0 });
  return place && at(path, { anchor: place, focus: place });
}

// Where a key has taken the caret over an equation, it goes into it instead.
export function entered(document: unknown, before: TextSelection, after: TextSelection): TextSelection | undefined {
  const [from, to] = [before.focus, after.focus], by = to.offset - from.offset;
  return Math.abs(by) === 1 && isTextCaret(before) && isTextCaret(after) && samePath(from.path, to.path) ? enter(document, [...from.path, Math.min(from.offset, to.offset)], by < 0) : undefined;
}

// ---- typing ----

const change = (document: unknown, { path, state: { selection } }: Within, changes: readonly MathChange[], recorded: Recording = (_, one) => one): TextEdit => {
  const { ops, selection: { anchor, focus } } = editEquation(document, { path, ...selection }, ...changes.map((one) => recorded(path, one)));
  return { ops, selection: at(path, { anchor, focus }) };
};

// For buttons: `run((document, selection) => inEquation(document, selection, [insertStructure(…)]))`.
export function inEquation(document: unknown, selection: TextSelection, changes: readonly MathChange[], recorded?: Recording): TextEdit | undefined {
  const own = within(document, selection);
  return own && change(document, own, changes, recorded);
}

const lettersOf = (row: Row): string => row.map((node) => (node.type === 'run' ? node.text.replaceAll('\v', '\n') : isStructure(node) ? OBJECT : '')).join('');

// What a keyboard sees: the letters of the part of the equation that the caret is in.
export function field(document: unknown, selection: TextSelection): Field | undefined {
  const own = within(document, selection);
  if (!own) return undefined;
  const range = selectedRange(own.state.selection);
  return { text: lettersOf(rowOf(own.state, range)), from: range.start, to: range.end };
}

export function type(document: unknown, selection: TextSelection, { from, to, text }: Typing, recorded?: Recording): TextEdit | undefined {
  const own = within(document, selection);
  if (!own) return undefined;
  const { row, start, end } = selectedRange(own.state.selection), last = rowLength(rowOf(own.state, { row })), bound = (offset: number): number => Math.min(Math.max(offset, 0), last);
  const wider: MathChange = (state) => ({ ...state, selection: { anchor: { row, offset: bound(start + from) }, focus: { row, offset: bound(end + to) } } });
  return change(document, own, [(state) => {
    const over = from || to ? wider(state) : state;
    return typeText(text)(!isCaret(over.selection) ? deleteText(true)(over) : over);
  }], recorded);
}

export function input(document: unknown, selection: TextSelection, input: Input, recorded?: Recording): TextEdit | undefined {
  const own = within(document, selection);
  if (!own) return undefined;
  const { state } = own, run = (...changes: readonly MathChange[]): TextEdit => change(document, own, changes, recorded);
  switch (input.does) {
    case 'enter': case 'lineBreak': return run(breakLine);
    case 'cut': return run(isCaret(state.selection) ? (same) => same : deleteText(true));
    case 'delete': return input.unit === 'selection' ? run(deleteText(true)) : erase(document, own, input.direction > 0, input.unit === 'letter', recorded);
    case 'toggle': {
      if (input.what !== 'bold' && input.what !== 'italic') return undefined;
      const { style = 'italic' } = formattingAt(state), isBold = style.startsWith('bold'), isItalic = /italic$/i.test(style);
      const [bold, italic] = input.what === 'bold' ? [!isBold, isItalic] : [isBold, !isItalic];
      return run(formatMath({ style: bold ? (italic ? 'boldItalic' : 'bold') : italic ? null : 'plain' })); // letters are italic without saying so
    }
    default: return undefined;
  }
}

// A letter, or all up to the end of the part that the caret is in. At the start of an equation it is selected as a whole, and gone the
// next time; an empty one is gone at once.
function erase(document: unknown, own: Within, forward: boolean, one: boolean, recorded?: Recording): TextEdit {
  const { path, state: { equation, selection } } = own, { row, start } = selectedRange(selection), length = rowLength(rowAt(equation, row) ?? []);
  if (isCaret(selection) && row.length < 3 && (forward ? start === length : !start) && !equation.lines[row[0]! + (forward ? 1 : -1)]) {
    return equation.lines.some((line) => rowLength(line)) ? { ops: [], selection: whole(path) } : deleteSelection(document, whole(path));
  }
  const reach: MathChange = (state) => ({ ...state, selection: { anchor: { row, offset: start }, focus: { row, offset: forward ? length : 0 } } });
  return change(document, own, !one && isCaret(selection) && start !== (forward ? length : 0) ? [(state) => deleteText(forward)(reach(state))] : [deleteText(forward)], recorded);
}

// ---- keys ----

export function press(document: unknown, selection: TextSelection, press: Press, placing: Placing): TextEdit | undefined {
  const own = within(document, selection);
  if (!own) return undefined;
  const { path, state: { equation, selection: now } } = own;
  switch (press.does) {
    case 'move': return move(own, press, placing);
    case 'all': return placed(path, lineEnd(equation, now.focus.row[0]!), { row: [now.focus.row[0]!], offset: 0 });
    case 'escape': return { ops: [], selection: whole(path) };
    case 'delete': return erase(document, own, !press.back, true);
    // To the next part, or out of the equation.
    case 'tab': {
      let place: MathPlace | undefined = now.focus;
      while (place && place.row.join() === now.focus.row.join()) place = nextPlace(equation, place, !press.back);
      return place ? placed(path, place) : { ops: [], selection: beside(path, !press.back) };
    }
    default: return undefined;
  }
}

function move({ path, state: { equation, selection: { anchor, focus } } }: Within, { to, reach, extend }: Extract<Press, { readonly does: 'move' }>, placing: Placing): TextEdit | undefined {
  const go = (place: MathPlace): TextEdit => placed(path, place, extend ? anchor : place), text = placing({ path: path.slice(0, -1), offset: path.at(-1) as number });
  const line = focus.row[0]!, isAtEnd = to === 'end' || to === 'right', edge: MathPlace = isAtEnd ? lineEnd(equation, line) : { row: [line], offset: 0 };
  switch (to) {
    case 'home': case 'end': return reach || (focus.row.length === 1 && focus.offset === edge.offset) ? undefined : go(edge);
    case 'left': case 'right': case 'up': case 'down': {
      if (reach === 'end') return to === 'left' || to === 'right' ? go(edge) : undefined;
      const range = selectedRange({ anchor, focus }), isAcross = to === 'left' || to === 'right';
      if (!extend && isAcross && range.start !== range.end) return go({ row: range.row, offset: isAtEnd ? range.end : range.start });
      const offset = path.at(-1) as number, next = text && equationMove(text.layout, { offset: offset - text.start, place: focus }, to);
      if (next && next.offset === offset - text.start) return go(next.place);
      if (next) return extend ? undefined : placed([...path.slice(0, -1), next.offset + text.start], next.place); // into the one beside it
      if (!isAcross) return undefined;
      // With Shift all of it is selected, and from then on it is one letter of the text.
      const { anchor: first, focus: last } = whole(path);
      return extend ? { ops: [], selection: isAtEnd ? { anchor: first, focus: last } : { anchor: last, focus: first } } : { ops: [], selection: beside(path, isAtEnd) };
    }
    default: return undefined;
  }
}

// ---- the pointer ----

// What a click at a point selects, if that is on an equation: a place in it, with a second click the part that is in, with a third all of
// it. `place`: the nearest in the text; `from`: what was selected where the button was pressed, if it was dragged to here since.
export function point(document: unknown, place: TextPosition, [x, y]: readonly [x: number, y: number], clicks: number, placing: Placing, from?: TextSelection): TextSelection | undefined {
  const text = placing(place), found = text && equationPlaceAt(text.layout, ...transformPoint(invertMatrix(text.matrix), x, y)), begun = from && within(document, from);
  const path = found && [...place.path, found.offset + text.start], isSame = begun && path && samePath(path, begun.path);
  if (begun && !isSame) {
    const { anchor, focus } = whole(begun.path), isBefore = samePath(place.path, anchor.path) && place.offset <= anchor.offset;
    return { anchor: isBefore ? focus : anchor, focus: place };  // out of it: all of it is selected, and more
  }
  const own = found && (begun || !from) ? equationAt(document, path!) : undefined;
  if (!own) return undefined;
  const { row, offset } = settled(own, found!.place), part = clicks === 2 ? row : row.slice(0, 1);
  if (clicks > 1) return at(path!, { anchor: { row: part, offset: 0 }, focus: { row: part, offset: rowLength(rowAt(own, part) ?? []) } });
  return at(path!, { anchor: begun ? begun.state.selection.anchor : { row, offset }, focus: { row, offset } });
}

// ---- the clipboard ----

// The part that is selected, as one would type it.
export function copy(document: unknown, selection: TextSelection): Clipboard | undefined {
  const own = within(document, selection), range = own && selectedRange(own.state.selection);
  return own && range && range.start !== range.end ? { 'text/plain': toLinear(slice(rowOf(own.state, range), range.start, range.end)) } : undefined;
}

export function paste(document: unknown, selection: TextSelection, text: string, recorded?: Recording): TextEdit | undefined {
  const own = within(document, selection);
  return own && change(document, own, [insertRow(fromLinear(text.split('\n').map((line) => line.trim()).filter(Boolean).join(' ')))], recorded);
}
