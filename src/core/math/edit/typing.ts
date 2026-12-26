// Typing in an equation. What is typed is in UnicodeMath, as in Word: 1/2 becomes a fraction with the space or the operator
// after it, \alpha a letter.
import { equal } from '../../equal.ts';
import { nextOffset, previousOffset, selectedRange, type MathRange, type MathSelection } from '../caret.ts';
import { classOf } from '../characters.ts';
import { fromLinear } from '../linear/read.ts';
import { isStructure, nodeLength, partsOf, rowAt, rowLength, structureAt, withPart, withRow, type MathNode, type Row, type Structure } from '../model.ts';
import { joined } from '../omml.ts';
import { caret, firstEmpty, isCaret, lookAt, replace, rowOf, slice, type MathChange, type MathState } from './rows.ts';

// Text as it is.
export const insertText = (text: string): MathChange => (state) => {
  const range = selectedRange(state.selection);
  return replace(state, range, [{ type: 'run', text, ...lookAt(rowOf(state, range), range.start) }]);
};

// The keys someone presses. A space, an operator or a bracket builds what stands before it.
export const typeText = (text: string): MathChange => (state) => {
  let next = state;
  for (const character of text) {
    const range = selectedRange(next.selection), look = lookAt(rowOf(next, range), range.start);
    if (range.start === range.end && !look.normal && builds(character) && !isPoint(next, range, character)) {
      const built = buildBefore(next, character === ' ');
      if (built && character === ' ') {
        next = built;
        continue;
      }
      next = built ?? next;
    }
    next = insertText(character)(next);
  }
  return next;
};
// After a digit it may be within a number, which is known with what comes next: 1/2.5.
const isPoint = (state: MathState, range: MathRange, character: string): boolean => {
  if (character !== '.' && character !== ',') return false;
  const last = slice(rowOf(state, range), Math.max(0, range.start - 1), range.start)[0];
  return last?.type === 'run' && /^\p{Nd}$/u.test(last.text);
};
const builds = (character: string): boolean => character === ' ' || /^(binary|relation|close|punctuation)$/.test(classOf(character)) && !/^[⁄]$/.test(character);

// What stands before the caret as it reads; nothing if that is what it is already. After a space there may be the
// argument of a function, which is then where one goes on.
function buildBefore(state: MathState, spaced: boolean): MathState | undefined {
  const { row, start } = selectedRange(state.selection), own = rowOf(state, { row }), before = slice(own, 0, start);
  const typed: Row = spaced ? joined([...before, { type: 'run', text: ' ', ...lookAt(own, start) }]) : before, alone = fromLinear(before);
  // A space that has something built is used up by it, also where it could be a space of its own, as after a bracket.
  const built = !spaced || (!equal(alone, before) && endsInSpace(fromLinear(typed))) ? alone : fromLinear(typed);
  if (equal(built, typed)) return undefined;
  const next = replace(state, { row, start: 0, end: start }, built), last = built.at(-1), offset = rowLength(built) - 1;
  const empty = last && (last.type === 'function' || last.type === 'nary') && !last.base.length ? firstEmpty(last, row, offset) : undefined;
  return empty && spaced ? { ...next, selection: { anchor: empty, focus: empty } } : next;
}

const endsInSpace = (row: Row): boolean => {
  const last = row.at(-1);
  return last?.type === 'run' && last.text.endsWith(' ');
};

// A structure in the place of what is selected, which goes into its first empty part. The caret goes where there is
// something to be written next.
export const insertStructure = (structure: Structure): MathChange => (state) => {
  const range = selectedRange(state.selection), selected = slice(rowOf(state, range), range.start, range.end);
  const empty = partsOf(structure).findIndex((part) => !part.length), filled = selected.length && empty >= 0 ? withPart(structure, empty, selected) : structure;
  const { look } = lookAt(rowOf(state, range), range.start), next = replace(state, range, [look && !filled.control ? { ...filled, control: { name: 'm:ctrlPr', attributes: {}, children: [look] } } : filled]);
  const place = firstEmpty(filled, range.row, range.start);
  return place ? { ...next, selection: { anchor: place, focus: place } } : next;
};

export const insertRow = (content: Row): MathChange => (state) => replace(state, selectedRange(state.selection), content);

// ---- deleting ----

// Backspace and Delete. A structure is selected first, and gone the second time; so it is where one would leave the one
// that one is in, unless nothing is in that.
export const deleteText = (forward: boolean): MathChange => (state) => {
  const range = selectedRange(state.selection), { row, start } = range, own = rowOf(state, range);
  if (!isCaret(state.selection)) return replace(state, range, []);
  if (forward ? start < rowLength(own) : start > 0) {
    const from = forward ? start : previousOffset(own, start), to = forward ? nextOffset(own, start) : start;
    const structure = structureAt(own, from);
    if (structure && !partsOf(structure).every((part) => !rowLength(part))) return { ...state, selection: around(row, from, forward) };
    return replace(state, { row, start: from, end: to }, []);
  }
  if (row.length < 3) return state;
  const outer = row.slice(0, -2), at = row.at(-2)!, structure = structureAt(rowAt(state.equation, outer) ?? [], at)!, parts = partsOf(structure).filter((part) => rowLength(part));
  // Of a fraction that has only one side left, that stays.
  if (parts.length <= 1) return { ...replace(state, { row: outer, start: at, end: at + 1 }, parts[0] ?? []), selection: caret(outer, at + (forward && parts[0] ? rowLength(parts[0]) : 0)) };
  return { ...state, selection: around(outer, at, forward) };
};
const around = (row: readonly number[], at: number, forward: boolean): MathSelection =>
  ({ anchor: { row, offset: forward ? at : at + 1 }, focus: { row, offset: forward ? at + 1 : at } });

// ---- lines ----

// Enter: another row of the equations or the matrix that one is in, or else another line.
export const breakLine: MathChange = (state) => {
  const range = selectedRange(state.selection), { row } = range, outer = row.slice(0, -2), structure = row.length > 2 ? structureAt(rowAt(state.equation, outer) ?? [], row.at(-2)!) : undefined;
  if (structure?.type !== 'array') return structure ? state : replace(state, range, [{ type: 'run', text: '\v' }]);
  const own = rowOf(state, range), which = row.at(-1)!;
  const rows = [...structure.rows.slice(0, which), joined(slice(own, 0, range.start)), joined(slice(own, range.end)), ...structure.rows.slice(which + 1)];
  return { equation: replaceStructure(state, outer, row.at(-2)!, { ...structure, rows }), selection: caret([...outer, row.at(-2)!, which + 1], 0) };
};

export function replaceStructure({ equation }: Pick<MathState, 'equation'>, row: readonly number[], offset: number, structure: Structure): MathState['equation'] {
  let start = 0;
  const own = rowAt(equation, row) ?? [], changed = own.map((node): MathNode => {
    const here = start === offset && isStructure(node);
    start += nodeLength(node);
    return here ? structure : node;
  });
  return withRow(equation, row, changed);
}
