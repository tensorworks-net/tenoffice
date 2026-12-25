// An equation as lines. In a line of its own it is broken where it is too wide, in front of an operator, or where the
// document says, and then its lines are lined up. In a line of text it is cut in pieces, which the line may be broken
// between: there Word leaves the operator at the end of a line.
import type { Equation, Justify } from '../model.ts';
import { assemble, at, type Box, type Part } from './box.ts';
import { letterBox } from './glyphs.ts';
import { argumentSize, sizeOf, type Setting } from './setting.ts';
import { atomsOf, join, joinPlaced, spaced, type Atom, type PlacedAtom, type Spaced } from './row.ts';

// Atoms of which one says in which m:oMath they are. Those of one paragraph are written on as if they were one.
type LineAtom = Atom & { readonly line: number };
type SpacedAtom = LineAtom & Spaced;

const atomsOfAll = ({ lines }: Equation, setting: Setting): SpacedAtom[] =>
  spaced(lines.flatMap((row, line) => atomsOf(row, argumentSize(row, setting), [line]).map((atom): LineAtom => ({ ...atom, line }))), setting);

// Atoms side by side, as one box for each m:oMath they are of. What stands first has no room before it.
function placed(atoms: readonly SpacedAtom[], size: number): Box {
  const parts: Part[] = [], groups: { readonly line: number; readonly atoms: PlacedAtom[]; readonly start: number }[] = [];
  let x = 0;
  atoms.forEach((atom, i) => {
    const left = x + (i ? atom.gap : 0);
    if (groups.at(-1)?.line !== atom.line) groups.push({ line: atom.line, atoms: [], start: left });
    const group = groups.at(-1)!;
    group.atoms.push({ atom, x: left - group.start });
    x = left + atom.box.width;
  });
  for (const group of groups) parts.push(at(joinPlaced(group.atoms, [group.line], size), group.start));
  return assemble(parts, { width: x + (atoms.at(-1)?.box.correction ?? 0) });
}

const widthOf = (atoms: readonly SpacedAtom[]): number =>
  atoms.reduce((sum, { box, gap }, i) => sum + box.width + (i ? gap : 0), 0) + (atoms.at(-1)?.box.correction ?? 0);

// ---- in lines of its own ----

interface Line {
  readonly atoms: readonly SpacedAtom[];
  readonly under?: number;                 // it begins under the operator of the first line with this number; 0: indented
  readonly further?: boolean;              // it goes on with the line before, for which there was no room
}

export interface DisplayOptions {
  readonly width: number;                  // of the column; Infinity if there is none
  readonly justify: Justify;
}

export function displayLines(equation: Equation, setting: Setting, { width: column, justify }: DisplayOptions): Box {
  const { env: { settings } } = setting, atoms = atomsOfAll(equation, setting), size = sizeOf(setting);
  if (!atoms.length) return justified([join([], setting, [0])], [0], justify, column, setting);

  const { leftMargin, rightMargin, wrapIndent, wrapRight } = settings, room = Math.max(column - leftMargin - rightMargin, size * 3);
  const lines = manualLines(atoms).flatMap((line) => (widthOf(line.atoms) > room ? wrapped(line, room, wrapRight ? 0 : wrapIndent, setting) : [line]));
  const boxes = lines.map((line) => placed(line.atoms, size)), first = operatorPlaces(lines[0]!.atoms), marks = lines.map((line) => markPlace(line.atoms));
  const most = Math.max(0, ...marks.map((mark) => mark ?? 0));
  const indents = lines.map(({ under, further }, i) => (further ? (wrapRight ? Math.max(0, room - boxes[i]!.width) : wrapIndent)
    : under !== undefined ? first[under - 1] ?? wrapIndent : marks[i] === undefined ? 0 : most - marks[i]));
  const lined = lines.some(({ further, under }, i) => further || under !== undefined || marks[i] !== undefined);
  return justified(boxes, indents, lined && justify === 'center' ? 'centerGroup' : justify, column, setting);
}

function manualLines(atoms: readonly SpacedAtom[]): Line[] {
  const lines: { atoms: SpacedAtom[]; under?: number }[] = [{ atoms: [] }];
  for (const atom of atoms) {
    if (atom.break !== undefined && lines.at(-1)!.atoms.length) lines.push({ atoms: [], under: atom.break });
    lines.at(-1)!.atoms.push(atom);
    if (atom.newLine) lines.push({ atoms: [] });
  }
  return lines.length > 1 && !lines.at(-1)!.atoms.length ? lines.slice(0, -1) : lines; // a break at the very end is of no use
}

// Greedy, as in text: as much as there is room for, up to the last operator.
function wrapped({ atoms, under }: Line, room: number, indent: number, setting: Setting): Line[] {
  const { breakOperators, breakSubtraction } = setting.env.settings, after = breakOperators === 'after', lines: Line[] = [];
  let start = 0, last = 0, x = 0, limit = room, begins: SpacedAtom | undefined;
  const cut = (end: number, sign?: SpacedAtom): void => {
    const own = atoms.slice(start, end);
    if (begins) own[0] = begins;
    begins = undefined;
    if (sign?.sign && breakOperators === 'repeat') {
      const [ending, beginning] = sign.sign === '−' ? breakSubtraction : [];
      own.push({ ...sign, end: sign.start, ...(ending === '+' && { box: plus(setting) }) }); // the caret cannot be there
      if (beginning === '+') begins = { ...sign, box: plus(setting) };
    }
    lines.push({ atoms: own, ...(lines.length ? { further: true } : under !== undefined && { under }) });
    start = end;
  };
  for (let i = 0; i < atoms.length; i++) {
    const { box, gap } = atoms[i]!;
    x += (i > start ? gap : 0) + box.width;
    if (x > limit && last > start) {
      cut(last, atoms[last]!.wrap === 'operator' ? atoms[last] : undefined);
      limit = room - indent;
      x = widthOf(atoms.slice(start, i + 1));
    }
    if (mayBreak(atoms, i, after)) last = after || atoms[i]!.wrap === 'word' ? i + 1 : i;
  }
  cut(atoms.length);
  return lines;
}
const plus = (setting: Setting): Box => letterBox(setting.env.face, ['+'], sizeOf(setting), 0, setting.env.base).box;
const mayBreak = (atoms: readonly SpacedAtom[], i: number, after: boolean): boolean =>
  atoms[i]!.wrap === 'word' ? i + 1 < atoms.length : atoms[i]!.wrap === 'operator' && (after ? i + 1 < atoms.length : i > 0);

const isOperator = ({ left, wrap, emulates }: Atom): boolean => wrap === 'operator' || emulates === true || left === 'relation';

function placesOf(atoms: readonly SpacedAtom[]): { readonly atom: SpacedAtom; readonly x: number }[] {
  let x = 0;
  return atoms.map((atom, i) => {
    const left = x + (i ? atom.gap : 0);
    x = left + atom.box.width;
    return { atom, x: left };
  });
}
const operatorPlaces = (atoms: readonly SpacedAtom[]): number[] => placesOf(atoms).filter(({ atom }) => isOperator(atom)).map(({ x }) => x);
const markPlace = (atoms: readonly SpacedAtom[]): number | undefined => placesOf(atoms).find(({ atom }) => atom.align)?.x;

function justified(boxes: readonly Box[], indents: readonly number[], justify: Justify, column: number, setting: Setting): Box {
  const { env: { face, settings: { leftMargin, rightMargin } } } = setting, size = sizeOf(setting), finite = Number.isFinite(column);
  const widest = Math.max(...boxes.map((box, i) => box.width + indents[i]!)), room = finite ? column - leftMargin - rightMargin : widest;
  const free = (width: number): number => Math.max(0, room - width), left = finite ? leftMargin : 0;
  const start = (box: Box, indent: number): number => {
    switch (justify) {
      case 'left': return indent;
      case 'right': return free(box.width);
      case 'center': return free(box.width) / 2;
      case 'centerGroup': return free(widest) / 2 + indent;
    }
  };
  let y = 0;
  const parts = boxes.map((box, i) => {
    const extent = lineExtent(box, face, size);
    if (i) y += extent.ascent;
    const part = at(box, left + start(box, indents[i]!), y);
    y += extent.descent;
    return part;
  });
  const first = lineExtent(boxes[0]!, face, size);
  return assemble(parts, { width: finite ? Math.max(column, left + widest) : widest, ascent: first.ascent, descent: y });
}

// How much room a line with a formula takes: Word leaves a little above what is seen of it.
export function lineExtent({ ascent, descent }: Box, { constants, line }: Setting['env']['face'], size: number): { readonly ascent: number; readonly descent: number } {
  return { ascent: Math.max(line.ascent * size, ascent + constants.mathLeading * size), descent: Math.max(line.descent * size, descent) };
}

// ---- in a line of text ----

export interface InlinePiece {
  readonly box: Box;
  readonly gap: number;                    // before it, unless it is the first in its line
  readonly breaks?: boolean;               // the line must end after it
}

export function inlinePieces(equation: Equation, setting: Setting): InlinePiece[] {
  const atoms = atomsOfAll(equation, setting);
  if (!atoms.length) return [{ box: join([], setting, [0]), gap: 0 }];
  const pieces: { atoms: SpacedAtom[]; breaks?: boolean }[] = [{ atoms: [] }];
  atoms.forEach((atom, i) => {
    pieces.at(-1)!.atoms.push(atom);
    if (atom.newLine) pieces.at(-1)!.breaks = true;
    if (i + 1 < atoms.length && (atom.newLine || atom.wrap)) pieces.push({ atoms: [] });
  });
  return pieces.map(({ atoms: own, breaks }, i) => ({ box: placed(own, sizeOf(setting)), gap: i ? own[0]!.gap : 0, ...(breaks && { breaks }) }));
}
