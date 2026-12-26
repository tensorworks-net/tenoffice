// Matrices, and equations under each other with their operators lined up.
import { maxOf } from '../../lists.ts';
import type { EquationArray, Matrix, RowPath, VerticalPlace } from '../model.ts';
import { assemble, at, EMPTY, type Box, type Part } from './box.ts';
import { atomsOf, join, joinPlaced, joinSpaced, spaced, type Atom, type Spaced } from './row.ts';
import { argumentSize, constant, controlLook, sizeOf, type Setting } from './setting.ts';
import { ordinary, part, type Built } from './structures.ts';

// In ems, as measured in Word: from line to line, and at least between what is in them.
const LINE = 1.172, LINE_GAP = 0.32;

// How far the baselines of rows are apart. `rule` 0 to 2: one line, one and a half, two; 3: just `spacing` twips; 4: so many
// half lines.
function rowPlaces(rows: readonly { readonly ascent: number; readonly descent: number }[], rule: number, spacing: number, size: number): number[] {
  const places = [0], lines = rule === 4 ? spacing / 2 : [1, 1.5, 2][rule] ?? 1;
  for (let i = 1; i < rows.length; i++) {
    const apart = rule === 3 ? spacing / 20 : Math.max(lines * LINE, (lines - 1) * LINE + LINE_GAP + (rows[i - 1]!.descent + rows[i]!.ascent) / size) * size;
    places.push(places[i - 1]! + apart);
  }
  return places;
}

// Where the first baseline goes, below that of what is around.
function firstPlace(whole: Box, places: readonly number[], align: VerticalPlace | undefined, setting: Setting): number {
  if (align === 'top') return 0;
  if (align === 'bottom') return -places.at(-1)!;
  return (whole.ascent - whole.descent) / 2 - constant(setting, 'axisHeight');
}

export function layMatrix(matrix: Matrix, setting: Setting, path: RowPath): Built {
  const { rows, columns = [], rowRule = 0, rowSpacing = 0, columnRule = 0, columnSpacing = 0, columnWidth = 0 } = matrix;
  const { setting: own } = controlLook(matrix, setting), size = sizeOf(own);
  let index = 0;
  const cells = rows.map((row) => row.map(() => part(matrix, index++, matrix.hidePlaceholders ? withoutPlaceholders(setting) : setting, path)));
  const aligns = columns.flatMap(({ count = 1, align = 'center' }) => Array.from({ length: Math.min(count, 64) }, () => align));
  const widths = Array.from({ length: maxOf(rows.map((row) => row.length), 0) }, (_, i) => maxOf(cells.map((row) => row[i]?.width ?? 0), columnWidth / 20));
  const gap = columnRule === 3 ? columnSpacing / 20 : (columnRule === 4 ? columnSpacing / 2 : [1, 1.5, 2][columnRule] ?? 1) * size;

  const heights = cells.map((row) => ({ ascent: maxOf(row.map(({ ascent }) => ascent), 0), descent: maxOf(row.map(({ descent }) => descent), 0) }));
  const places = rowPlaces(heights, rowRule, rowSpacing, size), parts: Part[] = [];
  cells.forEach((row, r) => {
    let x = 0;
    row.forEach((cell, c) => {
      const free = widths[c]! - cell.width, align = aligns[c] ?? 'center';
      parts.push(at(cell, x + (align === 'left' ? 0 : align === 'right' ? free : free / 2), places[r]!));
      x += widths[c]! + gap;
    });
  });
  const width = widths.reduce((sum, each) => sum + each, 0) + gap * Math.max(0, widths.length - 1), whole = assemble(parts, { width });
  return ordinary(assemble([at(whole, 0, firstPlace(whole, places, matrix.align, setting))]));
}
const withoutPlaceholders = (setting: Setting): Setting => ({ ...setting, env: { ...setting.env, placeholders: false } });

// ---- equations under each other ----

// A line cut where it lines up with the others.
interface Piece {
  readonly atoms: readonly Spaced[];
  readonly width: number;
}

// Pieces: before the first place where lines meet, after it, and so on. The room before an operator belongs to what is
// before it. An `&` is such a place, which is not seen, and so is an operator that is marked.
export function piecesOf(atoms: readonly Atom[], setting: Setting): Piece[] {
  const pieces: { atoms: Spaced[]; extra: number }[] = [{ atoms: [], extra: 0 }];
  let cut = false;
  for (const atom of spaced(atoms.map((atom): Atom => (atom.sign === '&' ? { box: EMPTY, start: atom.start, end: atom.end, sign: '&' } : atom)), setting)) {
    if (atom.align || cut) {
      if (!cut) pieces.push({ atoms: [], extra: 0 });
      pieces.at(-2)!.extra = atom.gap;
    }
    pieces.at(-1)!.atoms.push(atom.align || cut ? { ...atom, gap: 0 } : atom);
    cut = atom.sign === '&' && atom.box === EMPTY;
    if (cut) pieces.push({ atoms: [], extra: 0 });
  }
  return pieces.map(({ atoms: own, extra }) => ({ atoms: own, width: own.reduce((sum, { box, gap }) => sum + gap + box.width, extra) + (extra ? 0 : own.at(-1)?.box.correction ?? 0) }));
}

// The pieces of a line, each from its place on.
export function joinPieces(pieces: readonly Piece[], places: readonly number[], path: RowPath, size: number): Box {
  return joinPlaced(pieces.flatMap(({ atoms }, i) => {
    let x = places[i]!;
    return atoms.map((atom) => {
      const left = x + atom.gap;
      x = left + atom.box.width;
      return { atom, x: left };
    });
  }), path, size);
}

export function layArray(array: EquationArray, setting: Setting, path: RowPath): Built {
  const { rowRule = 0, rowSpacing = 0 } = array, size = sizeOf(controlLook(array, setting).setting);
  const column = array.fillLine ? setting.env.width ?? 0 : 0;
  const lines = array.rows.map((row, i) => {
    const inner = argumentSize(row, setting), atoms = atomsOf(row, inner, [...path, i]);
    // In a line as wide as the column, what is after # is the number of the equation, which stands at its end.
    const hash = column ? atoms.findIndex(({ sign }) => sign === '#') : -1;
    return { inner, path: [...path, i], pieces: piecesOf(hash < 0 ? atoms : atoms.slice(0, hash), inner), number: hash < 0 ? [] : atoms.slice(hash + 1), empty: !atoms.length };
  });

  const aligned = lines.filter(({ pieces }) => pieces.length > 1), count = maxOf(aligned.map(({ pieces }) => pieces.length), 0);
  const widths = Array.from({ length: count }, (_, i) => maxOf(aligned.map(({ pieces }) => pieces[i]?.width ?? 0), 0)), sum = widths.reduce((total, width) => total + width, 0);
  const width = maxOf(lines.map(({ pieces }) => (pieces.length === 1 ? pieces[0]!.width : 0)), Math.max(column, sum));
  const pairs = Math.ceil(count / 2), between = column && array.spread ? (width - sum) / (pairs + 1) : 0;
  const starts: number[] = [];
  let x = between || (width - sum) / 2;
  widths.forEach((each, i) => {
    starts.push(x);
    x += each + (i % 2 ? between : 0);
  });

  const boxes = lines.map(({ inner, path: own, pieces, number, empty }): Box => {
    if (empty) {
      const box = join([], inner, own);
      return assemble([at(box, (width - box.width) / 2)], { width });
    }
    // Every other piece ends where the next one begins.
    const box = pieces.length === 1 ? joinPieces(pieces, [(width - pieces[0]!.width) / 2], own, sizeOf(inner))
      : joinPieces(pieces, pieces.map((piece, i) => starts[i]! + (i % 2 ? 0 : widths[i]! - piece.width)), own, sizeOf(inner));
    if (!number.length) return box;
    const right = joinSpaced(spaced(number, inner), own, sizeOf(inner));
    return assemble([at(box), at(right, Math.max(box.width, width - right.width))], { width });
  });
  const places = rowPlaces(boxes, rowRule, rowSpacing, size), whole = assemble(boxes.map((box, i) => at(box, 0, places[i])), { width });
  return ordinary(assemble([at(whole, 0, firstPlace(whole, places, array.align, setting))]));
}
