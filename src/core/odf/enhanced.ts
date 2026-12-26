// <draw:enhanced-geometry> (§10.6.2, §19.145): outlines with formulas, as custom shapes have them. LibreOffice's own shapes
// are the old ones of the binary formats, and what it reads from OOXML is called 'ooxml-…' with the same adjustments; both
// are presets here. For any other the path and the formulas, which are written like a program's, are translated.
import type { CustomGeometry, Coordinate, Geometry, GeometryPath, TextBody } from '../drawing/model.ts';
import { customGeometry, type OldCommand, type OldFormula, type OldHandle, type OldValue } from '../drawing/geometry/old-geometry.ts';
import { readOldShape, readOldWarp, writeOldWarp } from '../drawing/geometry/old-shapes.ts';
import { parseDefinition, toCustom, type Presets } from '../drawing/geometry/presets.ts';
import { PRESET_SHAPES } from '../drawing/geometry/preset-shapes.ts';
import { resolveGeometry, type ResolvedGeometry } from '../drawing/geometry/shape.ts';
import { entryOf } from '../entries.ts';
import { elements, xml, type XmlElement } from '../package/xml.ts';
import { alternately } from './paths.ts';
import { number, round } from './values.ts';

// ---- the names of LibreOffice's own shapes ----

const TYPES: Readonly<Record<string, number>> = {
  rectangle: 1, 'round-rectangle': 2, ellipse: 3, diamond: 4, 'isosceles-triangle': 5, 'right-triangle': 6, parallelogram: 7, trapezoid: 8, hexagon: 9, octagon: 10, cross: 11, star5: 12,
  'right-arrow': 13, 'pentagon-right': 15, cube: 16, can: 22, ring: 23, chevron: 55, pentagon: 56, forbidden: 57, star8: 58, 'rectangular-callout': 61, 'round-rectangular-callout': 62,
  'round-callout': 63, paper: 65, 'left-arrow': 66, 'down-arrow': 67, 'up-arrow': 68, 'left-right-arrow': 69, 'up-down-arrow': 70, bang: 71, lightning: 73, heart: 74, 'quad-arrow': 76,
  'left-arrow-callout': 77, 'right-arrow-callout': 78, 'up-arrow-callout': 79, 'down-arrow-callout': 80, 'left-right-arrow-callout': 81, 'up-down-arrow-callout': 82, 'quad-arrow-callout': 83,
  'quad-bevel': 84, 'left-bracket': 85, 'right-bracket': 86, 'left-brace': 87, 'right-brace': 88, 'notched-right-arrow': 94, smiley: 96, 'vertical-scroll': 97, 'horizontal-scroll': 98,
  'cloud-callout': 106, 'flowchart-process': 109, 'flowchart-decision': 110, 'flowchart-data': 111, 'flowchart-predefined-process': 112, 'flowchart-internal-storage': 113, 'flowchart-document': 114,
  'flowchart-multidocument': 115, 'flowchart-terminator': 116, 'flowchart-preparation': 117, 'flowchart-manual-input': 118, 'flowchart-manual-operation': 119, 'flowchart-connector': 120,
  'flowchart-card': 121, 'flowchart-punched-tape': 122, 'flowchart-summing-junction': 123, 'flowchart-or': 124, 'flowchart-collate': 125, 'flowchart-sort': 126, 'flowchart-extract': 127, 'flowchart-merge': 128,
  'flowchart-stored-data': 130, 'flowchart-sequential-access': 131, 'flowchart-magnetic-disk': 132, 'flowchart-direct-access-storage': 133, 'flowchart-display': 134, 'flowchart-delay': 135,
  'flowchart-alternate-process': 176, 'flowchart-off-page-connector': 177, sun: 183, moon: 184, 'bracket-pair': 185, 'brace-pair': 186, star4: 187, 'double-wave': 188,
  'fontwork-plain-text': 136, 'fontwork-stop': 137, 'fontwork-triangle-up': 138, 'fontwork-triangle-down': 139, 'fontwork-chevron-up': 140, 'fontwork-chevron-down': 141,
  'fontwork-ring-inside': 142, 'fontwork-ring-outside': 143, 'fontwork-arch-up-curve': 144, 'fontwork-arch-down-curve': 145, 'fontwork-circle-curve': 146, 'fontwork-open-circle-curve': 147,
  'fontwork-arch-up-pour': 148, 'fontwork-arch-down-pour': 149, 'fontwork-circle-pour': 150, 'fontwork-open-circle-pour': 151, 'fontwork-curve-up': 152, 'fontwork-curve-down': 153,
  'fontwork-fade-right': 168, 'fontwork-fade-left': 169, 'fontwork-fade-up': 170, 'fontwork-fade-down': 171, 'fontwork-slant-up': 172, 'fontwork-slant-down': 173, 'fontwork-wave': 156, 'fontwork-double-wave': 158, 'fontwork-inflate': 160,
};

// ---- formulas ----

// What an expression comes to: a value of the old formulas, so many times too large, because those count in whole numbers.
interface Scaled { readonly value: OldValue; readonly scale: number }

const RADIAN = Math.round((180 / Math.PI) * 65536), FINE = 65536; // 65536ths of a degree in a radian

class Formulas {
  readonly list: OldFormula[] = [];
  readonly #sources: ReadonlyMap<string, string>;
  readonly #results = new Map<string, Scaled>();
  readonly #constants: Readonly<Record<string, Scaled>>;

  constructor(sources: ReadonlyMap<string, string>, constants: Readonly<Record<string, OldValue>>) {
    this.#sources = sources;
    this.#constants = Object.fromEntries(Object.entries(constants).map(([name, value]) => [name, { value, scale: 1 }]));
  }

  add(operation: string, a: OldValue, b: OldValue = 0, c: OldValue = 0): OldValue {
    this.list.push([operation, a, b, c]);
    return `@${this.list.length - 1}`;
  }

  // The value of an operand of the path: '10800', '$0', '?f1', 'right'.
  value(text: string | undefined): OldValue {
    if (text === undefined) return 0;
    const plain = Number(text);
    if (text !== '' && Number.isFinite(plain)) return plain;
    const { value, scale } = this.#operand(text);
    return scale === 1 ? value : this.add('prod', value, 1, scale);
  }

  #operand(text: string): Scaled {
    if (text[0] === '$') return { value: `#${Number.parseInt(text.slice(1), 10) || 0}`, scale: 1 };
    if (text[0] !== '?') return entryOf(this.#constants, text) ?? ZERO;
    const name = text.slice(1), known = this.#results.get(name);
    if (known) return known;
    this.#results.set(name, ZERO); // for formulas that go round in a circle
    const source = this.#sources.get(name), result = source === undefined ? ZERO : this.#calculate(source);
    this.#results.set(name, result);
    return result;
  }

  #calculate(source: string): Scaled {
    const tokens = source.match(/\d+(?:\.\d+)?(?:e[+-]?\d+)?|\.\d+|[$?][\w.]+|[a-z][a-z\d]*|[-+*/(),]/gi) ?? [];
    let at = 0;
    const accept = (token: string): boolean => (tokens[at] === token ? (at++, true) : false);
    const sum = (depth: number): Scaled => {
      let left = product(depth);
      for (;;) {
        const sign = tokens[at];
        if (sign !== '+' && sign !== '-') return left;
        at++;
        const right = product(depth), scale = Math.max(left.scale, right.scale), a = this.#rescale(left, scale), b = this.#rescale(right, scale);
        left = { value: typeof a === 'number' && typeof b === 'number' ? (sign === '+' ? a + b : a - b) : sign === '+' ? this.add('sum', a, b, 0) : this.add('sum', a, 0, b), scale };
      }
    };
    const product = (depth: number): Scaled => {
      let left = factor(depth);
      for (;;) {
        const sign = tokens[at];
        if (sign !== '*' && sign !== '/') return left;
        at++;
        const right = factor(depth);
        if (sign === '*') {
          if (typeof left.value === 'number' && typeof right.value === 'number') left = whole((left.value * right.value) / left.scale / right.scale);
          else left = { value: this.add('prod', left.value, right.value, left.scale * right.scale), scale: 1 };
        } else if (typeof left.value === 'number' && typeof right.value === 'number') left = right.value ? whole((left.value / left.scale) / (right.value / right.scale)) : ZERO;
        else left = { value: this.add('prod', left.value, right.scale, right.value), scale: left.scale };
      }
    };
    const factor = (depth: number): Scaled => {
      const token = tokens[at++];
      if (token === undefined || depth > 200) return ZERO;
      if (token === '-') {
        const { value, scale } = factor(depth + 1);
        return { value: typeof value === 'number' ? -value : this.add('sum', 0, 0, value), scale };
      }
      if (token === '+') return factor(depth + 1);
      if (token === '(') {
        const inner = sum(depth + 1);
        accept(')');
        return inner;
      }
      if (/^[\d.]/.test(token)) return whole(Number(token));
      if (/^[a-z]/i.test(token) && accept('(')) {
        const operands: Scaled[] = [];
        while (at < tokens.length && !accept(')')) {
          operands.push(sum(depth + 1));
          if (!accept(',') && tokens[at] !== ')') break;
        }
        return this.#call(token.toLowerCase(), operands);
      }
      return token.toLowerCase() === 'pi' ? whole(Math.PI) : this.#operand(token);
    };
    return sum(0);
  }

  #rescale({ value, scale }: Scaled, to: number): OldValue {
    if (scale === to) return value;
    return typeof value === 'number' ? (value * to) / scale : this.add('prod', value, to, scale);
  }

  #call(name: string, [a = ZERO, b = ZERO, c = ZERO]: readonly Scaled[]): Scaled {
    const shared = (x: Scaled, y: Scaled): readonly [OldValue, OldValue, number] => {
      const scale = Math.max(x.scale, y.scale);
      return [this.#rescale(x, scale), this.#rescale(y, scale), scale];
    };
    switch (name) {
      case 'abs': return { value: this.add('abs', a.value), scale: a.scale };
      case 'sqrt': return { value: this.add('sqrt', a.scale === 1 ? a.value : this.add('prod', a.value, a.scale, 1)), scale: a.scale };
      case 'sin': case 'cos': case 'tan': return { value: this.add(name, FINE, this.add('prod', a.value, RADIAN, a.scale)), scale: FINE };
      case 'atan': return { value: this.add('atan2', a.scale, a.value), scale: RADIAN };
      case 'atan2': {
        const [y, x] = shared(a, b);
        return { value: this.add('atan2', x, y), scale: RADIAN };
      }
      case 'min': case 'max': {
        const [x, y, scale] = shared(a, b);
        return { value: this.add(name, x, y), scale };
      }
      case 'if': {
        const [x, y, scale] = shared(b, c);
        return { value: this.add('if', a.value, x, y), scale };
      }
      default: return ZERO;
    }
  }
}
const ZERO: Scaled = { value: 0, scale: 1 };
const whole = (value: number): Scaled => (Number.isInteger(value) ? { value, scale: 1 } : { value: Math.round(value * FINE), scale: FINE });

// ---- the path ----

const COMMANDS: Readonly<Record<string, OldCommand>> = {
  M: ['m'], L: ['l'], C: ['c'], Z: ['x'], N: ['e'], F: ['nf'], S: ['ns'], A: ['at'], B: ['ar'], W: ['wa'], V: ['wr'], X: ['qx'], Y: ['qy'], Q: ['qb'], T: ['ae'], U: ['al'], G: ['go'],
  H: ['shade', 'darken'], I: ['shade', 'darkenLess'], J: ['shade', 'lighten'], K: ['shade', 'lightenLess'],
};

const MOST_TURNS = 10;                     // what is more has another unit

function readPath(text: string, formulas: Formulas): OldCommand[] {
  const commands: OldCommand[] = [];
  for (const [, letter = '', rest = ''] of text.matchAll(/([A-Z])([^A-Z]*)/g)) {
    const command = entryOf(COMMANDS, letter), operands = rest.match(/[^\s,]+/g) ?? [];
    if (!command) continue;
    if (letter !== 'T' && letter !== 'U' && letter !== 'G') {
      commands.push([...command, ...operands.map((operand) => formulas.value(operand))] as unknown as OldCommand);
      continue;
    }
    // Angles are degrees clockwise, and end where the old commands have how far to go. Word 2021 writes them in the unit of those: a circle is from 0 to 23592960.
    const size = letter === 'G' ? 4 : 6;
    for (let i = 0; i + size <= operands.length; i += size) {
      const values = operands.slice(i, i + size).map((operand) => formulas.value(operand)), [from, to] = values.slice(-2).map((angle) => (typeof angle === 'number' && Math.abs(angle) > MOST_TURNS * 360 ? angle / FINE : angle)) as [OldValue, OldValue];
      const times = (value: OldValue, by: number): OldValue => (typeof value === 'number' ? value * by : formulas.add('prod', value, by, 1));
      if (letter === 'G') commands.push(['go', ...values.slice(0, 2), times(from, FINE), times(to, FINE)]);
      else {
        const turn = typeof from === 'number' && typeof to === 'number' ? (to > from ? Math.min(to - from, 360) : to - from + 360)
          : formulas.add('if', formulas.add('sum', to, 0, from), formulas.add('sum', to, 0, from), formulas.add('sum', to, 360, from));
        commands.push([command[0], ...values.slice(0, 4), times(from, -FINE), times(turn, -FINE)]);
      }
    }
  }
  return commands;
}

export interface Enhanced {
  readonly geometry: Geometry;
  readonly flipH?: boolean;
  readonly flipV?: boolean;
  readonly warp?: NonNullable<TextBody['warp']>; // it is WordArt: the shape is that of the text
}

const list = (text: string | undefined): string[] => text?.match(/[^\s,]+/g) ?? [];
const HUNDREDTHS = 2540 / 72; // of a millimeter, to the point

export function readEnhanced(element: XmlElement, size: { readonly width: number; readonly height: number }): Enhanced {
  const { attributes } = element, type = attributes['draw:type'] ?? '';
  let flipH = attributes['draw:mirror-horizontal'] === 'true', flipV = attributes['draw:mirror-vertical'] === 'true';
  const modifiers = list(attributes['draw:modifiers']).map((text) => number(text)), code = entryOf(TYPES, type) ?? number(/^mso-spt(\d+)$/.exec(type)?.[1]);
  const flips = (): Pick<Enhanced, 'flipH' | 'flipV'> => ({ ...(flipH && { flipH }), ...(flipV && { flipV }) });
  if (attributes['draw:text-path'] === 'true') { // by lines of their own or those of any shape: letters as large as it is
    const warp = (code === undefined ? undefined : readOldWarp(code, modifiers, size)) ?? readOldWarp(TYPES['fontwork-plain-text']!, [], size);
    if (warp) return { geometry: { preset: 'rect' }, warp, ...flips() };
  }
  const preset = /^ooxml-(\w+)$/.exec(type)?.[1];
  if (preset && Object.hasOwn(PRESET_SHAPES, preset)) {
    const usual = parseDefinition(entryOf(PRESET_SHAPES, preset)!).adjust ?? {}, names = Object.keys(usual);
    const adjust = Object.fromEntries(names.flatMap((name, i) => (modifiers[i] === undefined || Math.abs(modifiers[i]! - entryOf(usual, name)!) < 0.5 ? [] : [[name, round(modifiers[i]!, 3)]])));
    return { geometry: { preset, ...(Object.keys(adjust).length && { adjust }) }, ...flips() };
  }
  const old = code === undefined ? undefined : readOldShape(code, modifiers, size);
  if (old) {
    if (old.upsideDown) flipV = !flipV;
    return { geometry: old.geometry, ...flips() };
  }
  return { geometry: { custom: translate(element, size, modifiers) }, ...flips() };
}

// Where a connector leaves: clockwise from the right in what LibreOffice brings from old files; PowerPoint counts from the top the
// other way around and writes it below zero.
const leavingAt = (text: string | undefined): number => {
  const angle = number(text) ?? 0;
  return angle < 0 ? (((-angle - 90) % 360) + 360) % 360 : angle;
};

function translate(element: XmlElement, size: { readonly width: number; readonly height: number }, adjust: readonly (number | undefined)[]): CustomGeometry {
  const { attributes } = element;
  const inner = list(attributes['drawooo:sub-view-size']).map(Number), [x = 0, y = 0, w = 0, h = 0] = list(attributes['svg:viewBox']).map((text) => number(text) ?? 0);
  const logical = { width: Math.round(size.width * HUNDREDTHS) || 1, height: Math.round(size.height * HUNDREDTHS) || 1 };
  // The path may have a box to itself, and then the other one is for all else.
  const box = w && h && !(inner[0] && inner[1]) ? { x, y, width: w, height: h } : { x: 0, y: 0, width: inner[0] || logical.width, height: inner[1] || logical.height };
  const whole = w && h ? { x, y, width: w, height: h } : box;
  const sources = new Map([...elements(element, 'draw:equation')].map(({ attributes: of }) => [of['draw:name'] ?? '', of['draw:formula'] ?? '']));
  const limo = [number(attributes['draw:path-stretchpoint-x']), number(attributes['draw:path-stretchpoint-y'])];
  // Where only the middle is stretched, the far sides are where that puts them.
  const far = limo.some((at) => at !== undefined) ? { right: 'right', bottom: 'bottom', width: 'width', height: 'height' } : { right: whole.x + whole.width, bottom: whole.y + whole.height, width: whole.width, height: whole.height };
  const formulas = new Formulas(sources, {
    left: whole.x, top: whole.y, ...far, hasstroke: 1, hasfill: 1, xstretch: limo[0] ?? 0, ystretch: limo[1] ?? 0,
    logwidth: logical.width, logheight: logical.height,
  });
  const path = readPath(attributes['drawooo:enhanced-path'] ?? attributes['draw:enhanced-path'] ?? '', formulas);
  // Places on the shape are in its own units, also where the path has a box to itself.
  const onShape = (text: string | undefined, i: number): OldValue => {
    const value = formulas.value(text), [from, to] = i % 2 ? [h || logical.height, box.height] : [w || logical.width, box.width];
    return from === to || value === 0 ? value : typeof value === 'number' ? (value * to) / from : formulas.add('prod', value, to, from);
  };
  const areas = list(attributes['draw:text-areas']), rect = areas.length >= 4 ? areas.slice(0, 4).map(onShape) as [OldValue, OldValue, OldValue, OldValue] : undefined;
  const points = list(attributes['draw:glue-points']), leaving = list(attributes['draw:glue-point-leaving-directions']);
  const sites = Array.from({ length: Math.min(Math.floor(points.length / 2), 200) }, (_, i) => ({ x: onShape(points[i * 2], 0), y: onShape(points[i * 2 + 1], 1), angle: leavingAt(leaving[i]) }));
  const handles = [...elements(element, 'draw:handle')].flatMap(({ attributes: of }): OldHandle[] => {
    const [hx, hy] = list(of['draw:handle-position']), center = list(of['draw:handle-polar']), isPolar = center.length === 2;
    const range = (axis: 'range-x' | 'range-y' | 'radius-range'): readonly [OldValue, OldValue] | undefined => {
      const [low, high] = [of[`draw:handle-${axis}-minimum`], of[`draw:handle-${axis}-maximum`]];
      return low === undefined && high === undefined ? undefined : [formulas.value(low), high === undefined ? 2147483647 : formulas.value(high)];
    };
    const [xRange, yRange] = isPolar ? [range('radius-range')] : [range('range-x'), range('range-y')];
    if (hx === undefined || hy === undefined) return [];
    const around = isPolar && { center: [formulas.value(center[0]), formulas.value(center[1])] as const, degree: 1 };
    return [{ x: formulas.value(hx), y: formulas.value(hy), ...around, ...(xRange && { xRange }), ...(yRange && { yRange }) }];
  });
  const geometry = customGeometry({
    box, adjust, formulas: formulas.list, path, handles, sites, ...(rect && { textRect: rect }), size,
    ...((limo[0] !== undefined || limo[1] !== undefined) && { limo: [limo[0] ?? Infinity, limo[1] ?? Infinity] }),
  });
  const paths = geometry.paths.map(alternately);
  if (inner.length <= 2) return { ...geometry, paths };
  // Each path with a box of its own
  const zoom = (geometry.paths[0]?.width ?? box.width) / box.width;
  return { ...geometry, paths: paths.map((one, i): GeometryPath => (inner[i * 2] && inner[i * 2 + 1] ? { ...one, width: Math.round(inner[i * 2]! * zoom), height: Math.round(inner[i * 2 + 1]! * zoom) } : one)) };
}

// ---- writing ----

export const shapePresets: Presets = { shape: (name) => (Object.hasOwn(PRESET_SHAPES, name) ? parseDefinition(entryOf(PRESET_SHAPES, name)!) : undefined), warp: () => undefined };

const NAMES: Readonly<Record<string, string>> = {
  l: '0', t: '0', r: 'W', b: 'H', w: 'W', h: 'H', hc: 'W/2', vc: 'H/2', ss: 'min(W,H)', ls: 'max(W,H)',
  cd2: '10800000', cd4: '5400000', cd8: '2700000', '3cd4': '16200000', '3cd8': '8100000', '5cd8': '13500000', '7cd8': '18900000',
};
const TURN = '10800000/pi';
const WRITTEN: Readonly<Record<string, (x: string, y: string, z: string) => string>> = {
  val: (x) => x, '*/': (x, y, z) => `${x}*${y}/${z}`, '+-': (x, y, z) => `${x}+${y}-${z}`, '+/': (x, y, z) => `(${x}+${y})/${z}`, '?:': (x, y, z) => `if(${x},${y},${z})`,
  abs: (x) => `abs(${x})`, sqrt: (x) => `sqrt(${x})`, max: (x, y) => `max(${x},${y})`, min: (x, y) => `min(${x},${y})`, mod: (x, y, z) => `sqrt(${x}*${x}+${y}*${y}+${z}*${z})`,
  pin: (x, y, z) => `if(${x}-${y},${x},if(${y}-${z},${z},${y}))`, sin: (x, y) => `${x}*sin(${y}*pi/10800000)`, cos: (x, y) => `${x}*cos(${y}*pi/10800000)`, tan: (x, y) => `${x}*tan(${y}*pi/10800000)`,
  at2: (x, y) => `atan2(${y},${x})*${TURN}`, cat2: (x, y, z) => `${x}*cos(atan2(${z},${y}))`, sat2: (x, y, z) => `${x}*sin(atan2(${z},${y}))`,
};
// A negative number, which other formulas take in brackets. PowerPoint shows no slide with a formula that is nothing else.
const LONE = /^\((-\d+(?:\.\d+)?)\)$/;
const PAINTS: Readonly<Record<string, string>> = { none: 'F', darken: 'H', darkenLess: 'I', lighten: 'J', lightenLess: 'K' };

// A geometry with its formulas, and beside it the same for this size worked out, for programs that do not know arcs by angles.
// `perPoint`: how many units a point has. LibreOffice takes those of the place for the text for its own, which are hundredths of a millimeter, but
// twips in text documents.
export function writeEnhanced(
  geometry: Geometry | undefined, size: { readonly width: number; readonly height: number }, flips: { readonly flipH?: boolean; readonly flipV?: boolean }, perPoint = HUNDREDTHS,
): XmlElement {
  const custom = toCustom(geometry, shapePresets);
  const equations: string[] = [], known = new Map<string, string>(), names = new Map<string, string>();
  const adjust = Object.entries(custom.adjust ?? {});
  adjust.forEach(([name], i) => names.set(name, `$${i}`));
  // Presets are the same in any unit. The formulas of other shapes may have lengths in them, which are EMU.
  const emu = Math.round(12_700 / perPoint), isPreset = geometry !== undefined && 'preset' in geometry, sized = (formula: string): string => formula.replaceAll('W', isPreset ? 'right' : `right*${emu}`).replaceAll('H', isPreset ? 'bottom' : `bottom*${emu}`);
  const equation = (formula: string): string => LONE.exec(formula)?.[1] ?? (/^(-?\d+(\.\d+)?|\?f\d+|\$\d+)$/.test(formula) ? formula : store(formula));
  const store = (formula: string): string => {
    let name = known.get(formula);
    if (name === undefined) {
      known.set(formula, (name = `?f${equations.length}`));
      equations.push(formula);
    }
    return name;
  };
  // In a formula, a number, a name of the shape's or the result of another formula
  const operand = (of: Coordinate): string => {
    if (typeof of === 'number') return of < 0 ? `(${plain(of)})` : plain(of);
    const own = names.get(of);
    if (own !== undefined) return own;
    const part = /^(w|h|ss)d(\d+)$/.exec(of), formula = sized(entryOf(NAMES, of) ?? (part ? `${entryOf(NAMES, part[1]!)}/${part[2]}` : '0'));
    return /[(+\-*/]/.test(formula) ? store(formula) : formula;
  };
  for (const [name, text] of custom.guides ?? []) {
    const [operator = '', x = '0', y = '0', z = '0'] = text.trim().split(/\s+/), value = (word: string): string => operand(Number.isNaN(Number(word)) ? word : Number(word));
    const formula = entryOf(WRITTEN, operator)?.(value(x), value(y), value(z)) ?? '0';
    names.set(name, LONE.test(formula) ? formula : equation(formula));
  }
  const place = (of: Coordinate, box: number | undefined): string => {
    if (box) return typeof of === 'number' ? plain(of) : equation(operand(of));
    if (typeof of === 'number') return plain(round(of / emu, 3));
    return Object.hasOwn(NAMES, of) || isPreset ? equation(sized(entryOf(NAMES, of) ?? '').replaceAll(`*${emu}`, '') || operand(of)) : store(`${operand(of)}/${emu}`);
  };
  const letters = { moveTo: 'M', lineTo: 'L', cubicTo: 'C', quadTo: 'Q' } as const;
  const path = custom.paths.map(({ commands, fill, stroke, width, height }) => [
    ...commands.map((command) => {
      if (command[0] === 'close') return 'Z';
      if (command[0] === 'arcTo') {
        const [, wide, high, start, sweep] = command, degrees = (of: Coordinate): string => (typeof of === 'number' ? plain(round(of / 60000, 4)) : store(`${operand(of)}/60000`));
        return `G ${place(wide, width)} ${place(high, height)} ${degrees(start)} ${degrees(sweep)}`;
      }
      const [name, ...at] = command, letter = entryOf(letters, name);
      return letter && `${letter} ${at.map((of, i) => place(of, i % 2 ? height : width)).join(' ')}`;
    }),
    fill && PAINTS[fill], stroke === false && 'S', 'N',
  ].filter(Boolean).join(' ')).join(' ');
  // What only LibreOffice knows: boxes of paths, arcs by angles and darker faces. PowerPoint shows no slide with these faces.
  const boxed = custom.paths.some(({ width, height }) => width && height), isWorkedOut = boxed || path.includes('G'), simple = path.replace(/ [HIJK](?= )/g, '');
  const { textRect } = custom, { paths, sites } = resolveGeometry(geometry, size.width, size.height, shapePresets), across = (of: Coordinate): string => place(of, undefined), down = across;
  const handles = (custom.handles ?? []).filter((handle) => handle.type === 'xy' && (handle.horizontal || handle.vertical)).map((handle) => {
    if (handle.type !== 'xy') return undefined;
    const { horizontal, vertical } = handle, own = (range: typeof horizontal): string | undefined => range && names.get(range.adjust), edge = (of: Coordinate | undefined): string | undefined => (of === undefined ? undefined : equation(operand(of)));
    return xml('draw:handle', {
      'draw:handle-position': `${across(handle.x)} ${down(handle.y)}`, 'draw:handle-range-x-minimum': edge(own(horizontal) && horizontal!.min), 'draw:handle-range-x-maximum': edge(own(horizontal) && horizontal!.max),
      'draw:handle-range-y-minimum': edge(own(vertical) && vertical!.min), 'draw:handle-range-y-maximum': edge(own(vertical) && vertical!.max),
    });
  });
  const attributes: Record<string, string | undefined> = {
    // The size itself, so that `right` and `bottom` in formulas are that. PowerPoint takes `width` and `height` for much more than the
    // box, and shows no slide that says `logwidth`, which LibreOffice has with an empty box.
    'svg:viewBox': `0 0 ${Math.round(size.width * perPoint) || 1} ${Math.round(size.height * perPoint) || 1}`, 'draw:type': geometry && 'preset' in geometry ? `ooxml-${geometry.preset}` : 'ooxml-non-primitive',
    'draw:mirror-horizontal': flips.flipH ? 'true' : undefined, 'draw:mirror-vertical': flips.flipV ? 'true' : undefined,
    'draw:modifiers': adjust.length ? adjust.map(([, value]) => plain(value)).join(' ') : undefined,
    'draw:text-areas': textRect && [across(textRect.left), down(textRect.top), across(textRect.right), down(textRect.bottom)].join(' '),
    'draw:glue-points': custom.sites?.length ? custom.sites.map(({ x, y }) => `${across(x)} ${down(y)}`).join(' ') : undefined,
    'draw:glue-point-leaving-directions': sites?.length ? sites.map(({ angle }) => plain(-angle - 90)).join(', ') : undefined,
    'draw:enhanced-path': isWorkedOut ? workedOut(paths, perPoint) : simple, 'drawooo:enhanced-path': isWorkedOut || simple !== path ? path : undefined,
    'drawooo:sub-view-size': boxed ? custom.paths.map(({ width = size.width * perPoint, height = size.height * perPoint }) => `${Math.round(width)} ${Math.round(height)}`).join(' ') : undefined,
  };
  return xml('draw:enhanced-geometry', attributes, equations.map((formula, i) => xml('draw:equation', { 'draw:name': `f${i}`, 'draw:formula': formula })), handles);
}
const plain = (value: number): string => String(round(value, 4));

function workedOut(paths: ResolvedGeometry['paths'], perPoint: number): string {
  return paths.map(({ path, fill, stroke }) => [
    ...path.map(([letter, ...at]) => (letter === 'Z' ? 'Z' : `${letter} ${at.map((of) => Math.round(of * perPoint)).join(' ')}`)), fill === 'none' && 'F', stroke === false && 'S', 'N',
  ].filter(Boolean).join(' ')).join(' ');
}

// WordArt: the shapes that LibreOffice knows by name, whose paths it need not be told.
export function writeWarp({ preset, adjust }: NonNullable<TextBody['warp']>, size: { readonly width: number; readonly height: number }): XmlElement | undefined {
  const old = writeOldWarp({ preset, ...(adjust && { adjust }) }, size), name = old && (Object.keys(TYPES).find((type) => entryOf(TYPES, type) === old.type) ?? `mso-spt${old.type}`);
  return name === undefined ? undefined : xml('draw:enhanced-geometry', {
    'svg:viewBox': '0 0 21600 21600', 'draw:type': name, 'draw:text-path': 'true', 'draw:text-path-mode': 'shape', 'draw:text-path-scale': 'path', 'draw:text-path-same-letter-heights': 'false',
    'draw:modifiers': old!.adjust.length ? old!.adjust.map(plain).join(' ') : undefined,
  });
}
