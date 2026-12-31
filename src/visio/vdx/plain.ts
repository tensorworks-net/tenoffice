// A drawing as versions before 2013 know it: with the colors, lines and fonts that a theme gives said in every shape, with outlines
// whose places are lengths and not parts of the shape, and with shadings of two colors for gradients.
import { resolveColor, toHex, type Color } from '../../core/color.ts';
import { entryOf, setEntries, setEntry } from '../../core/entries.ts';
import { placeOf } from '../formula/parse.ts';
import { cellValue } from '../formula/value.ts';
import { gradientOf } from '../layout/fills.ts';
import { INHERITED, NO_FORMULA, THEMED, type Cell, type Cells, type Contents, type Row, type Section, type Sheet, type VisioDocument, type VisioShape } from '../model.ts';
import { sharedShadow, showsShadow } from '../resolve/shadows.ts';
import { pageSheets, SheetView } from '../resolve/sheets.ts';
import { GROUPS, ROWS } from './names.ts';

const CELLS = GROUPS.filter(({ name }) => ['Line', 'Fill', 'TextBlock'].includes(name)).flatMap(({ cells }) => cells), LETTERS = ROWS.filter(({ section }) => section === 'Character' || section === 'Paragraph');

// What nothing before 2013 can show, by the cell that turns it on.
const LATER: Readonly<Record<string, string>> = { GlowSize: 'glows', SoftEdgesSize: 'soft edges', ReflectionSize: 'reflections', BevelTopType: 'bevels', BevelBottomType: 'bevels', SketchEnabled: 'lines as if drawn by hand' };

export function plainer(drawing: VisioDocument, warn: (message: string) => void): VisioDocument {
  const lost = new Set<string>();
  const contentsOf = <C extends Contents>(contents: C): C => {
    const views = pageSheets(drawing, contents);
    const shapeOf = (shape: VisioShape, suppressed: boolean): VisioShape => {
      const view = views.get(shape.id);
      if (!view) return shape;
      const said = explicit(shape, view), visible = !suppressed && showsShadow(view), inner = visible && view.number('ShapeShdwType') === 3;
      // VDX has only offset and oblique shadows and no ShapeShdwShow. Preserve
      // the visible state explicitly, including on members of a shadowed group.
      let { cells } = said;
      if (view.is('ShdwPattern') && (!visible || inner)) cells = { ...cells, ShdwPattern: { value: 0 } };
      if (inner) lost.add('inner shadows');
      else if (visible && view.is('ShapeShdwBlur')) lost.add('shadow blurs');
      for (const [cell, name] of Object.entries(LATER)) if (view.number(cell) > 0) lost.add(name);
      const children = shape.shapes?.map((child) => shapeOf(child, suppressed || sharedShadow(view, visible)));
      return { ...shape, cells, sections: outlines(view, said.sections), ...(children && { shapes: children }) };
    };
    return { ...contents, shapes: contents.shapes.map((shape) => shapeOf(shape, false)) };
  };
  const pages = drawing.pages.map(contentsOf), masters = drawing.masters.map(contentsOf), first = drawing.pages[0] && pageSheets(drawing, drawing.pages[0]);
  if (lost.size) warn(`Visio had no ${[...lost].join(', ')} before 2013: they are left out`);
  return { ...drawing, pages, masters, styles: first ? drawing.styles.map((style) => ({ ...style, ...explicit(style, new SheetView(first, style)) })) : drawing.styles };
}

// Every cell that goes by the theme, in the sheet itself or in what it comes from, with what that says.
function explicit(sheet: Sheet, view: SheetView): Pick<Sheet, 'cells' | 'sections'> {
  const said = (name: string, section?: string, row?: string): Cell | undefined => {
    const place = placeOf(name, section, row), found = view.find(place);
    if (!found) return undefined;
    const { cell, formula } = found;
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
  setEntries(cells, shading(view));
  for (const { section, cells: names } of LETTERS) {
    for (const row of new Set(['0', ...view.rows(section)])) {
      const own = names.flatMap((name) => { const cell = said(name, section, row); return cell ? [[name, cell] as const] : []; });
      if (!own.length) continue;
      const { rows = {}, ...rest } = entryOf(sections, section) ?? {}, before = entryOf(rows, row);
      setEntry(sections, section, { ...rest, rows: { ...rows, [row]: { ...before, cells: { ...before?.cells, ...Object.fromEntries(own) } } } });
    }
  }
  return { cells, sections };
}

// VDX has sixteen shadings. Keep the corner or centre of a path gradient and use a
// returning shading (26 or 29) when a linear gradient has the same color at both ends.
const WAYS = [25, 28, 27, 30] as const; // right, down, left, up
function shading(view: SheetView): Cells | undefined {
  const pattern = view.number('FillPattern');
  if (!pattern || (!view.shape && pattern >= 25)) return undefined;
  const fill = gradientOf(view, 'Fill');
  if (!fill?.stops.length) return undefined;
  const color = (one: Color) => { const rgba = resolveColor(one); return { value: '#' + toHex(rgba).toLowerCase(), clear: 1 - rgba[3] }; };
  const first = color(fill.stops[0]!.color), last = color(fill.stops.at(-1)!.color);
  let front = first, back = last, number: number;
  if (fill.stops.length === 1) number = 1;
  else if (fill.path) {
    const { left = 0.5, top = 0.5 } = fill.focus ?? {};
    const corner = left === 0.5 || top === 0.5 ? 4 : (left > 0.5 ? 1 : 0) + (top > 0.5 ? 2 : 0);
    number = (fill.path === 'circle' ? 36 : 31) + corner;
  } else {
    const turn = Math.round((fill.angle ?? 0) / 90) & 3;
    number = WAYS[turn]!;
    if (first.value === last.value && first.clear === last.clear && fill.stops.length > 2) {
      const middle = fill.stops.reduce((near, stop) => Math.abs(stop.at - 0.5) < Math.abs(near.at - 0.5) ? stop : near);
      front = color(middle.color);
      back = first;
      number = turn & 1 ? 29 : 26;
    }
  }
  return {
    FillPattern: { value: number }, FillForegnd: { value: front.value }, FillBkgnd: { value: back.value },
    FillForegndTrans: { value: front.clear }, FillBkgndTrans: { value: back.clear },
  };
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
const sizeOf = (sheet: Sheet | undefined): string => ['Width', 'Height'].map((name) => entryOf(sheet?.cells, name)?.value).join(' ');

function outlines(view: SheetView, sections: Sheet['sections']): Sheet['sections'] {
  const result: Record<string, Section> = { ...sections }, resized = view.levels.length > 1 && [view.number('Width'), view.number('Height')].join(' ') !== sizeOf(view.levels[1]);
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
