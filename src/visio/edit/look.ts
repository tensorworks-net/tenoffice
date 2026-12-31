// How shapes look: what they are filled with, their lines, what stands at the ends of these, and shadows, said the way it is
// said everywhere in this library, and put into the cells that Visio has for it.
import { resolveColor, type Color } from '../../core/color.ts';
import { Draft } from '../../core/drawing/edit/draft.ts';
import type { Fill, GradientFill, Line } from '../../core/drawing/model.ts';
import { entryOf, setEntry } from '../../core/entries.ts';
import { samePath, type Path } from '../../core/document/op.ts';
import { placeOf } from '../formula/parse.ts';
import { DIRECTIONS, gradientRows as inheritedStops, HATCHES } from '../layout/fills.ts';
import { STEADY } from '../layout/sketch.ts';
import type { Cell, Row, VisioDocument } from '../model.ts';
import { colorCell } from '../resolve/colors.ts';
import { CUSTOM } from '../resolve/patterns.ts';
import type { SheetView } from '../resolve/sheets.ts';
import { isLocked, pickedIn, plain, putCell, viewAt, type Command, type Picked } from './context.ts';
import { setByHand } from './redirect.ts';

export interface LineEnds {                // the number of each in Visio's list, 0 for none and 4 for a plain arrow, and how large, 0 to 6
  readonly begin?: number;
  readonly beginSize?: number;
  readonly end?: number;
  readonly endSize?: number;
}
export interface Shadow { readonly dx: number; readonly dy: number; readonly blur?: number; readonly color: Color; readonly inside?: boolean } // points, down and to the right
export interface ShapeLook {
  readonly fill?: Fill;                    // but pictures
  readonly line?: Pick<Line, 'fill' | 'width' | 'dash' | 'cap' | 'compound'>;
  readonly ends?: LineEnds;
  readonly rounding?: number;              // radius of corners
  readonly shadow?: Shadow | null;
  readonly glow?: { readonly radius: number; readonly color: Color } | null;
  readonly softEdge?: number;
  readonly roughness?: number;             // as if drawn by hand: 0 with a ruler, 1 the usual, 2 wild
}

type Cells = Record<string, Cell>;
const INCH = 72, inches = (points: number): Cell => plain(points / INCH, 'PT'), number = (value: number): Cell => plain(value);

function color(cells: Cells, name: string, value: Color, through: string): void {
  const [, , , alpha] = resolveColor(value);
  setEntry(cells, name, colorCell(value));
  setEntry(cells, through, number(1 - alpha));
}

function gradientRows({ stops }: GradientFill): Readonly<Record<string, Row>> {
  return Object.fromEntries([...stops].sort((a, b) => a.at - b.at).map(({ at, color: one }, i) => { const cells: Cells = {}; color(cells, 'GradientStopColor', one, 'GradientStopColorTrans'); return [String(i), { cells: { ...cells, GradientStopPosition: number(at) } }]; }));
}

function gradientCells(cells: Cells, kind: 'Fill' | 'Line', { angle = 0, path, focus, rotateWithShape = true }: GradientFill): void {
  const nearest = path ? DIRECTIONS.map(([way, x, y], i) => ({ i, far: (way === (path === 'circle' ? 'circle' : 'rect') ? 0 : 9) + Math.hypot(x - (focus?.left ?? 0.5), y - (focus?.top ?? 0.5)) })).reduce((best, one) => (one.far < best.far - 1e-6 ? one : best)).i + 1 : 0;
  cells[`${kind}GradientEnabled`] = number(1);
  cells[`${kind}GradientDir`] = number(path === 'shape' ? 13 : nearest);
  cells[`${kind}GradientAngle`] = plain(((angle % 360 + 360) % 360) * Math.PI / 180, 'DEG');
  cells['RotateGradientWithShape'] = number(rotateWithShape ? 1 : 0);
}

function fillCells(fill: Fill): Cells {
  const cells: Cells = { FillGradientEnabled: number(0) };
  if (fill.type === 'none') cells['FillPattern'] = number(0);
  if (fill.type === 'solid') { cells['FillPattern'] = number(1); color(cells, 'FillForegnd', fill.color, 'FillForegndTrans'); }
  if (fill.type === 'pattern') {
    const at = HATCHES.indexOf(fill.preset);
    cells['FillPattern'] = number(at < 0 ? 2 : at + 2);
    color(cells, 'FillForegnd', fill.foreground, 'FillForegndTrans');
    color(cells, 'FillBkgnd', fill.background, 'FillBkgndTrans');
  }
  if (fill.type === 'gradient' && fill.stops.length) {
    cells['FillPattern'] = number(1);
    gradientCells(cells, 'Fill', fill);
    color(cells, 'FillForegnd', fill.stops.at(-1)!.color, 'FillForegndTrans'); // for programs that know no gradients
  }
  return cells;
}

export const DASHES: Readonly<Record<string, number>> = { solid: 1, dash: 2, dot: 3, dashDot: 4, dashDotDot: 5, sysDash: 9, sysDot: 10, sysDashDot: 11, sysDashDotDot: 12, lgDash: 16, lgDashDot: 18, lgDashDotDot: 19 };
const CAPS = { round: 0, flat: 1, square: 2 } as const, COMPOUNDS = { single: 0, double: 1, thickThin: 2, thinThick: 3, triple: 4 } as const;

function lineCells({ fill, width, dash, cap, compound }: NonNullable<ShapeLook['line']>): Cells {
  const cells: Cells = {};
  if (fill?.type === 'none') cells['LinePattern'] = number(0);
  if (fill?.type === 'solid') { color(cells, 'LineColor', fill.color, 'LineColorTrans'); cells['LineGradientEnabled'] = number(0); cells['LinePattern'] = number(1); }
  if (fill?.type === 'gradient') { cells['LinePattern'] = number(1); gradientCells(cells, 'Line', fill); }
  if (width !== undefined) cells['LineWeight'] = inches(width);
  if (typeof dash === 'string') cells['LinePattern'] = number(entryOf(DASHES, dash) ?? 2);
  if (cap) cells['LineCap'] = number(CAPS[cap]);
  if (compound) cells['CompoundType'] = number(COMPOUNDS[compound]);
  return cells;
}

export function lookCells({ fill, line, ends, rounding, shadow, glow, softEdge, roughness }: ShapeLook): Cells {
  const cells: Cells = { ...(fill && fillCells(fill)), ...(line && lineCells(line)) };
  for (const [key, name] of [['begin', 'BeginArrow'], ['beginSize', 'BeginArrowSize'], ['end', 'EndArrow'], ['endSize', 'EndArrowSize']] as const) if (ends?.[key] !== undefined) cells[name] = number(ends[key]);
  if (rounding !== undefined) cells['Rounding'] = inches(rounding);
  if (shadow === null) cells['ShdwPattern'] = number(0);
  if (shadow) {
    cells['ShdwPattern'] = number(1);
    color(cells, 'ShdwForegnd', shadow.color, 'ShdwForegndTrans');
    Object.assign(cells, { ShapeShdwType: number(shadow.inside ? 3 : 1), ShapeShdwOffsetX: inches(shadow.dx), ShapeShdwOffsetY: inches(-shadow.dy), ShapeShdwBlur: inches(shadow.blur ?? 0), ShapeShdwScaleFactor: number(1), ShapeShdwObliqueAngle: number(0), ShapeShdwShow: number(0) });
  }
  if (glow === null) cells['GlowSize'] = number(0);
  if (glow) { cells['GlowSize'] = inches(glow.radius); color(cells, 'GlowColor', glow.color, 'GlowColorTrans'); }
  if (softEdge !== undefined) cells['SoftEdgesSize'] = inches(softEdge);
  if (roughness !== undefined) Object.assign(cells, { SketchEnabled: number(roughness > 0 ? 1 : 0), SketchAmount: number(roughness * STEADY) });
  return cells;
}

export function putLook(draft: Draft<VisioDocument>, path: Path, view: SheetView, look: ShapeLook): void {
  const pattern = view.number('LinePattern', 1), isColorOnly = look.line?.fill?.type === 'solid' && look.line.dash === undefined && pattern !== 0; // its dashes stay, also when it has them from a theme, which may change
  const cells = lookCells(look);
  // The default condition requires a Geometry section, which a plain label can lack.
  if (look.shadow && view.type !== 'group' && !view.sections().some((name) => /^Geometry\d+$/.test(name))) cells['ShapeShdwShow'] = number(2);
  for (const [name, cell] of Object.entries(cells)) {
    // A custom line is identified by USE, never by its cached number alone.
    if (isColorOnly && name === 'LinePattern' && pattern === CUSTOM) continue;
    setByHand(draft, path, view, name, isColorOnly && name === 'LinePattern' ? number(pattern) : cell);
  }
  for (const [kind, fill] of [['Fill', look.fill], ['Line', look.line?.fill]] as const) if (fill?.type === 'gradient') putGradient(draft, path, view, kind, fill);
}

export function putGradient(draft: Draft<VisioDocument>, path: Path, view: SheetView, kind: 'Fill' | 'Line', fill: GradientFill): void {
  const section = `${kind}Gradient`, rows: Record<string, Row> = { ...gradientRows(fill) };
  for (const key of inheritedStops(view, kind).keys) if (!entryOf(rows, key)) setEntry(rows, key, { cells: {}, deleted: true });
  draft.set([...path, 'sections', section], { rows });
}

// What is in groups is painted with them.
export function* leavesOf(drawing: VisioDocument, picked: readonly Picked[]): Generator<Picked> {
  for (const one of picked) {
    yield one;
    for (const [i, shape] of (one.shape.shapes ?? []).entries()) { const path = [...one.path, 'shapes', i], view = viewAt(drawing, path); if (view?.shape) yield* leavesOf(drawing, [{ path, shape, view }]); }
  }
}

// Parts that are to stand out from the rest keep their look when their group is given one, unless they are picked themselves.
export const keepsLook = ({ path, view }: Picked, picked: readonly Picked[]): boolean => isLocked(view, 'FromGroupFormat') && !picked.some((one) => samePath(one.path, path));

export function* openLeaves(drawing: VisioDocument, picked: readonly Picked[]): Generator<Picked> {
  for (const one of leavesOf(drawing, picked)) if (!isLocked(one.view, 'Format') && !keepsLook(one, picked)) yield one;
}

export const setLook: Command<[look: ShapeLook]> = (drawing, selection, look) => {
  const draft = new Draft(drawing);
  for (const { path, view } of openLeaves(drawing, pickedIn(drawing, selection))) putLook(draft, path, view, look);
  return { ops: draft.ops, selection };
};

// Back to what the master and the styles say.
const LOOKS = /^(?:Line|Fill|Shdw|ShapeShdw|Glow|Reflection|SoftEdges|BeginArrow|EndArrow|Rounding|Compound|RotateGradient|QuickStyle(?!Type)|Bevel|Rotation|Perspective|DistanceFromGround|KeepTextFlat|Sketch)/;
export const clearLook: Command = (drawing, selection) => {
  const draft = new Draft(drawing);
  for (const { path, shape, view } of openLeaves(drawing, pickedIn(drawing, selection))) {
    for (const name of Object.keys(shape.cells)) if (LOOKS.test(name)) putCell(draft, path, placeOf(name), undefined);
    for (const section of ['FillGradient', 'LineGradient']) if (entryOf(shape.sections, section)) draft.set([...path, 'sections', section], undefined);
  }
  return { ops: draft.ops, selection };
};
