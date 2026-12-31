// A drawing as versions before 2013 know it: with the colors, lines and fonts that a theme gives said in every shape, with outlines
// whose places are lengths and not parts of the shape, and with shadings of two colors for gradients.
import { resolveColor, toHex, type Color } from '../../core/color.ts';
import type { GradientFill } from '../../core/drawing/model.ts';
import { entryOf, setEntries, setEntry } from '../../core/entries.ts';
import { colorOf } from '../formula/colors.ts';
import { evaluate } from '../formula/evaluate.ts';
import { placeOf, writtenCalls, type WrittenCell } from '../formula/parse.ts';
import { cellValue, FormulaError, textOf } from '../formula/value.ts';
import { emptyGradient, gradientOf } from '../layout/fills.ts';
import { INHERITED, NO_FORMULA, THEMED, type Cell, type Cells, type Contents, type Row, type Section, type Sheet, type VisioDocument, type VisioShape } from '../model.ts';
import { pictureClip } from '../resolve/geometry.ts';
import { matrixOnPage, sizeOf } from '../resolve/pages.ts';
import { CUSTOM, patternIn } from '../resolve/patterns.ts';
import { castsMembers, showsShadow } from '../resolve/shadows.ts';
import { pageSheets, Place, SheetView } from '../resolve/sheets.ts';
import { GROUPS, ROWS } from './names.ts';

const CELLS = GROUPS.filter(({ name }) => ['Line', 'Fill', 'TextBlock'].includes(name)).flatMap(({ cells }) => cells), LETTERS = ROWS.filter(({ section }) => section === 'Character' || section === 'Paragraph');
const WITH_USER = [...LETTERS, ...ROWS.filter(({ section }) => section === 'User')];

// What nothing before 2013 can show, by the cell that turns it on.
const LATER: Readonly<Record<string, string>> = { GlowSize: 'glows', SoftEdgesSize: 'soft edges', ReflectionSize: 'reflections', BevelTopType: 'bevels', BevelBottomType: 'bevels', RotationType: '3-D rotations', SketchEnabled: 'lines as if drawn by hand' };

export function plainer(drawing: VisioDocument, warn: (message: string) => void): VisioDocument {
  const lost = new Set<string>(), approximated = new Set<string>();
  const contentsOf = <C extends Contents>(contents: C): C => {
    const views = pageSheets(drawing, contents);
    const shapeOf = (shape: VisioShape): VisioShape => {
      const view = views.get(shape.id);
      if (!view) return shape;
      const said = explicit(shape, view, approximated), visible = showsShadow(view) && (view.type !== 'group' || !!view.number('DisplayMode', 2)), inner = visible && view.number('ShapeShdwType') === 3;
      // VDX has only offset and oblique shadows and no ShapeShdwShow. Preserve
      // the visible state explicitly, including on members of a shadowed group.
      let { cells } = said;
      if (view.is('ShdwPattern') && (!visible || inner)) cells = { ...cells, ShdwPattern: { value: 0 } };
      if (inner) lost.add('inner shadows');
      else if (visible && view.is('ShapeShdwType') && view.is('ShapeShdwBlur')) lost.add('shadow blurs');
      if (view.image && pictureClip(view, 72)) lost.add('custom picture clips');
      if (view.is('CompoundType') && view.number('LinePattern', 1)) approximated.add('compound lines with a single stroke');
      for (const [cell, name] of Object.entries(LATER)) if (view.number(cell) > 0) lost.add(name);
      if (visible && !inner && view.shapes.length && !castsMembers(view)) approximated.add('group-only shadows with a shadow of the whole group');
      const children = shape.shapes?.map(shapeOf);
      return { ...shape, cells, sections: outlines(view, said.sections), ...(children && { shapes: children }) };
    };
    return { ...contents, shapes: contents.shapes.map(shapeOf) };
  };
  const pages = drawing.pages.map(contentsOf), masters = drawing.masters.map(contentsOf), first = drawing.pages[0] && pageSheets(drawing, drawing.pages[0]);
  if (lost.size) warn(`Visio had no ${[...lost].join(', ')} before 2013: they are left out`);
  if (approximated.size) warn(`VDX approximates ${[...approximated].join(' and ')}`);
  return { ...drawing, pages, masters, styles: first ? drawing.styles.map((style) => ({ ...style, ...explicit(style, new SheetView(first, style)) })) : drawing.styles };
}

const MODERN = /\b(?:THEME(?:VAL|PROP)\s*\(|ISTHEMED\s*\(|QuickStyle\w+)/i;

// VDX has no DrawingML theme. Replace just the lookups inside formulas
// so a contrast function, condition or SETATREF still responds to edits.
function withoutTheme(cell: Cell, formula: string, scope: Place): Cell | undefined {
  const cells: WrittenCell[] = [], parsed = writtenCalls(formula, cells);
  if (!parsed) return undefined;
  const terms = [
    ...parsed.calls.filter(({ node }) => !node.sheet && (node.name === 'THEMEVAL' || node.name === 'THEMEPROP' || node.name === 'ISTHEMED')),
    ...cells.filter(({ node }) => !node.section && /^QuickStyle/i.test(node.cell)),
  ].sort((a, b) => b.end - a.end);
  let made = formula, until = formula.length;
  // Work backwards so that an outer lookup also replaces any lookups
  // in its default argument and offsets into the original stay valid.
  for (const { node, from, end } of terms) {
    if (end > until) continue;
    if (node === parsed.root) return { ...cell, formula: NO_FORMULA };
    try {
      const value = evaluate(node, scope);
      const literal = typeof value !== 'string' ? textOf(value) : /^#[0-9a-f]{6}$/i.test(value)
        ? `RGB(${colorOf(value, scope).join(',')})` : `"${value.replaceAll('"', '""')}"`;
      made = made.slice(0, from) + literal + made.slice(end);
      until = from;
    } catch (error) {
      if (!(error instanceof FormulaError)) throw error;
    }
  }
  return made !== formula ? { ...cell, formula: made } : undefined;
}

// Every cell that goes by the theme, in the sheet itself or in what it comes from, with what that says.
function explicit(sheet: Sheet, view: SheetView, approximated?: Set<string>): Pick<Sheet, 'cells' | 'sections'> {
  const modern = !!view.page.common.drawing.themeParts?.length;
  const said = (name: string, section?: string, row?: string): Cell | undefined => {
    const place = placeOf(name, section, row), found = view.find(place);
    if (!found) return undefined;
    const { cell, formula } = found;
    if (modern && found.own && cell.value !== undefined && cell.value !== THEMED && formula && MODERN.test(formula)) {
      // Sheet numbers in a master's formula belong to the master.
      if (cell.formula !== formula && formula.includes('!')) return { ...cell, formula: NO_FORMULA };
      return withoutTheme(cell, formula, new Place(view, place, found.level));
    }
    // A style can rely on THEMEVAL() with no V attribute. Resolve it on the actual shape, where
    // connector arrowheads, colors and line weights depend on that shape's quick style.
    if (cell.value !== THEMED && !((cell.value === undefined || !found.own) && formula && /\bTHEME(?:VAL|PROP)?\s*\(/i.test(formula))) return undefined;
    const value = view.value(place);
    return value === undefined ? undefined : { value: value === THEMED ? 0 : cellValue(value, cell.unit), ...(cell.unit !== undefined && { unit: cell.unit }) };
  };
  const cells: Record<string, Cell> = { ...sheet.cells }, sections: Record<string, Section> = { ...sheet.sections };
  for (const name of CELLS) { const cell = said(name); if (cell) setEntry(cells, name, cell); }
  if (cells['ShapeShdwType'] && view.number('ShapeShdwType') === 3) {
    cells['ShapeShdwType'] = { value: 0 };
    cells['ShdwPattern'] = { value: 0 };
  }
  const empty = emptyGradient(view);
  if (empty) {
    cells['FillPattern'] = { value: 0 };
    cells['LinePattern'] = { value: 0 };
  } else setEntries(cells, shading(view, approximated));
  if (view.is('LineGradientEnabled') && view.number('LinePattern', 1) && !empty) {
    const line = gradientOf(view, 'Line');
    if (line) {
      setEntries(cells, plainLine(line.stops));
      if (line.stops.length > 1) approximated?.add('gradient lines with a single color');
    } else cells['LinePattern'] = { value: 0 };
  }
  for (const { section, cells: names } of modern ? WITH_USER : LETTERS) {
    const keys = section === 'User' ? Object.keys(sheet.sections['User']?.rows ?? {}) : new Set(['0', ...view.rows(section)]);
    let updated: Record<string, Row> | undefined;
    for (const row of keys) {
      const own = names.flatMap((name) => { const cell = said(name, section, row); return cell ? [[name, cell] as const] : []; });
      if (!own.length) continue;
      updated ??= { ...entryOf(sections, section)?.rows };
      const before = entryOf(updated, row);
      setEntry(updated, row, { ...before, cells: { ...before?.cells, ...Object.fromEntries(own) } });
    }
    if (updated) setEntry(sections, section, { ...entryOf(sections, section), rows: updated });
  }
  return { cells, sections };
}

// VDX has sixteen shadings. Keep the corner or centre of a path gradient and use a
// returning shading (26 or 29) when a linear gradient has the same color at both ends.
const WAYS = [25, 28, 27, 30] as const; // right, down, left, up
function shading(view: SheetView, approximated?: Set<string>): Cells | undefined {
  const pattern = view.number('FillPattern');
  if (!view.is('FillGradientEnabled') || (!view.shape && pattern >= 25)) return undefined;
  // A live USE fill takes precedence even when the gradient switch is
  // on. Replacing it with a shading here would detach the pattern master.
  if (pattern === CUSTOM) {
    const formula = view.find(placeOf('FillPattern'))?.formula;
    if (formula && patternIn(view.page.common.drawing.masters, 'FillPattern', formula)) return undefined;
  }
  const fill = gradientOf(view, 'Fill');
  if (!fill?.stops.length) return { FillPattern: { value: 0 } };
  const color = (one: Color) => { const rgba = resolveColor(one); return { value: '#' + toHex(rgba).toLowerCase(), clear: 1 - rgba[3] }; };
  const first = color(fill.stops[0]!.color), last = color(fill.stops.at(-1)!.color);
  // Classic shadings turn with the shape. Use the transpose of the
  // orthogonal page transform for both the angle and the focus, including
  // mirrored groups where undoing the angle alone reverses the colors.
  const upright = view.shape && fill.rotateWithShape === false && matrixOnPage(view, sizeOf(view.page.common.drawing, view.page.contents));
  let front = first, back = last, number: number, rounded = false;
  if (fill.stops.length === 1) number = 1;
  else if (fill.path) {
    const x = (fill.focus?.left ?? 0.5) - 0.5, y = (fill.focus?.top ?? 0.5) - 0.5;
    const left = upright ? upright[0] * x + upright[1] * y : x, top = upright ? upright[2] * x + upright[3] * y : y;
    const middle = Math.abs(left) < 1e-6 || Math.abs(top) < 1e-6;
    rounded = fill.path === 'shape' || Math.abs(Math.abs(left) - Math.abs(top)) > 1e-6;
    const corner = middle ? 4 : (left > 0 ? 1 : 0) + (top > 0 ? 2 : 0);
    number = (fill.path === 'circle' ? 36 : 31) + corner;
    if (fill.path === 'circle') approximated?.add('radial gradients with elliptical shadings');
  } else {
    let angle = fill.angle ?? 0;
    if (upright) {
      const x = Math.cos(angle * Math.PI / 180), y = Math.sin(angle * Math.PI / 180);
      angle = Math.atan2(upright[2] * x + upright[3] * y, upright[0] * x + upright[1] * y) * 180 / Math.PI;
    }
    const quarter = Math.round(angle / 90), turn = quarter & 3;
    rounded = Math.abs(angle - quarter * 90) > 1e-6;
    number = WAYS[turn]!;
    if (first.value === last.value && first.clear === last.clear && fill.stops.length > 2) {
      const middle = fill.stops.reduce((near, stop) => Math.abs(stop.at - 0.5) < Math.abs(near.at - 0.5) ? stop : near);
      front = color(middle.color);
      back = first;
      number = turn & 1 ? 29 : 26;
    }
  }
  // The returning shadings mix color values where a gradient mixes light, so
  // their tints between the colors differ even with the same three stops.
  const returning = number === 26 || number === 29, plain = front.value === back.value && front.clear === back.clear;
  if (fill.stops.length > 1 && (rounded || fill.stops[0]!.at !== 0 || fill.stops.at(-1)!.at !== 1 ||
    (returning ? !plain || fill.stops.length !== 3 : fill.stops.length !== 2))) approximated?.add('gradient fills with two-color shadings');
  return {
    FillPattern: { value: number }, FillForegnd: { value: front.value }, FillBkgnd: { value: back.value },
    FillForegndTrans: { value: front.clear }, FillBkgndTrans: { value: back.clear },
  };
}

// A legacy line has one color. Each stop contributes half the distance to
// its neighbors, plus any flat run at the ends. Transparent ink adds no hue.
function plainLine(stops: GradientFill['stops']): Cells {
  let r = 0, g = 0, b = 0, alpha = 0, left = 0;
  for (const [i, stop] of stops.entries()) {
    const next = stops[i + 1], right = next ? Math.min(1, Math.max(0, (stop.at + next.at) / 2)) : 1;
    const [red, green, blue, opacity] = resolveColor(stop.color), weight = opacity * (right - left);
    r += red * weight; g += green * weight; b += blue * weight; alpha += weight;
    left = right;
  }
  const value = alpha ? '#' + toHex([r / alpha, g / alpha, b / alpha, 1]).toLowerCase() : '#000000';
  return { LineColor: { value }, LineColorTrans: { value: Math.max(0, 1 - alpha) } };
}

// ---- outlines ----

// A relative row in VSDX holds fractions. In VDX its cells hold distances. A reference to
// another such cell will therefore already be scaled, including the last point of a closed path.
const POINTS = /(?<!\d)"(?:[^"]|"")*"|(?<!\d)'(?:[^']|'')*'|(?<![!\p{L}\p{M}\p{N}_.])Geometry(\d+)\.([XYAB])(?:(\d+)|\[(\d+)\])(?![\p{L}\p{M}\p{N}_.])/giu;
type Axis = 'Width' | 'Height';
function distance(formula: string, of: Axis, view: SheetView): string {
  if (!/Geometry\d+\./i.test(formula)) return of + '*(' + formula + ')';
  let absolute = false;
  const changed = formula.replace(POINTS, (text: string, section?: string, cell?: string, row?: string, index?: string) => {
    if (!section) return text;
    const type = view.rowType('Geometry' + section, row ?? index!);
    if (!type?.startsWith('Rel') || (/[AB]/i.test(cell!) && type !== 'RelEllipticalArcTo')) return text;
    const axis = /[XA]/i.test(cell!) ? 'Width' : 'Height';
    if (axis === of && text === formula) { absolute = true; return text; }
    return '(' + text + '/' + axis + ')';
  });
  return absolute ? changed : of + '*(' + changed + ')';
}

function part(cell: Cell | undefined, of: Axis, view: SheetView, own: boolean): Cell {
  const { value = 0, formula } = cell ?? {};
  const scaled = !own || formula === INHERITED ? INHERITED : !formula || formula === NO_FORMULA ? of + '*' + String(value) : distance(formula, of, view);
  return { value: Number((Number(value) * view.number(of)).toPrecision(15)), formula: scaled };
}

const isOutline = (name: string): boolean => /^Geometry\d+$/.test(name);
const sheetSize = (sheet: Sheet | undefined): string => ['Width', 'Height'].map((name) => entryOf(sheet?.cells, name)?.value).join(' ');

function outlines(view: SheetView, sections: Sheet['sections']): Sheet['sections'] {
  const result: Record<string, Section> = { ...sections }, resized = view.levels.length > 1 && [view.number('Width'), view.number('Height')].join(' ') !== sheetSize(view.levels[1]);
  for (const name of view.sections().filter(isOutline)) {
    const own = entryOf(sections, name), rows: Record<string, Row> = { ...own?.rows };
    let changed = false;
    for (const key of view.rows(name)) {
      const type = view.rowType(name, key) ?? '', isOwn = entryOf(own?.rows, key) !== undefined;
      if (!type.startsWith('Rel') || !(isOwn || resized)) continue; // what is as large as in the master is the same there
      setEntry(rows, key, plainRow(type, (cell) => view.find(placeOf(cell, name, key))?.cell, view, isOwn));
      changed = true;
    }
    if (changed) setEntry(result, name, { ...own, rows });
  }
  return result;
}

function plainRow(type: string, at: (cell: string) => Cell | undefined, view: SheetView, own: boolean): Row {
  const across = (name: string): Cell => part(at(name), 'Width', view, own), up = (name: string): Cell => part(at(name), 'Height', view, own), spot = { X: across('X'), Y: up('Y') };
  const spline = (degree: number, ...points: readonly (readonly [string, string])[]): Row => ({ type: 'NURBSTo', cells: {
    ...spot, A: { value: 0 }, B: { value: 1 }, C: { value: 0 }, D: { value: 1 },
    E: { value: `NURBS(1, ${degree}, 0, 0, ${points.map(([x, y]) => `${at(x)?.value ?? 0},${at(y)?.value ?? 0},0,1`).join(', ')})`, unit: 'NURBS' }, // parts of the shape here as well
  } });
  switch (type) {
    case 'RelCubBezTo': return spline(3, ['A', 'B'], ['C', 'D']);
    case 'RelQuadBezTo': return spline(2, ['A', 'B']);
    case 'RelEllipticalArcTo': return { type: 'EllipticalArcTo', cells: { ...spot, A: across('A'), B: up('B'), C: at('C') ?? { value: 0 }, D: at('D') ?? { value: 1 } } };
    default: return { type: type.slice(3), cells: spot };
  }
}
