// A row of a formula: letters, signs and structures next to each other, with room between them by what they are to each
// other, as TeX has it, which Word follows.
import { rectPath, type Paint, type PathCommand } from '../../paint/scene.ts';
import type { TextStyle } from '../../text/layout.ts';
import { classOf, hasLetterForms, SPACES, styledLetter, TYPED, type CharacterClass } from '../characters.ts';
import { isStructure, nodeLength, type MathRun, type Row, type RowPath } from '../model.ts';
import { assemble, at, EMPTY, type Box, type Part, type Stop } from './box.ts';
import { faceOf, type Face } from './face.ts';
import { letterBox } from './glyphs.ts';
import { argumentSize, isHidden, lookOf, runFace, sizeOf, type Looked, type Setting } from './setting.ts';
import { layStructure } from './structures.ts';

// What stands in a row as one: some letters, a sign, a structure.
export interface Atom {
  readonly box: Box;
  readonly left?: CharacterClass;          // what it is to what is before it, and to what is after it. Nothing: not seen
  readonly right?: CharacterClass;
  readonly start: number;                  // offsets in the row
  readonly end: number;
  readonly stops?: readonly Stop[];        // between the two
  readonly plain?: boolean;                // letters, which lean over the ones after them
  readonly sign?: string;                  // it is this one character
  readonly wrap?: 'operator' | 'word';     // a line may end before (or after) it, or after it
  readonly align?: boolean;                // it stands under those of other lines
  readonly break?: number;                 // it begins a line: the first operator is 1, 0 is none
  readonly newLine?: boolean;              // a line break
  readonly emulates?: boolean;             // a box that counts as an operator
  readonly look?: TextStyle;               // of letters that have a line under or through them, or something behind
}

export function layRow(row: Row, setting: Setting, path: RowPath): Box {
  const own = argumentSize(row, setting);
  return join(atomsOf(row, own, path), own, path);
}

export function atomsOf(row: Row, setting: Setting, path: RowPath): Atom[] {
  const atoms: Atom[] = [];
  let start = 0;
  row.forEach((node, index) => {
    const end = start + nodeLength(node);
    if (node.type !== 'kept' && isHidden(node, setting)) atoms.push({ box: EMPTY, start, end });
    else if (node.type === 'run') atoms.push(...runAtoms(node, setting, start, digitBeside(row, index)));
    else if (isStructure(node)) atoms.push({ ...layStructure(node, setting, [...path, start]), start, end });
    start = end;
  });
  return atoms;
}

// ---- runs ----

const LETTERS = /[\p{L}\p{N}\p{M}]/u;
const DIGIT = /\p{Nd}/u;
type Beside = readonly [before: boolean, after: boolean]; // whether there is a digit
function digitBeside(row: Row, index: number): Beside {
  const before = row[index - 1], after = row[index + 1];
  return [before?.type === 'run' && DIGIT.test(before.text.at(-1) ?? ''), after?.type === 'run' && DIGIT.test(after.text[0] ?? '')];
}

function runAtoms(run: MathRun, setting: Setting, start: number, beside: Beside): Atom[] {
  if (!run.text) return [];
  const looked = lookOf(run, setting), face = runFace(run, looked);
  const atoms = run.normal ? wordAtoms(run, looked, face, start) : signAtoms(run, looked, face, start, beside);
  const first = atoms.findIndex(({ left }) => left !== undefined && left !== 'space');
  if (first >= 0 && (run.align || run.break !== undefined)) {
    atoms[first] = { ...atoms[first]!, ...(run.align && { align: true }), ...(run.break !== undefined && { break: run.break }) };
  }
  const { look } = looked, isDecorated = look.underline ?? look.strike ?? look.background;
  return isDecorated ? atoms.map((atom) => ({ ...atom, look })) : atoms;
}

// Words keep their own spaces, and a line may end after one.
function wordAtoms(run: MathRun, { look, setting }: Looked, face: Face, start: number): Atom[] {
  const atoms: Atom[] = [], size = sizeOf(setting);
  for (const piece of run.text.match(/[\v&]|[^\v& ]* +|[^\v& ]+/g) ?? []) {
    const end = start + piece.length;
    if (piece === '\v') atoms.push({ box: EMPTY, start, end, newLine: true });
    else {
      const characters = Array.from(piece), { box, edges } = letterBox(face, characters, size, setting.level, look);
      const wide = widened(box, look.spacing, characters.length);
      atoms.push({ box: wide, left: 'ordinary', right: 'ordinary', start, end, stops: stopsOf(characters, edges, start), ...(piece.endsWith(' ') && { wrap: 'word' }), ...(piece === '&' && { sign: piece }) });
    }
    start = end;
  }
  return atoms;
}
const widened = (box: Box, spacing: number | undefined, count: number): Box => (spacing ? { ...box, width: box.width + spacing * count } : box);

const stopsOf = (characters: readonly string[], edges: readonly number[], start: number): Stop[] => {
  let offset = start;
  return characters.slice(0, -1).map((character, i) => ({ offset: (offset += character.length), x: edges[i + 1]! }));
};

function signAtoms(run: MathRun, looked: Looked, face: Face, start: number, beside: Beside): Atom[] {
  const { look, setting } = looked, size = sizeOf(setting), { env } = setting;
  const atoms: Atom[] = [], characters = Array.from(run.text), bold = run.style === 'bold' || run.style === 'boldItalic';
  const shown = characters.map((character) => styledLetter(TYPED[character] ?? character, run.style, run.script));
  // Signs have no bold form of their own, so those of a bold font are taken, or are made.
  const signFace = bold ? faceOf(env.fonts, face.family, { bold: true }) : face;

  let letters: string[] = [], source: string[] = [], from = start, offset = start;
  const finish = (): void => {
    if (!letters.length) return;
    const { box, edges } = letterBox(face, letters, size, setting.level, look);
    atoms.push({ box, left: 'ordinary', right: 'ordinary', start: from, end: offset, stops: stopsOf(source, edges, from), plain: true, ...(source.length === 1 && { sign: source[0]! }) });
    letters = [];
    source = [];
  };
  characters.forEach((character, i) => {
    const end = offset + character.length;
    let kind = run.literal && classOf(character) !== 'space' ? 'ordinary' : classOf(shown[i]!);
    if (kind === 'punctuation' && character !== ';' && isDigit(characters[i - 1], beside[0]) && isDigit(characters[i + 1], beside[1])) kind = 'ordinary';
    if (kind === 'ordinary' && (LETTERS.test(character) || kind !== classOf(shown[i]!)) && !(bold && !hasLetterForms(character))) {
      if (!letters.length) from = offset;
      letters.push(shown[i]!);
      source.push(character);
      offset = end;
      return;
    }
    finish();
    if (character === '\v') atoms.push({ box: EMPTY, start: offset, end, newLine: true });
    else {
      const width = SPACES[character], { box } = width === undefined ? letterBox(signFace, [shown[i]!], size, setting.level, look) : { box: { ...EMPTY, width: width * size } };
      const wrap = !run.literal && (kind === 'binary' || kind === 'relation');
      atoms.push({ box, left: kind, right: kind, start: offset, end, sign: shown[i]!, ...(kind === 'ordinary' && { plain: true }), ...(wrap && { wrap: 'operator' }) });
    }
    offset = end;
  });
  finish();
  return atoms;
}
const isDigit = (character: string | undefined, beside: boolean): boolean => (character === undefined ? beside : DIGIT.test(character));

// ---- room between ----

const ORDER: readonly CharacterClass[] = ['ordinary', 'operator', 'binary', 'relation', 'open', 'close', 'punctuation', 'inner'];
// Eighteenths of an em; those below 0 are not there in scripts.
const GAPS: readonly (readonly number[])[] = [
  [0, 3, -4, -5, 0, 0, 0, -3],             // after an ordinary one, before one of each class
  [3, 0, 0, -5, 0, 0, 0, -3],
  [-4, -4, 0, 0, -4, 0, 0, -4],
  [-5, -5, 0, 0, -5, 0, 0, -5],
  [0, 0, 0, 0, 0, 0, 0, 0],
  [0, 3, -4, -5, 0, 0, 0, -3],
  [-3, -3, 0, -3, -3, -3, -3, -3],
  [-3, 3, -4, -5, -3, 0, -3, -3],
];
function gapBetween(left: CharacterClass, right: CharacterClass, setting: Setting): number {
  const gap = GAPS[ORDER.indexOf(left)]?.[ORDER.indexOf(right)] ?? 0;
  return gap < 0 && setting.level > 0 ? 0 : (Math.abs(gap) / 18) * sizeOf(setting);
}

const BEFORE_SIGN: ReadonlySet<CharacterClass | undefined> = new Set(['operator', 'binary', 'relation', 'open', 'punctuation', undefined]);
const AFTER_SIGN: ReadonlySet<CharacterClass | undefined> = new Set(['relation', 'close', 'punctuation', undefined]);
const CAN_BE_SIGN = /^[+−±∓]$/;            // an operator may stand before one of these, for it belongs to what is after it

export interface Spaced extends Atom {
  readonly gap: number;                    // before it
}

// An operator that has nothing on one of its sides is the sign of a number, or just a sign: −x, a = −b.
export function spaced<A extends Atom>(atoms: readonly A[], setting: Setting): (A & Spaced)[] {
  const seen = atoms.filter(({ left }) => left !== undefined && left !== 'space'), signs = new Set<Atom>();
  seen.forEach((atom, i) => {
    if (atom.left !== 'binary') return;
    const before = seen[i - 1], after = seen[i + 1], follows = after?.left === 'binary' && !CAN_BE_SIGN.test(after.sign ?? '');
    if (BEFORE_SIGN.has(before && (signs.has(before) ? 'ordinary' : before.right)) || AFTER_SIGN.has(after?.left) || follows) signs.add(atom);
  });
  let last: Atom | undefined, neighbor: Atom | undefined;
  return atoms.map((atom) => {
    const { left } = atom;
    let gap = neighbor?.box.correction && !(neighbor.plain && atom.plain) && atom.box.width ? neighbor.box.correction : 0;
    if (left !== undefined && left !== 'space') {
      if (last && !(signs.has(last) && left === 'relation')) gap += gapBetween(signs.has(last) ? 'ordinary' : last.right!, signs.has(atom) ? 'ordinary' : left, setting);
      last = atom;
    }
    if (atom.box !== EMPTY) neighbor = atom;
    return { ...atom, gap };
  });
}

// ---- a row as a box ----

export function join(atoms: readonly Atom[], setting: Setting, path: RowPath): Box {
  if (!atoms.length) return emptyRow(setting, path);
  return joinSpaced(spaced(atoms, setting), path, sizeOf(setting));
}

export function joinSpaced(atoms: readonly Spaced[], path: RowPath, size: number): Box {
  let x = 0;
  return joinPlaced(atoms.map((atom, i) => {
    const left = x + (i ? atom.gap : 0);
    x = left + atom.box.width;
    return { atom, x: left };
  }), path, size);
}

export interface PlacedAtom {
  readonly atom: Atom;
  readonly x: number;
}

export function joinPlaced(atoms: readonly PlacedAtom[], path: RowPath, size: number): Box {
  const parts: Part[] = [], stops: Stop[] = [];
  let end = atoms[0]?.x ?? 0;
  for (const { atom, x } of atoms) {
    stops.push({ offset: atom.start, x: (end + x) / 2 });
    for (const stop of atom.stops ?? []) stops.push({ offset: stop.offset, x: x + stop.x });
    parts.push(at(atom.box, x));
    end = x + atom.box.width;
  }
  const lines = decorations(atoms, size), last = atoms.at(-1);
  parts.unshift(...lines.behind);
  parts.push(...lines.above);
  if (last) stops.push({ offset: last.atom.end, x: end });
  return assemble(parts, { width: end + (last?.atom.box.correction ?? 0), row: { path, stops: distinct(stops), size } });
}

// Lines and backgrounds of letters, each over all that follow each other in the same look. They take up no room.
function decorations(atoms: readonly PlacedAtom[], size: number): { readonly behind: readonly Part[]; readonly above: readonly Part[] } {
  const behind: Part[] = [], above: Part[] = [], thickness = size * 0.05;
  for (let i = 0; i < atoms.length; ) {
    const { atom: { look }, x } = atoms[i]!;
    let end = i + 1;
    while (end < atoms.length && atoms[end]!.atom.look === look) end++;
    const group = atoms.slice(i, end), { atom, x: right } = group.at(-1)!, width = right + atom.box.width - x;
    i = end;
    if (!look || width <= 0) continue;
    const { underline, strike, background, fill } = look;
    const up = Math.max(size * 0.75, ...group.map(({ atom: { box } }) => box.ascent)), down = Math.max(size * 0.2, ...group.map(({ atom: { box } }) => box.descent));
    const line = (y: number, paint: Paint): Part => at({ ...EMPTY, items: [{ type: 'path', path: rectPath({ x, y, width, height: thickness }), fill: paint }] });
    if (background) behind.push(at({ ...EMPTY, items: [{ type: 'path', path: rectPath({ x, y: -up, width, height: up + down }), fill: background }] }));
    if (underline && underline.style !== 'none') {
      const place = down + thickness, paint = underline.paint ?? fill;
      above.push(line(place, paint), ...(/double/i.test(underline.style) ? [line(place + 2 * thickness, paint)] : []));
    }
    if (strike) above.push(...(strike === 'double' ? [size * 0.2, size * 0.32] : [size * 0.26]).map((y) => line(-y, fill)));
  }
  return { behind, above };
}

const distinct = (stops: readonly Stop[]): Stop[] => stops.filter(({ offset }, i) => offset !== stops[i + 1]?.offset);

// Where something is still to be written.
function emptyRow(setting: Setting, path: RowPath): Box {
  const size = sizeOf(setting), { env: { placeholders, base } } = setting;
  if (!placeholders) return { ...EMPTY, row: { path, stops: [{ offset: 0, x: 0 }], size } };
  const width = size * 0.5, height = size * 0.6, x = size * 0.06, line = size * 0.03;
  const square: PathCommand[] = [['M', x, 0], ['L', x + width, 0], ['L', x + width, -height], ['L', x, -height], ['Z']];
  return {
    width: width + 2 * x, ascent: height, descent: 0, items: [{ type: 'path', path: square, stroke: { paint: base.fill, width: line, dash: [line, line * 1.6] } }],
    row: { path, stops: [{ offset: 0, x }], size },
  };
}

// What the first and the last thing in a row are to what is around it, for what only wraps it.
export function edgeClasses(atoms: readonly Atom[]): Pick<Atom, 'left' | 'right'> {
  const seen = atoms.filter(({ left }) => left !== undefined && left !== 'space');
  return seen.length ? { left: seen[0]!.left!, right: seen.at(-1)!.right! } : {};
}

