// Makes stencils of the short descriptions that their modules have: each shape becomes a master, with all the cells that
// Visio has for such a thing. Sizes and places are points from the top left, as everywhere outside of cells.
import { entryOf } from '../../core/entries.ts';
import { isParagraph, type Inline, type RichText } from '../../core/text/text.ts';
import { blankDrawing, CONNECTOR_STYLE, NORMAL_STYLE, pageSheet } from '../blank.ts';
import { newLine } from '../edit/make.ts';
import { formatValue } from '../formula/format.ts';
import { placeOf } from '../formula/parse.ts';
import { cellValue } from '../formula/value.ts';
import type { Cell, Cells, Master, Row, Section, Sheet, VisioDocument, VisioField, VisioShape } from '../model.ts';
import { pageSheets, type SheetView } from '../resolve/sheets.ts';
import { painted, type Look, type Paint, type Standing } from './look.ts';
import { geometryOf, Grid, short, spotsOf, stretched, type Pin, type Place } from './outline.ts';
import { partsOn, strokesWithin } from './stands.ts';

export type { Look, Paint, Pin };
export type Size = readonly [width: number, height: number];
export type Box = readonly [x: number, y: number, width: number, height: number];
export type Sides = readonly [left: number, top: number, right: number, bottom: number];
export type Given = Readonly<Record<string, number | string>>; // of cells: a text that begins with '=' is a formula

// An outline, as outline.ts reads it. One that is pinned stays as large as it is and where it is held; `show`: only while that is so.
export interface Piece { readonly path: string; readonly pin?: Pin; readonly show?: string }
export type Draw = string | Piece | readonly (string | Piece)[];
export const pin = (at: Pin, path: string, show?: string): Piece => ({ path, pin: at, ...(show !== undefined && { show }) });
export const when = (show: string, path: string): Piece => ({ path, show });

interface Common extends Look {
  readonly draw?: Draw;
  readonly keep?: Sides;                   // what stays as wide and as high as it is when the shape is made larger
  readonly label?: string;                 // the text that it comes with. A line behind '#' is bold, and '{=Prop.Name}' a field: what that comes to
  readonly at?: Box | 'below';             // where text goes. Absent: the whole shape
  readonly turned?: boolean;               // text goes up
  readonly size?: number;                  // of letters
  readonly bold?: boolean;
  readonly italic?: boolean;
  readonly underlined?: boolean;
  readonly align?: 'left' | 'center' | 'right';
  readonly anchor?: 'top' | 'middle' | 'bottom';
  readonly inset?: number;                 // of text, on all sides
  readonly cells?: Given;
  readonly user?: Given;
}
export interface Part extends Common {
  readonly box?: Box;                      // absent: all of the shape, and its places are those of the shape
  readonly pin?: Pin;                      // the box stays as large as it is
  readonly show?: string;                  // a formula: whether it is seen, with its text
}
export interface Extras extends Common {
  readonly points?: string;                // where lines hold on to it, 'x y,x y'. Absent: the middles of the four sides
  readonly parts?: readonly Part[];        // makes it a group, from the back to the front, on its own outline if that is filled
  readonly front?: boolean;                // but the outline is in front of them
  readonly data?: Readonly<Record<string, number | string | readonly [value: string, choices: string]>>; // DATE for a day
  readonly choose?: string;                // which of the data are chosen by a right click as well
  readonly toggle?: Readonly<Record<string, string>>; // what a right click turns on and off: the row of `user` or data by what the menu says
  readonly controls?: Readonly<Record<string, readonly [x: number | string, y: number | string, tip: string]>>; // where the handles are: formulas, or places as in outlines
  readonly square?: boolean;               // it keeps its proportions
  readonly margin?: Sides;                 // room around it on its own page, for what stands out
}
export interface Shape extends Extras { readonly name: string; readonly words: string; readonly of: Size; readonly line?: Look['line']; readonly route?: Route | 'line' }
type Route = 'corners' | 'straight' | 'curved';

export const DATE = '@date', PILL: Extras = { cells: { Rounding: '=MIN(Width,Height)*0.5' } };
export const solid = (draw: Draw, more: Part = {}): Part => ({ fill: 'line', line: 'none', draw, ...more }); // in the color of the lines
export const lines = (draw: Draw, more: Part = {}): Part => ({ fill: 'none', draw, ...more });
export const shape = (name: string, words: string, of: Size, draw: Draw, more: Extras = {}): Shape => ({ name, words, of, draw, ...more });
export const group = (name: string, words: string, of: Size, parts: readonly Part[], more: Extras = {}): Shape => ({ name, words, of, parts, ...more });
// Something small that stands for a thing: it keeps its proportions, and its name goes below.
export const icon = (name: string, words: string, of: Size, parts: Draw | readonly Part[], more: Extras = {}): Shape =>
  ({ name, words, of, square: true, at: 'below', ...(Array.isArray(parts) && typeof parts[0] === 'object' && !('path' in parts[0]) ? { parts: parts as readonly Part[] } : { draw: parts as Draw }), ...more });
// A line that finds its way between shapes, and one with two ends that is drawn like a shape, along its length.
export const connector = (name: string, words: string, more: Extras = {}, route: Route = 'corners', of: Size = [72, 48]): Shape => ({ name, words, of, route, fill: 'none', ...more });
export const span = (name: string, words: string, of: Size, draw: Draw, more: Extras = {}): Shape => ({ name, words, of, draw, route: 'line', ...more });

// ---- cells ----

const cell = (given: number | string): Cell => (typeof given === 'number' ? { value: given } : given.startsWith('=') ? { value: 0, formula: given.slice(1) } : given.startsWith('#') ? { value: given } : { value: given, unit: 'STR' });
const cellsOf = (given: Given): Cells => Object.fromEntries(Object.entries(given).map(([name, one]) => [name, cell(one)]));
const formula = (text: string): Cell => ({ value: 0, formula: text });
const numbered = (rows: readonly Row[]): Section => ({ rows: Object.fromEntries(rows.map((row, i) => [String(i), row])) });
const named = (rows: Readonly<Record<string, Given>>): Section => ({ rows: Object.fromEntries(Object.entries(rows).map(([name, given]) => [name, { cells: cellsOf(given) }])) });

const ALIGN = { left: 0, center: 1, right: 2 } as const, ANCHOR = { top: 0, middle: 1, bottom: 2 } as const, QUARTER = Math.PI / 2;

function textCells({ at: given, turned, inset, anchor }: Common, [width, height]: Size, grid: Grid): Record<string, Cell> {
  const cells: Record<string, Cell> = {};
  if (inset !== undefined) for (const side of ['Left', 'Right', 'Top', 'Bottom']) cells[`${side}Margin`] = { value: inset / 72, unit: 'PT' };
  if (anchor) cells['VerticalAlign'] = { value: ANCHOR[anchor] };
  const at = given ?? [0, 0, width, height];
  const middle = { TxtLocPinX: formula('TxtWidth*0.5'), TxtLocPinY: formula('TxtHeight*0.5') };
  if (at === 'below') return { ...cells, TxtPinX: formula('Width*0.5'), TxtPinY: { value: 0 }, TxtWidth: formula('Width*2.5'), TxtHeight: formula('Height*0.5'), ...middle, TxtLocPinY: formula('TxtHeight'), TxtAngle: { value: 0 }, VerticalAlign: { value: 0 } };
  const [x, y, w, h] = at, between = (a: Place, b: Place): Place => ({ part: b.part - a.part, points: b.points - a.points }), left = grid.x(x), right = grid.x(x + w), top = grid.up(y), bottom = grid.up(y + h), mean = (a: Place, b: Place): Place => ({ part: (a.part + b.part) / 2, points: (a.points + b.points) / 2 });
  if (!turned && x === 0 && y === 0 && w === width && h === height) return cells;
  const across = formula(grid.length('Width', between(left, right))), along = formula(grid.length('Height', between(bottom, top)));
  return { ...cells, TxtPinX: formula(grid.length('Width', mean(left, right))), TxtPinY: formula(grid.length('Height', mean(top, bottom))), TxtWidth: turned ? along : across, TxtHeight: turned ? across : along, ...middle, TxtAngle: turned ? { value: QUARTER, unit: 'DEG' } : { value: 0 } };
}

function letters({ size, bold, italic, underlined, align }: Common, color: Cell): Record<string, Section> {
  const style = (bold ? 1 : 0) | (italic ? 2 : 0) | (underlined ? 4 : 0);
  return {
    Character: numbered([{ cells: { Color: color, ...(style && { Style: { value: style } }), ...(size !== undefined && { Size: { value: size / 72, unit: 'PT' } }) } }]),
    ...(align && { Paragraph: numbered([{ cells: { HorzAlign: { value: ALIGN[align] } } }]) }),
  };
}

const piecesOf = (draw: Draw = []): readonly Piece[] => ([draw].flat() as readonly (string | Piece)[]).map((one) => (typeof one === 'string' ? { path: one } : one));

function sheetOf(one: Common, size: Size, grid: Grid, standing: Standing, show?: string): { readonly cells: Record<string, Cell>; readonly sections: Record<string, Section> } {
  const look = painted(one, standing), both = (own?: string): string | undefined => (show && own ? `AND(${show},${own})` : own ?? show);
  const geometries = piecesOf(one.draw).map(({ path, pin: at, show: own }) => geometryOf(path, at ? grid.pinned(at) : grid, both(own)));
  return {
    cells: { ...look.cells, ...textCells(one, size, grid), ...(show && { HideText: formula(`NOT(${show})`) }), ...cellsOf(one.cells ?? {}) },
    sections: { ...Object.fromEntries(geometries.map((geometry, i) => [`Geometry${i + 1}`, geometry])), ...letters(one, look.text) },
  };
}

// ---- shapes ----

const NONE: Sides = [0, 0, 0, 0];
const styled = (style: string): Pick<VisioShape, 'lineStyle' | 'fillStyle' | 'textStyle'> => ({ lineStyle: style, fillStyle: style, textStyle: style });
const FIELD = /\{=([^{}|]+)(?:\|([^{}]*))?\}/;
// Text with its fields, which have a row each in the section 'Field'.
function labelled({ label }: Common): { readonly text?: RichText; readonly fields?: Section } {
  if (label === undefined) return {};
  const fields: Row[] = [];
  const blocks = label.split('\n').map((line) => {
    const props = line.startsWith('#') ? { bold: true } : {}, content = (props.bold ? line.slice(1) : line).split(/(\{=[^{}]*\})/).filter(Boolean).map((piece): Inline => {
      const [, from, format = '@'] = FIELD.exec(piece) ?? [];
      if (from === undefined) return { text: piece, props };
      fields.push({ cells: { Value: formula(from), Format: { value: format, unit: 'STR' }, ...Object.fromEntries('Type UICat UICod UIFmt Calendar'.split(' ').map((name) => [name, { value: 0 }])) } });
      const embed: VisioField = { type: 'field', field: String(fields.length - 1), text: '' };
      return { embed, props };
    });
    return { type: 'paragraph' as const, props: {}, content };
  });
  return { text: { blocks }, ...(fields.length && { fields: numbered(fields) }) };
}
// Of a shape: the text itself, and its fields beside the other sections.
const withText = (shape: VisioShape, one: Common): VisioShape => { const { text, fields } = labelled(one); return { ...shape, ...(text && { text }), ...(fields && { sections: { ...shape.sections, Field: fields } }) }; };
const MIDDLE = { LocPinX: formula('Width*0.5'), LocPinY: formula('Height*0.5'), Angle: { value: 0 }, FlipX: { value: 0 }, FlipY: { value: 0 }, ResizeMode: { value: 0 } };

function partOf(part: Part, id: number, whole: Size, outer: Grid, standing: Standing): VisioShape {
  const { box, pin: at, show, keep = NONE } = part, around = at ? outer.pinned(at) : outer;
  let place: Record<string, Cell> = { PinX: formula('Sheet.1!Width*0.5'), PinY: formula('Sheet.1!Height*0.5'), Width: formula('Sheet.1!Width*1'), Height: formula('Sheet.1!Height*1') }, size = whole, grid = around;
  if (box) {
    const [x, y, w, h] = box, left = around.x(x), right = around.x(x + w), top = around.up(y), bottom = around.up(y + h), of = (side: 'Width' | 'Height', where: Place): Cell => formula(around.length(side, where, `Sheet.1!${side}`));
    const mean = (a: Place, b: Place): Place => ({ part: (a.part + b.part) / 2, points: (a.points + b.points) / 2 }), less = (a: Place, b: Place): Place => ({ part: a.part - b.part, points: a.points - b.points });
    place = { PinX: of('Width', mean(left, right)), PinY: of('Height', mean(top, bottom)), Width: of('Width', less(right, left)), Height: of('Height', less(top, bottom)) };
    size = [w, h];
    grid = new Grid(size, outer.units, stretched(w, keep[0], keep[2]), stretched(h, keep[1], keep[3]));
  }
  const { cells, sections } = sheetOf(part, size, grid, { ...standing, isPart: true }, show);
  return withText({ id: String(id), type: 'shape', ...styled(NORMAL_STYLE), cells: { ...place, ...MIDDLE, ...cells }, sections: { ...sections, ...(part.user && { User: named(Object.fromEntries(Object.entries(part.user).map(([key, value]) => [key, { Value: value }]))) }) } }, part);
}

const pointRows = (points: string, grid: Grid): Section => numbered(spotsOf(points).map(([x, y]) => ({ type: 'Connection', cells: {
  X: formula(typeof x === 'string' ? x : grid.length('Width', grid.x(x))), Y: formula(typeof y === 'string' ? y : grid.length('Height', grid.up(y))), DirX: { value: 0 }, DirY: { value: 0 }, Type: { value: 0 }, AutoGen: { value: 0 },
} })));

const words = (key: string): string => key.replace(/(?<=[a-z])[A-Z]/g, (letter) => ` ${letter.toLowerCase()}`);
const dataRow = (key: string, given: number | string | readonly [string, string]): Given => ({
  Label: words(key), Type: typeof given === 'number' ? 2 : given === DATE ? 5 : typeof given === 'string' ? 0 : 1, ...(typeof given === 'object' && { Format: given[1] }), Value: typeof given === 'object' ? given[0] : given === DATE ? '' : given,
});

// What a right click offers. Visio runs the formula of the row that is chosen.
function actionRows({ choose = '', toggle = {}, data = {} }: Extras): Readonly<Record<string, Given>> {
  const chosen = choose.split(',').filter(Boolean).flatMap((key) => (entryOf(data, key) as readonly [string, string])[1].split(';').map((one, i): [string, Given] => [`${key}${i + 1}`, {
    Menu: one || 'None', Action: `=SETF(GetRef(Prop.${key}),"INDEX(${i},Prop.${key}.Format)")`, Checked: `=STRSAME(Prop.${key},"${one}")`, BeginGroup: i ? 0 : 1,
  }]));
  const turned = Object.entries(toggle).map(([menu, key], i): [string, Given] => [`Toggle${i + 1}`, { Menu: menu, Action: `=SETF(GetRef(${key}),NOT(${key}))`, Checked: `=${key}` }]);
  return Object.fromEntries([...turned, ...chosen]);
}

function ownRows(one: Shape, grid: Grid, scale: number | undefined): Record<string, Section> {
  const { room: { Width, Height, isUsed }, inch } = grid.units, { data, controls, user = {} } = one, needs = [Width && `Width/${short(Width / inch)}`, Height && `Height/${short(Height / inch)}`].filter(Boolean);
  // Lengths that stay do so on paper, whatever the scale of the page is; a thing of its own size has them as they are, unless
  // it comes to a page of a very different scale as a picture of itself. And they are less where there is no room for them
  const ofPage = 'ThePage!DrawingScale/ThePage!PageScale', fix = isUsed ? { Fix: `=MIN(${[scale ? `IF(${ofPage}*8>${scale},1,${ofPage}/${scale})` : ofPage, ...needs].join(',')})` } : {}, all = { ...fix, ...user }, actions = actionRows(one);
  return {
    ...(Object.keys(all).length && { User: named(Object.fromEntries(Object.entries(all).map(([key, value]) => [key, { Value: value }]))) }),
    ...(data && { Property: named(Object.fromEntries(Object.entries(data).map(([key, value]) => [key, dataRow(key, value)]))) }),
    ...(Object.keys(actions).length && { Actions: named(actions) }),
    ...(controls && { Control: named(Object.fromEntries(Object.entries(controls).map(([key, [x, y, tip]]) => [key, { X: typeof x === 'string' ? `=${x}` : short(x / inch), Y: typeof y === 'string' ? `=${y}` : short((one.of[1] - y) / inch), XDyn: `=Controls.${key}`, YDyn: `=Controls.${key}.Y`, XCon: 0, YCon: 0, CanGlue: 0, Prompt: tip }]))) }),
  };
}


// Libraries of symbols that mean something else with round corners, or are drawn exactly, have those that they were drawn with.
const IS_SOFT = new Set('basic arrows containers flowchart data-flow org-chart mind-map charts kanban crows-foot chen wireframe'.split(' '));

function shapesOf(given: Shape, inch: number, scale: number | undefined, isSoft: boolean): readonly VisioShape[] {
  // Lines of which some lie on the filling and some beside it have the color that is seen on both
  const within = strokesWithin(given), one: Shape = within === 'some' && given.line === undefined ? { ...given, line: 'open' } : given;
  const { of: size, route, parts = [], keep = NONE, square } = one, [w, h] = size, units = { fix: 'User.Fix', inch, room: { Width: 0, Height: 0, isUsed: false } }, grid = new Grid(size, units, stretched(w, keep[0], keep[2]), stretched(h, keep[1], keep[3])), isScaled = inch !== 72, inches = (length: number): number => short(length / inch);
  const isOnPaper = one.fill !== undefined && one.fill !== 'fill' && one.fill !== 'soft', { cells, sections } = sheetOf(one, size, grid, { isOnFill: within === 'all', isPlain: isSoft && !isScaled && !parts.length && !isOnPaper });
  const inner = partsOn(one, parts).map(({ part, isOnFill }, i) => partOf(part, i + 2, size, new Grid(size, { ...units, fix: 'Sheet.1!User.Fix' }, grid.x, grid.y), { isOnFill, isOnPaper }));
  const [left, , , bottom] = one.margin ?? NONE, own = { ShapeKeywords: { value: one.words, unit: 'STR' }, ...(square && { LockAspect: { value: 1 } }) }, group = { SelectMode: { value: square ? 0 : 1 }, DisplayMode: { value: one.draw && one.fill !== 'none' && !one.front ? 1 : 2 } };
  if (route && route !== 'line') {
    const line = newLine('1', { from: [0, 0], to: [0, 0], route, name: '' }, () => CONNECTOR_STYLE), { name: _, ...rest } = line, ends = { BeginX: { value: 0 }, BeginY: { value: inches(h) }, EndX: { value: inches(w) }, EndY: { value: 0 } };
    const spot = (x: number, y: number, [across, along]: readonly [string, string] = ['X', 'Y']): Cells => ({ [across]: formula(`Width*${x}`), [along]: formula(`Height*${y}`) }), start: Row = { type: 'MoveTo', cells: spot(0, 0) }, to = (x: number, y: number): Row => ({ type: 'LineTo', cells: spot(x, y) });
    // Until it is led anew it goes the plainest way there is
    const rows = { straight: [start, to(1, 1)], corners: [start, to(0.5, 0), to(0.5, 1), to(1, 1)], curved: [start, { type: 'RelCubBezTo', cells: { X: { value: 1 }, Y: { value: 1 }, A: { value: 0.55 }, B: { value: 0 }, C: { value: 0.45 }, D: { value: 1 } } }] }[route];
    const more = Object.values(sections).filter((_, i) => Object.keys(sections)[i]!.startsWith('Geometry')), others = Object.fromEntries(Object.entries(sections).filter(([name]) => !name.startsWith('Geometry')));
    const handles = ownRows({ ...one, user: { ...one.user, ...(more.length && { Turn: '=ATAN2(Geometry1.Y2,Geometry1.X2)' }) } }, grid, scale), text = { ...rest.sections['Control']!.rows['TextPosition']!, cells: { ...rest.sections['Control']!.rows['TextPosition']!.cells, X: { value: inches(w / 2) }, Y: { value: inches(-h / 2) } } };
    return [withText({
      ...rest, cells: { ...rest.cells, ...cells, ...ends, ...own, TxtPinX: formula('Controls.TextPosition'), TxtPinY: formula('Controls.TextPosition.Y') },
      sections: { ...rest.sections, ...others, ...handles, Control: { rows: { TextPosition: text } }, Geometry1: { cells: rest.sections['Geometry1']!.cells!, rows: Object.fromEntries(rows.map((row, i) => [String(i + 1), row])) }, ...Object.fromEntries(more.map((geometry, i) => [`Geometry${i + 2}`, geometry])) },
    }, one)];
  }
  const middle = inches(bottom + h / 2), place: Record<string, Cell> = route
    ? { PinX: formula('(BeginX+EndX)/2'), PinY: formula('(BeginY+EndY)/2'), Width: formula('SQRT((EndX-BeginX)^2+(EndY-BeginY)^2)'), Height: { value: inches(h) }, ...MIDDLE, Angle: { value: 0, unit: 'DEG', formula: 'ATAN2(EndY-BeginY,EndX-BeginX)' }, BeginX: { value: inches(left) }, BeginY: { value: middle }, EndX: { value: inches(left + w) }, EndY: { value: middle } }
    : { PinX: { value: inches(left + w / 2) }, PinY: { value: middle }, Width: { value: inches(w) }, Height: { value: inches(h) }, ...MIDDLE };
  const points = one.points ?? (route ? '' : `${w / 2} 0,${w} ${h / 2},${w / 2} ${h},0 ${h / 2}`), connection = pointRows(points, grid), user = ownRows(one, grid, scale);
  return [withText({ id: '1', type: inner.length ? 'group' : 'shape', ...styled(NORMAL_STYLE), cells: { ...place, ...cells, ...own, ...(inner.length && group) }, sections: { ...sections, ...user, ...(points && { Connection: connection }) }, ...(inner.length && { shapes: inner }) }, one)];
}

// ---- masters ----

// The same number for a master wherever it was made, by which a drawing knows that it has it already.
function uniqueId(name: string): string {
  let text = '';
  for (let part = 0; part < 4; part++) {
    let mixed = 0x811c9dc5 ^ (part * 0x9e3779b1);
    for (let i = 0; i < name.length; i++) mixed = Math.imul(mixed ^ name.charCodeAt(i), 0x01000193);
    text += ((mixed ^ (mixed >>> 15)) >>> 0).toString(16).padStart(8, '0');
  }
  return `{${[text.slice(0, 8), text.slice(8, 12), text.slice(12, 16), text.slice(16, 20), text.slice(20)].join('-').toUpperCase()}}`;
}

function masterOf(id: string, one: Shape, index: number, scale: number | undefined): Master {
  const inch = scale ? 1 : 72, [left, top, right, bottom] = one.margin ?? NONE, [w, h] = one.of, page = pageSheet((left + w + right) / inch * 72, (top + h + bottom) / inch * 72), unique = uniqueId(`${id}/${one.name}`);
  const real = scale && { PageScale: { value: 1, unit: 'IN' }, DrawingScale: { value: scale, unit: 'IN' }, DrawingScaleType: { value: 3 } };
  return { id: String(index + 2), name: one.name, uniqueId: unique, baseId: unique, sheet: { ...page, cells: { ...page.cells, ...real } }, shapes: shapesOf(one, inch, scale, IS_SOFT.has(id)) };
}

// What the fields of a text show.
const shown = (view: SheetView, { blocks }: RichText): RichText => ({ blocks: blocks.map((block) => (!isParagraph(block) ? block : { ...block, content: block.content.map((inline): Inline => {
  if (inline.embed?.type !== 'field') return inline;
  const field = inline.embed as VisioField, at = (name: string) => placeOf(name, 'Field', field.field);
  return { ...inline, embed: { ...field, text: formatValue(view.value(at('Value')) ?? '', view.string(at('Format'))) } as VisioField };
}) })) });

// Beside each formula stands what it comes to, as in a file.
function withValues(drawing: VisioDocument): VisioDocument {
  const worked = (view: SheetView, sheet: Sheet): Pick<Sheet, 'cells' | 'sections'> => {
    const all = (cells: Cells, section?: string, row?: string): Cells => Object.fromEntries(Object.entries(cells).map(([name, one]) => {
      const value = one.formula === undefined ? undefined : view.value(placeOf(name, section, row));
      return [name, value === undefined ? one : { ...one, value: cellValue(value, one.unit) }];
    }));
    return {
      cells: all(sheet.cells),
      sections: Object.fromEntries(Object.entries(sheet.sections).map(([name, section]) => [name, { ...section, ...(section.cells && { cells: all(section.cells, name) }), rows: Object.fromEntries(Object.entries(section.rows).map(([key, row]) => [key, { ...row, cells: all(row.cells, name, key) }])) }])),
    };
  };
  return {
    ...drawing, masters: drawing.masters.map((master) => {
      const sheets = pageSheets(drawing, master, true), own = (shape: VisioShape): VisioShape => ({ ...shape, ...worked(sheets.get(shape.id)!, shape), ...(shape.text && shape.sections['Field'] && { text: shown(sheets.get(shape.id)!, shape.text) }), ...(shape.shapes && { shapes: shape.shapes.map(own) }) });
      return { ...master, shapes: master.shapes.map(own) };
    }),
  };
}

// `scale`: how many inches one on paper stands for. The shapes are then described in inches, as large as they really are.
export const stencil = (id: string, shapes: readonly Shape[], scale?: number): VisioDocument => withValues({ ...blankDrawing(), masters: shapes.map((one, i) => masterOf(id, one, i, scale)) });
