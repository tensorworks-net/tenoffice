// Outlines as VML and the binary drawings (MS-ODRAW) describe them, turned into DrawingML's custom geometry.
//
// Both have the same: a box of coordinates (21600 × 21600 mostly) that is stretched over the shape, formulas with three
// operands, and a path of commands. Only the notation differs, so there is one form for both here, with VML's words. What
// can be worked out is; what depends on adjustments a person can drag becomes guides. Angles are 65536ths of a degree
// there and 60000ths in DrawingML, and those in commands count counterclockwise.
import type { AdjustHandle, AdjustRange, Coordinate, CustomGeometry, GeometryCommand, GeometryPath } from '../model.ts';

// A number, '@3' for the result of a formula, '#0' for an adjustment, or a name: 'width', 'height', 'xcenter', 'ycenter',
// 'xlimo', 'ylimo', 'lineDrawn', 'pixelLineWidth', 'pixelWidth', 'pixelHeight', 'emuWidth', 'emuHeight', 'emuWidth2', 'emuHeight2'.
// As a place also 'topLeft', 'center' and 'bottomRight'.
export type OldValue = number | string;
export type OldFormula = readonly [operation: string, a: OldValue, b: OldValue, c: OldValue];

// VML's letters: m l c x e, t r v (relative), nf ns, qx qy qb, ae al (ellipses by angles), at ar wa wr (by a box and two points).
// And OpenDocument's: go, an arc from where the path is, by its radii, start and sweep, clockwise; shade, how light or dark the fill is.
export type OldCommand = readonly [command: string, ...operands: OldValue[]];

// With a `center`, `x` is the distance from there and `y` the angle, clockwise from the right in the units of formulas.
export interface OldHandle {
  readonly x: OldValue;
  readonly y: OldValue;
  readonly center?: readonly [x: OldValue, y: OldValue];
  readonly xRange?: readonly [OldValue, OldValue];
  readonly yRange?: readonly [OldValue, OldValue];
}

export interface OldOutline {
  readonly box?: { readonly x: number; readonly y: number; readonly width: number; readonly height: number };
  readonly adjust?: readonly (number | undefined)[];
  readonly formulas?: readonly OldFormula[];
  readonly path: readonly OldCommand[];
  readonly textRect?: readonly [left: OldValue, top: OldValue, right: OldValue, bottom: OldValue];
  readonly sites?: readonly { readonly x: OldValue; readonly y: OldValue; readonly angle?: number }[]; // degrees clockwise
  readonly handles?: readonly OldHandle[];
  // Beyond these coordinates points keep their distance from the far side, instead of being stretched ("limousine").
  readonly limo?: readonly [x: number, y: number];
  readonly size?: { readonly width: number; readonly height: number }; // of the shape, which `limo` needs
}

// ---- formulas ----

const DEGREE = 60_000, TURN = 360 * DEGREE, OLD_DEGREE = 65_536;
const radians = (angle: number): number => (angle / DEGREE) * (Math.PI / 180);
const degrees = (y: number, x: number): number => (Math.atan2(y, x) * 180 * DEGREE) / Math.PI;

// DrawingML's operations that are needed here, for when all operands are known.
const OPERATIONS = {
  '+-': (a, b, c) => a + b - c,
  '*/': (a, b, c) => (c ? (a * b) / c : 0),
  '+/': (a, b, c) => (a + b) / c,
  '?:': (a, b, c) => (a > 0 ? b : c),
  abs: (a) => Math.abs(a),
  min: (a, b) => Math.min(a, b),
  max: (a, b) => Math.max(a, b),
  mod: (a, b, c) => Math.hypot(a, b, c),
  sqrt: (a) => Math.sqrt(Math.max(0, a)),
  at2: (a, b) => degrees(b, a),
  sin: (a, b) => a * Math.sin(radians(b)),
  cos: (a, b) => a * Math.cos(radians(b)),
  tan: (a, b) => a * Math.tan(radians(b)),
  cat2: (a, b, c) => a * Math.cos(Math.atan2(c, b)),
  sat2: (a, b, c) => a * Math.sin(Math.atan2(c, b)),
} satisfies Readonly<Record<string, (a: number, b: number, c: number) => number>>;
type Operation = keyof typeof OPERATIONS;

const ADDING: ReadonlySet<Operation> = new Set(['+-', '*/', '+/', '?:', 'mod', 'cat2', 'sat2']);
const operands = (operation: Operation): number => (ADDING.has(operation) ? 3 : operation === 'abs' || operation === 'sqrt' ? 1 : 2);
const whole = (value: Coordinate): Coordinate => (typeof value === 'number' ? Math.round(value) || 0 : value);

// Works out what it can and makes guides of the rest, one for each different formula.
class Guides {
  readonly list: [name: string, formula: string][] = [];
  readonly #names = new Map<string, string>();

  calculate(operation: Operation, a: Coordinate, b: Coordinate = 0, c: Coordinate = 0): Coordinate {
    if (typeof a === 'number' && typeof b === 'number' && typeof c === 'number') return OPERATIONS[operation](a, b, c);
    if (operation === '+-' && b === c) return a;
    if (operation === '*/' && b === c) return a;
    const formula = [operation, ...[a, b, c].slice(0, operands(operation)).map(whole)].join(' ');
    let name = this.#names.get(formula);
    if (name === undefined) {
      name = `g${this.list.length}`;
      this.#names.set(formula, name);
      this.list.push([name, formula]);
    }
    return name;
  }
}

type Calculate = Guides['calculate'];

const toAngle = (calculate: Calculate, old: Coordinate): Coordinate => calculate('*/', old, DEGREE, OLD_DEGREE);

const FORMULAS: Readonly<Record<string, (calculate: Calculate, a: Coordinate, b: Coordinate, c: Coordinate) => Coordinate>> = {
  val: (_, a) => a,
  sum: (calculate, a, b, c) => calculate('+-', a, b, c),
  prod: (calculate, a, b, c) => calculate('*/', a, b, c),
  mid: (calculate, a, b) => calculate('+/', a, b, 2),
  abs: (calculate, a) => calculate('abs', a),
  min: (calculate, a, b) => calculate('min', a, b),
  max: (calculate, a, b) => calculate('max', a, b),
  if: (calculate, a, b, c) => calculate('?:', a, b, c),
  mod: (calculate, a, b, c) => calculate('mod', a, b, c),
  atan2: (calculate, a, b) => calculate('*/', calculate('at2', a, b), OLD_DEGREE, DEGREE),
  sin: (calculate, a, b) => calculate('sin', a, toAngle(calculate, b)),
  cos: (calculate, a, b) => calculate('cos', a, toAngle(calculate, b)),
  tan: (calculate, a, b) => calculate('tan', a, toAngle(calculate, b)),
  cosatan2: (calculate, a, b, c) => calculate('cat2', a, b, c),
  sinatan2: (calculate, a, b, c) => calculate('sat2', a, b, c),
  sqrt: (calculate, a) => calculate('sqrt', a),
  sumangle: (calculate, a, b, c) => calculate('+-', a, calculate('*/', b, OLD_DEGREE, 1), calculate('*/', c, OLD_DEGREE, 1)),
  // c × √(1 − (a / b)²)
  ellipse: (calculate, a, b, c) =>
    calculate('*/', c, calculate('sqrt', calculate('+-', calculate('*/', b, b, 1), 0, calculate('*/', a, a, 1))), b),
};

// ---- the outline ----

export function customGeometry(outline: OldOutline): CustomGeometry {
  const { formulas = [], adjust = [], handles = [] } = outline;
  const box = { x: 0, y: 0, width: 21600, height: 21600, ...outline.box };
  if (!box.width) box.width = 1;
  if (!box.height) box.height = 1;
  const stretch = limousine(outline, box);
  const width = box.width + stretch.x, height = box.height + stretch.y;
  // Coordinates are whole numbers in DrawingML. In a small box that would be too coarse for what is computed.
  const zoom = 10 ** Math.max(0, Math.ceil(Math.log10(10_000 / Math.max(Math.abs(width), Math.abs(height)))));

  const guides = new Guides();
  const calculate: Calculate = (...formula) => guides.calculate(...formula);
  const usable = handles.filter(({ x, y }) => isAdjustment(x) || isAdjustment(y));

  const names: Readonly<Record<string, () => Coordinate>> = {
    width: () => width,
    height: () => height,
    xcenter: () => box.x + width / 2,
    ycenter: () => box.y + height / 2,
    xlimo: () => outline.limo?.[0] ?? 0,
    ylimo: () => outline.limo?.[1] ?? 0,
    linedrawn: () => 1,
    pixellinewidth: () => 1,
    pixelwidth: () => calculate('*/', 'w', 1, 9525),
    pixelheight: () => calculate('*/', 'h', 1, 9525),
    emuwidth: () => 'w',
    emuheight: () => 'h',
    emuwidth2: () => 'wd2',
    emuheight2: () => 'hd2',
  };
  const results: (Coordinate | undefined)[] = [];
  const value = (of: OldValue): Coordinate => {
    if (typeof of === 'number') return of;
    const index = Number(of.slice(1));
    if (of[0] === '#') return usable.length ? `adj${index + 1}` : adjust[index] ?? 0;
    if (of[0] !== '@') return names[of.toLowerCase()]?.() ?? 0;
    const known = results[index];
    if (known !== undefined || !formulas[index]) return known ?? 0;
    results[index] = 0; // for formulas that go round in a circle
    const [operation, a, b, c] = formulas[index];
    return (results[index] = FORMULAS[operation.toLowerCase()]?.(calculate, value(a), value(b), value(c)) ?? 0);
  };

  const beyond = (axis: 'x' | 'y', of: OldValue): OldValue => {
    if (typeof of === 'string') return of in EDGES ? box[axis] + (axis === 'x' ? width : height) * EDGES[of]! : of;
    return stretch[axis] && of > outline.limo![axis === 'x' ? 0 : 1] ? of + stretch[axis] : of;
  };
  const xOf = (of: OldValue): Coordinate => calculate('+-', value(beyond('x', of)), 0, box.x);
  const yOf = (of: OldValue): Coordinate => calculate('+-', value(beyond('y', of)), 0, box.y);
  // On the shape itself, where text, handles and connections are placed
  const onShape = (at: Coordinate, along: 'w' | 'h', length: number): Coordinate =>
    (at === 0 ? 0 : at === length ? (along === 'w' ? 'r' : 'b') : calculate('*/', at, along, length));
  const position = (x: OldValue, y: OldValue) => ({ x: onShape(xOf(x), 'w', width), y: onShape(yOf(y), 'h', height) });
  const handleAt = ({ x, y, center }: OldHandle) => {
    if (!center) return position(x, y);
    const radius = value(x), angle = toAngle(calculate, value(y));
    return {
      x: onShape(calculate('+-', xOf(center[0]), calculate('cos', radius, angle)), 'w', width),
      y: onShape(calculate('+-', yOf(center[1]), calculate('sin', radius, angle)), 'h', height),
    };
  };

  const paths = readPaths(outline.path, { calculate, value, x: xOf, y: yOf }).map(({ commands, ...path }): GeometryPath => ({
    width: Math.round(Math.abs(width) * zoom), height: Math.round(Math.abs(height) * zoom), ...path, commands: commands.map((command) => zoomed(command, zoom, calculate)),
  }));
  const { textRect } = outline;
  const corners = textRect && [position(textRect[0], textRect[1]), position(textRect[2], textRect[3])] as const;
  const sites = outline.sites?.map(({ x, y, angle = 0 }) => ({ angle: Math.round(angle * DEGREE), ...position(x, y) }));
  const dragged = usable.map((handle) => toHandle(handle, handleAt(handle), value, box));
  return {
    ...(usable.length && adjust.length && { adjust: Object.fromEntries(adjust.map((of, i) => [`adj${i + 1}`, of ?? 0])) }),
    ...(guides.list.length && { guides: guides.list }),
    ...(dragged.length && { handles: dragged }),
    ...(sites?.length && { sites }),
    ...(corners && { textRect: { left: corners[0].x, top: corners[0].y, right: corners[1].x, bottom: corners[1].y } }),
    paths,
  };
}

const EDGES: Readonly<Record<string, number>> = { topLeft: 0, center: 0.5, bottomRight: 1 };
const isAdjustment = (value: OldValue): value is string => typeof value === 'string' && value[0] === '#';

// By how much the box is longer than it says, each way, when only its middle is stretched.
function limousine({ limo, size }: OldOutline, box: { readonly width: number; readonly height: number }): { readonly x: number; readonly y: number } {
  if (!limo || !size || !(size.width > 0) || !(size.height > 0)) return { x: 0, y: 0 };
  const scale = Math.min(size.width / box.width, size.height / box.height);
  return { x: size.width / scale - box.width, y: size.height / scale - box.height };
}

// One without limits goes everywhere: in DrawingML it could not be moved at all.
function toHandle(
  { x, y, center, xRange, yRange }: OldHandle, at: { readonly x: Coordinate; readonly y: Coordinate }, value: (of: OldValue) => Coordinate, box: NonNullable<OldOutline['box']>,
): AdjustHandle {
  const range = (of: OldValue, [min, max]: readonly [OldValue, OldValue]): AdjustRange | undefined =>
    (isAdjustment(of) ? { adjust: `adj${Number(of.slice(1)) + 1}`, min: whole(value(min)), max: whole(value(max)) } : undefined);
  if (center) {
    const radius = range(x, xRange ?? [0, Math.max(box.width, box.height)]), angle = range(y, yRange ?? [0, 360 * OLD_DEGREE]);
    return { ...at, type: 'polar', ...(radius && { radius }), ...(angle && { angle }) };
  }
  const horizontal = range(x, xRange ?? [box.x - box.width, box.x + 2 * box.width]), vertical = range(y, yRange ?? [box.y - box.height, box.y + 2 * box.height]);
  return { ...at, type: 'xy', ...(horizontal && { horizontal }), ...(vertical && { vertical }) };
}

// Radii and places are zoomed, angles are not.
function zoomed(command: GeometryCommand, zoom: number, calculate: Calculate): GeometryCommand {
  if (command[0] === 'close') return command;
  const scale = (value: Coordinate): Coordinate => whole(calculate('*/', value, zoom, 1));
  if (command[0] === 'arcTo') return ['arcTo', scale(command[1]), scale(command[2]), whole(command[3]), whole(command[4])];
  const [name, ...at] = command;
  return [name, ...at.map(scale)] as unknown as GeometryCommand;
}

// ---- the path ----

interface Space {
  readonly calculate: Calculate;
  readonly value: (of: OldValue) => Coordinate;
  readonly x: (of: OldValue) => Coordinate;
  readonly y: (of: OldValue) => Coordinate;
}
type Point = readonly [x: Coordinate, y: Coordinate];
interface PathPart extends Pick<GeometryPath, 'fill' | 'stroke'> { readonly commands: GeometryCommand[] }

const QUARTER = 0.5522847498; // where the control points of a curve are that is nearly a quarter of a circle

function readPaths(path: readonly OldCommand[], { calculate, value, x: xOf, y: yOf }: Space): PathPart[] {
  const parts: PathPart[] = [];
  let commands: GeometryCommand[] = [], fill: GeometryPath['fill'], stroke = true;
  let start: Point = [0, 0], at: () => Point = () => start; // a function, for not everything asks where an arc ends
  const plus = (a: Coordinate, b: Coordinate): Coordinate => calculate('+-', a, b, 0);
  const minus = (a: Coordinate, b: Coordinate): Coordinate => calculate('+-', a, 0, b);

  const move = (point: Point): void => { commands.push(['moveTo', ...point]); start = point; at = () => point; };
  const line = (point: Point): void => {
    if (!commands.length) commands.push(['moveTo', ...at()]);
    commands.push(['lineTo', ...point]);
    at = () => point;
  };
  const curve = (...points: readonly [Point, Point, Point]): void => {
    if (!commands.length) commands.push(['moveTo', ...at()]);
    commands.push(['cubicTo', ...points[0], ...points[1], ...points[2]]);
    at = () => points[2];
  };
  const quarter = (to: Point, sideways: boolean): void => {
    const from = at();
    const towards = (a: Coordinate, b: Coordinate): Coordinate => plus(a, calculate('*/', minus(b, a), QUARTER * 1e5, 1e5));
    if (sideways) curve([towards(from[0], to[0]), from[1]], [to[0], towards(to[1], from[1])], to);
    else curve([from[0], towards(from[1], to[1])], [towards(to[0], from[0]), to[1]], to);
  };
  // Where an angle, as it is seen, meets an ellipse
  const onEllipse = (center: Point, radii: Point, angle: Coordinate): Point => {
    const across = calculate('cos', radii[1], angle), down = calculate('sin', radii[0], angle);
    return [plus(center[0], calculate('cat2', radii[0], across, down)), plus(center[1], calculate('sat2', radii[1], across, down))];
  };
  const arc = (center: Point, radii: Point, from: Coordinate, sweep: Coordinate, joined: boolean): void => {
    (joined && commands.length ? line : move)(onEllipse(center, radii, from));
    commands.push(['arcTo', ...radii, from, sweep]);
    at = () => onEllipse(center, radii, plus(from, sweep));
  };
  const angleArc = ([cx, cy, rx, ry, from, sweep]: readonly OldValue[], joined: boolean): void => {
    const clockwise = (angle: OldValue): Coordinate => minus(0, toAngle(calculate, value(angle)));
    arc([xOf(cx!), yOf(cy!)], [value(rx!), value(ry!)], clockwise(from!), clockwise(sweep!), joined);
  };
  const boxArc = (of: readonly OldValue[], clockwise: boolean, joined: boolean): void => {
    const [left, top, right, bottom] = [xOf(of[0]!), yOf(of[1]!), xOf(of[2]!), yOf(of[3]!)];
    const center: Point = [calculate('+/', left, right, 2), calculate('+/', top, bottom, 2)];
    const angleTo = (x: OldValue, y: OldValue): Coordinate => calculate('at2', minus(xOf(x), center[0]), minus(yOf(y), center[1]));
    const from = angleTo(of[4]!, of[5]!), to = angleTo(of[6]!, of[7]!);
    const turn = clockwise ? minus(to, from) : minus(from, to), sweep = calculate('?:', turn, turn, plus(turn, TURN));
    arc(center, [calculate('*/', minus(right, left), 1, 2), calculate('*/', minus(bottom, top), 1, 2)], from, clockwise ? sweep : minus(0, sweep), joined);
  };
  const end = (): void => {
    if (commands.length) parts.push({ ...(fill && { fill }), ...(!stroke && { stroke: false }), commands });
    [commands, fill, stroke] = [[], undefined, true];
  };

  // How many operands a command takes at a time, and what it does with them
  const COMMANDS: Readonly<Record<string, readonly [count: number, draw: (of: readonly OldValue[], index: number) => void]>> = {
    m: [2, ([x, y], i) => (i ? line : move)([xOf(x!), yOf(y!)])],
    l: [2, ([x, y]) => line([xOf(x!), yOf(y!)])],
    c: [6, (of) => curve([xOf(of[0]!), yOf(of[1]!)], [xOf(of[2]!), yOf(of[3]!)], [xOf(of[4]!), yOf(of[5]!)])],
    t: [2, ([x, y]) => move([plus(at()[0], value(x!)), plus(at()[1], value(y!))])],
    r: [2, ([x, y]) => line([plus(at()[0], value(x!)), plus(at()[1], value(y!))])],
    v: [6, (of) => {
      const [x, y] = at(), point = (i: number): Point => [plus(x, value(of[i]!)), plus(y, value(of[i + 1]!))];
      curve(point(0), point(2), point(4));
    }],
    qx: [2, ([x, y], i) => quarter([xOf(x!), yOf(y!)], i % 2 === 0)],
    qy: [2, ([x, y], i) => quarter([xOf(x!), yOf(y!)], i % 2 === 1)],
    qb: [4, (of) => {
      const to: Point = [xOf(of[2]!), yOf(of[3]!)];
      if (!commands.length) commands.push(['moveTo', ...at()]);
      commands.push(['quadTo', xOf(of[0]!), yOf(of[1]!), ...to]);
      at = () => to;
    }],
    ae: [6, (of) => angleArc(of, true)],
    al: [6, (of) => angleArc(of, false)],
    at: [8, (of) => boxArc(of, false, true)],
    ar: [8, (of) => boxArc(of, false, false)],
    wa: [8, (of) => boxArc(of, true, true)],
    wr: [8, (of) => boxArc(of, true, false)],
    x: [0, () => { if (commands.length) commands.push(['close']); at = () => start; }],
    e: [0, end],
    nf: [0, () => { fill = 'none'; }],
    shade: [1, ([name]) => { fill ??= name as NonNullable<GeometryPath['fill']>; }],
    go: [4, ([rx, ry, from, sweep]) => {
      const radii: Point = [value(rx!), value(ry!)], [start, turn] = [toAngle(calculate, value(from!)), toAngle(calculate, value(sweep!))], here = at();
      if (!commands.length) commands.push(['moveTo', ...here]);
      commands.push(['arcTo', ...radii, start, turn]);
      at = () => {
        const [x, y] = onEllipse([0, 0], radii, start), [toX, toY] = onEllipse([0, 0], radii, plus(start, turn));
        return [calculate('+-', here[0], toX, x), calculate('+-', here[1], toY, y)];
      };
    }],
    ns: [0, () => { stroke = false; }],
  };
  for (const [name, ...operands] of path) {
    const command = COMMANDS[name];
    if (!command) continue;
    const [count, draw] = command;
    if (!count) draw([], 0);
    else for (let i = 0; (i + 1) * count <= operands.length; i++) draw(operands.slice(i * count, (i + 1) * count), i);
  }
  end();
  return parts;
}

// ---- VML's notation ----

const operand = (text: string | undefined): OldValue => (text === undefined ? 0 : /^[+-]?[\d.]/.test(text) ? Number.parseFloat(text) : text);

// 'sum width 0 #0'
export function parseOldFormula(text: string): OldFormula {
  const [operation = 'val', a, b, c] = text.trim().split(/[\s,]+/);
  return [operation, operand(a), operand(b), operand(c)];
}

// 'm@0,l,21600r21600,xe': a coordinate that is missing between commas is 0.
export function parseOldPath(text: string): OldCommand[] {
  return Array.from(text.matchAll(/(nf|ns|a[elrt]|w[ar]|q[xyb]|h[a-i]|[mlcxetrv])([^a-z]*)/g), ([, name, rest = '']): OldCommand => {
    const values: OldValue[] = [];
    let open = true; // a value may come here, and is 0 if none does
    for (const [token] of rest.matchAll(/[@#]\d+|[+-]?\d*\.?\d+|,/g)) {
      if (token !== ',') values.push(operand(token));
      else if (open) values.push(0);
      open = token === ',';
    }
    if (open && rest.includes(',')) values.push(0);
    return [name!, ...values];
  });
}
