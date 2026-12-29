// One element of Excalidraw as a shape of a board. This is done when a drawing is read, and once more when it is written, to see
// what has changed since: so it goes by nothing but the element.
import { cssColor } from '../../core/html/values.ts';
import { richText } from '../../core/text/text.ts';
import { BOARD_HEIGHT, INK, UNIT } from '../board.ts';
import { cells } from '../blank.ts';
import { BENT, curveThrough, midOf, shareRows, wayRows, type Way } from '../edit/bends.ts';
import { newLine, newShape } from '../edit/make.ts';
import { rounded, type Point } from '../formula/value.ts';
import { FREEHAND } from '../layout/board.ts';
import { HEAD_NUMBERS, type Head } from '../layout/heads.ts';
import { STEADY } from '../layout/sketch.ts';
import type { Cell, Cells, Section, VisioShape } from '../model.ts';
import { entryOf } from '../../core/entries.ts';
import { cropOf, flipsOf, headIn, lettersOf, pressuresOf, PROPORTIONAL, type Element, type Letters, type Spot } from './elements.ts';
import { fontName } from './fonts.ts';

export interface Around { readonly media?: string; readonly label?: Element }
// Where a shape stands, in inches from the lower left of the page.
export interface Box { readonly left: number; readonly bottom: number; readonly right: number; readonly top: number }
export interface Built { readonly shape: VisioShape; readonly box: Box; readonly isLine: boolean; readonly grows: boolean }

const FINEST = 1e10;                       // parts of an inch. That is quicker than to count digits, and there are many points
const fine = (inches: number): number => Math.round(inches * FINEST) / FINEST || 0, inch = (units: number): number => fine(units * UNIT), up = (y: number): number => fine(BOARD_HEIGHT - y * UNIT);
const points = (units: number): Cell => ({ value: inch(units), unit: 'PT' }), number = (value: number): Cell => ({ value: rounded(value) }), exact = (value: number): Cell => ({ value }), of = (part: string, by: number, size: number): Cell => ({ value: rounded(size * by), formula: `${part}*${rounded(by)}` });

// ---- how it looks ----

function ink(text: string): { readonly color: string; readonly clear: number } | undefined {
  const color = cssColor(text);
  if (!color) return undefined;
  return 'rgb' in color ? { color: `#${color.rgb.toLowerCase()}`, clear: 1 - (color.changes?.[0]?.[1] ?? 1) } : { color: INK, clear: 0 };
}
const through = (clear: number, opacity: number): Cell => number(Math.round((1 - (1 - clear) * (opacity / 100)) * 1e6) / 1e6);

const FILLS: Readonly<Record<string, number>> = { solid: 1, hachure: 2, 'cross-hatch': 4, zigzag: 22 }, DASHES: Readonly<Record<string, number>> = { solid: 1, dashed: 2, dotted: 3 };

function lineCells({ stroke, strokeWidth, dash, opacity, roughness, seed }: Element): Cells {
  const own = ink(stroke);
  return {
    LineWeight: points(strokeWidth), LinePattern: number(own ? entryOf(DASHES, dash) ?? 1 : 0), ...(own && { LineColor: { value: own.color }, LineColorTrans: through(own.clear, opacity) }),
    SketchEnabled: number(roughness > 0 ? 1 : 0), SketchAmount: number(roughness * STEADY), SketchSeed: number(seed),
  };
}

function fillCells({ background, fill, opacity }: Element): Cells {
  const own = ink(background), pattern = entryOf(FILLS, fill) ?? 1;
  return own ? { FillPattern: number(pattern), FillForegnd: { value: own.color }, FillForegndTrans: through(own.clear, opacity), ...(pattern > 1 && { FillBkgnd: { value: '#ffffff' }, FillBkgndTrans: number(1) }) } : { FillPattern: number(0) };
}

const CORNER = 32, SHARE = 0.25;           // units, and of a side
function rounding({ kind, roundness, width, height }: Element): Cells {
  if (!roundness) return {};
  const { type, value = CORNER } = roundness;
  if (kind === 'diamond') return { Rounding: { value: inch(Math.hypot(width, height) / 2 * SHARE), unit: 'PT', formula: 'SQRT(Width^2+Height^2)*0.125' } };
  return { Rounding: type === PROPORTIONAL || type === 1 ? { value: inch(Math.min(width, height) * SHARE), unit: 'PT', formula: `MIN(Width,Height)*${SHARE}` } : points(value) };
}

const LOCKS = 'LockMoveX LockMoveY LockWidth LockHeight LockRotate LockDelete LockTextEdit LockFormat'.split(' '), ENDS = ['LockBegin', 'LockEnd'];
const locks = ({ locked, kind }: Element): Cells => (locked ? Object.fromEntries([...LOCKS, ...(kind === 'arrow' || kind === 'line' ? ENDS : [])].map((name) => [name, { value: 1 }])) : {});
const linkRow = ({ link }: Element): Readonly<Record<string, Section>> => (link ? { Hyperlink: { rows: { 0: { cells: cells({ Description: '', Address: link, SubAddress: '' }) } } } } : {});

// ---- texts ----

const ALIGNS = { left: 0, center: 1, right: 2 } as const, ANCHORS = { top: 0, middle: 1, bottom: 2 } as const;

function letterSections({ size, font, line, align }: Letters, { stroke, opacity }: Element): Readonly<Record<string, Section>> {
  const own = ink(stroke) ?? { color: INK, clear: 1 };
  return {
    Character: { rows: { 0: { cells: { Font: { value: fontName(font) }, Size: points(size), Color: { value: own.color }, ColorTrans: through(own.clear, opacity) } } } },
    Paragraph: { rows: { 0: { cells: cells({ HorzAlign: ALIGNS[align], SpLine: -line }) } } },
  };
}
const clean = (text: string): string => text.replace(/[\0-\x08\x0c-\x1f]/g, ' '); // that means something else in a text here
const anchored = ({ anchor }: Letters): Cells => ({ VerticalAlign: number(ANCHORS[anchor]) });

// ---- shapes ----

const own = (id: string): string => id;    // the numbers of styles are those of a new drawing
const placed = ({ x, y, width, height, angle }: Element, pin: Spot = [0.5, 0.5]): Cells => {
  const cos = Math.cos(angle), sin = Math.sin(angle), right = (pin[0] - 0.5) * width, down = (pin[1] - 0.5) * height;
  return {
    PinX: exact(inch(x + width / 2 + right * cos - down * sin)), PinY: exact(up(y + height / 2 + right * sin + down * cos)), Width: exact(inch(width)), Height: exact(inch(height)),
    LocPinX: of('Width', pin[0], inch(width)), LocPinY: of('Height', 1 - pin[1], inch(height)), Angle: { value: rounded(-angle), unit: 'DEG' },
  };
};

function boxAround(spots: readonly Spot[]): Box {
  let left = Infinity, bottom = Infinity, right = -Infinity, top = -Infinity;
  for (const [x, y] of spots) { left = Math.min(left, x); right = Math.max(right, x); bottom = Math.min(bottom, up(y)); top = Math.max(top, up(y)); }
  return { left: inch(left), right: inch(right), bottom, top };
}
const turn = ([x, y]: Spot, [aroundX, aroundY]: Spot, angle: number): Spot => { const cos = Math.cos(angle), sin = Math.sin(angle), right = x - aroundX, down = y - aroundY; return [aroundX + right * cos - down * sin, aroundY + right * sin + down * cos]; };
function cornersOf({ x, y, width, height, angle }: Element): readonly Spot[] {
  const middle: Spot = [x + width / 2, y + height / 2];
  return ([[x, y], [x + width, y], [x + width, y + height], [x, y + height]] as const).map((spot) => (angle ? turn(spot, middle, angle) : spot));
}

const OUTLINES = { box: 'rect', web: 'rect', image: 'rect', frame: 'rect', ellipse: 'ellipse', diamond: 'diamond' } as const;
const ALL_OF_IT: Cells = {}, INNER = { ellipse: Math.SQRT1_2, diamond: 0.5 } as const;

// Where the text of a shape stands in it, if not in all of it.
function room(kind: Element['kind'], width: number, height: number): Cells {
  const share = kind === 'ellipse' || kind === 'diamond' ? INNER[kind] : undefined;
  if (share === undefined) return ALL_OF_IT;
  return {
    TxtPinX: of('Width', 0.5, inch(width)), TxtPinY: of('Height', 0.5, inch(height)), TxtWidth: of('Width', share, inch(width)), TxtHeight: of('Height', share, inch(height)),
    TxtLocPinX: of('TxtWidth', 0.5, inch(width * share)), TxtLocPinY: of('TxtHeight', 0.5, inch(height * share)), TxtAngle: number(0),
  };
}

const WEB_SIZE = 16;
function webText(element: Element): Pick<VisioShape, 'text' | 'sections'> {
  if (!element.link) return { sections: {} };
  return { text: richText(clean(element.link)), sections: letterSections({ text: '', size: WEB_SIZE, font: 2, line: 1.15, align: 'center', anchor: 'middle', grows: false, isBroken: false }, element) };
}

function standing(element: Element, id: string, { media, label }: Around): Built {
  const { kind, width, height } = element, isImage = kind === 'image', outline = OUTLINES[kind as keyof typeof OUTLINES], base = newShape(id, { outline, x: 0, y: 0, width: width * 0.75, height: height * 0.75 }, own);
  const letters = label && lettersOf(label), web = kind === 'web' ? webText(element) : undefined, [across, down] = isImage ? flipsOf(element) : [false, false], isMissing = isImage && media === undefined;
  const cells: Cells = {
    ...base.cells, ...placed(element), ...room(kind, width, height), ...lineCells(element), ...fillCells(element), ...rounding(element), ...locks(element), ...(letters && anchored(letters)),
    ...(isImage && { LinePattern: number(0), FillPattern: number(isMissing ? 1 : 0), FlipX: number(across ? 1 : 0), FlipY: number(down ? 1 : 0), LockAspect: number(1), Transparency: number(1 - element.opacity / 100), ...(isMissing ? { FillForegnd: { value: '#e7e7e7' } } : pictureCells(element)) }),
    ...(web && { LockTextEdit: number(1) }),
  };
  return {
    shape: {
      ...base, type: isImage && media !== undefined ? 'picture' : 'shape', cells, sections: { ...base.sections, ...(letters && letterSections(letters, label)), ...web?.sections, ...linkRow(element) },
      ...(letters?.text && { text: richText(clean(letters.text)) }), ...(web?.text && { text: web.text }), ...(isImage && media !== undefined && { image: { media, attributes: { ForeignType: 'Bitmap' } } }),
    },
    box: boxAround(cornersOf(element)), isLine: false, grows: false,
  };
}

// What is cut off a picture stands around the shape.
function pictureCells(element: Element): Cells {
  const crop = cropOf(element), { width, height } = element, wide = crop ? crop.naturalWidth / crop.width : 1, high = crop ? crop.naturalHeight / crop.height : 1;
  return {
    ImgWidth: of('Width', wide, inch(width)), ImgHeight: of('Height', high, inch(height)), ImgOffsetX: of('Width', crop ? -crop.x / crop.width : 0, inch(width)),
    ImgOffsetY: of('Height', crop ? -(crop.naturalHeight - crop.y - crop.height) / crop.height : 0, inch(height)),
  };
}

const FRAME_LINE = '#bbbbbb', FRAME_NAME = '#999999', FRAME_SIZE = 14, FRAME_CORNER = 8;
const frameName = ({ raw }: Element): string => (typeof raw['name'] === 'string' && raw['name'] ? raw['name'] : raw['type'] === 'magicframe' ? 'AI Frame' : 'Frame');

function framed(element: Element, id: string): Built {
  const base = newShape(id, { outline: 'rect', x: 0, y: 0, width: element.width * 0.75, height: element.height * 0.75 }, own), name = clean(frameName(element)), wide = inch(element.width), letters: Letters = { text: name, size: FRAME_SIZE, font: 2, line: 1.25, align: 'left', anchor: 'bottom', grows: true, isBroken: false };
  return {
    shape: {
      ...base, name: `Frame.${id}`, text: richText(name),
      cells: {
        ...base.cells, ...placed(element), ...lineCells({ ...element, stroke: FRAME_LINE, strokeWidth: 2, dash: 'solid', roughness: 0 }), FillPattern: number(0), Rounding: points(FRAME_CORNER), ...locks(element), ...anchored(letters),
        TxtPinX: of('Width', 0, wide), TxtPinY: of('Height', 1, inch(element.height)), TxtLocPinX: number(0), TxtLocPinY: number(0), TxtWidth: { value: Math.max(inch(8 * name.length), wide), formula: 'TEXTWIDTH(TheText)' }, TxtHeight: { value: inch(FRAME_SIZE * 1.25 + 4), formula: 'TEXTHEIGHT(TheText,TxtWidth)' }, TxtAngle: number(0),
        LeftMargin: points(0), RightMargin: points(0), TopMargin: points(0), BottomMargin: points(4),
      },
      sections: { ...base.sections, ...letterSections(letters, { ...element, stroke: FRAME_NAME }), User: { rows: { msvStructureType: { cells: { Value: { value: 'Container', unit: 'STR' } } }, boardFrame: { cells: { Value: { value: 1 } } } } }, ...linkRow(element) },
    },
    box: boxAround(cornersOf(element)), isLine: false, grows: false,
  };
}

function written(element: Element, id: string): Built {
  const letters = lettersOf(element), base = newShape(id, { outline: 'text', x: 0, y: 0, width: element.width * 0.75, height: element.height * 0.75 }, own), text = clean(letters.text), { grows } = letters;
  const pin: Spot = [ALIGNS[letters.align] / 2, grows ? 0 : 0.5], where = placed(element, pin);
  return {
    shape: {
      ...base, ...(text && { text: richText(text) }),
      cells: {
        ...base.cells, ...where, ...(grows && { Width: { ...where['Width']!, formula: 'TEXTWIDTH(TheText)' }, Height: { ...where['Height']!, formula: 'TEXTHEIGHT(TheText,Width)' } }), ...anchored(letters), ...locks(element),
        SketchSeed: number(element.seed),
      },
      sections: { ...base.sections, ...letterSections(letters, element), ...linkRow(element) },
    },
    box: boxAround(cornersOf(element)), isLine: false, grows,
  };
}

// ---- lines ----

const isCurved = ({ kind, raw, roundness }: Element): boolean => kind !== 'pen' && roundness !== undefined && raw['elbowed'] !== true;
const NEAR = 8;                            // units between the ends of a line that is taken for closed

// The box around the curve through the points, which it is turned about the middle of.
function aroundWay(spots: readonly Spot[], curved: boolean): { readonly left: number; readonly top: number; readonly right: number; readonly bottom: number } {
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  const look = (x: number, y: number): void => { left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); bottom = Math.max(bottom, y); };
  for (const [x, y] of spots) look(x, y);
  if (curved && spots.length > 2) {
    let from: Point = { x: spots[0]![0], y: spots[0]![1] };
    for (const [one, two, to] of curveThrough(spots.map(([x, y]) => ({ x, y })))) {
      for (let k = 1; k < 16; k++) { const t = k / 16, s = 1 - t; look(s * s * s * from.x + 3 * s * s * t * one.x + 3 * s * t * t * two.x + t * t * t * to.x, s * s * s * from.y + 3 * s * s * t * one.y + 3 * s * t * t * two.y + t * t * t * to.y); }
      from = to;
    }
  }
  return { left, top, right, bottom };
}

// Where the points of a line are on the page, in units.
export function spotsOf(element: Element): readonly Spot[] {
  const { x, y, angle } = element, all = element.points.map(([right, down]): Spot => [x + right, y + down]);
  if (!angle) return all;
  const { left, top, right, bottom } = aroundWay(all, isCurved(element)), middle: Spot = [(left + right) / 2, (top + bottom) / 2];
  return all.map((spot) => turn(spot, middle, angle));
}

const HEADS: Readonly<Record<string, Head>> = { dot: 'circle', crowfoot_one: 'bar', cardinality_one: 'bar', crowfoot_many: 'cardinality_many', crowfoot_one_or_many: 'cardinality_one_or_many' };
const headNumber = (head: string | undefined): number => (head === undefined ? 0 : entryOf(HEAD_NUMBERS, entryOf(HEADS, head) ?? head) ?? HEAD_NUMBERS.arrow);

const NARROWEST = 11, WIDEST = 0.7;        // of a text on an arrow: by the size of its letters, and of the arrow's width
const ELBOW = 16;                          // units: how round the corners of an arrow with corners are

function led(element: Element, id: string, { label }: Around): Built {
  const spots = spotsOf(element), [bx, by] = spots[0]!, [ex, ey] = spots.at(-1)!, isElbow = element.kind === 'arrow' && element.raw['elbowed'] === true, letters = label && lettersOf(label), text = letters && clean(letters.text), curved = isCurved(element);
  const way: Way = { points: spots.map(([x, y]) => ({ x: inch(x - bx), y: inch(by - y) })), curved }, end = way.points.at(-1)!, base = newLine(id, { from: [0, 0], to: [0, 0], ...(element.kind === 'arrow' && { route: isElbow ? 'corners' : 'straight' }), ...(text && { text }) }, own), middle = midOf(way);
  const begins = { BeginX: exact(inch(bx)), BeginY: exact(up(by)), EndX: exact(inch(ex)), EndY: exact(up(ey)) };
  const common: Cells = {
    ...base.cells, ...begins, ...lineCells(element), ...fillCells(element), ...locks(element), BeginArrow: number(headNumber(headIn(element, 'start'))), EndArrow: number(headNumber(headIn(element, 'end'))), ...(curved && { ConLineRouteExt: number(2) }),
    ...(isElbow && { Rounding: points(ELBOW) }), ...(letters && anchored(letters)),
  }, valued = (name: string, value: number): Record<string, Cell> => ({ [name]: { ...entryOf(common, name), value: rounded(value) } });
  const box = boxAround(spots), sections = { ...base.sections, ...linkRow(element), ...(letters && letterSections(letters, label)) }, shape = { ...base, name: base.name ?? `Line.${id}` };
  if (element.kind === 'line') {
    const long = Math.hypot(end.x, end.y);
    return { shape: { ...shape, cells: { ...common, ...valued('PinX', inch((bx + ex) / 2)), ...valued('PinY', up((by + ey) / 2)), ...valued('Width', long), ...valued('LocPinX', long / 2), ...valued('Angle', Math.atan2(end.y, end.x)) }, sections: { ...sections, Geometry1: { ...sections['Geometry1']!, rows: straightRows(long) } } }, box, isLine: true, grows: false };
  }
  // A text that somebody has moved along its arrow stays there
  const at = label ? { x: inch(label.x + label.width / 2 - bx), y: inch(by - label.y - label.height / 2) } : middle, wide = label ? inch(label.width) : 0, high = label ? inch(label.height) : 0, most = letters && inch(Math.max(WIDEST * (Math.max(...spots.map(([x]) => x)) - Math.min(...spots.map(([x]) => x))), NARROWEST * letters.size));
  const control = sections['Control']!, position = control.rows['TextPosition']!;
  return {
    shape: {
      ...shape, cells: {
        ...common, ...(isElbow ? {} : { ...BENT, ...(curved && { ConLineRouteExt: number(2) }) }), ...Object.fromEntries(([['PinX', inch((bx + ex) / 2)], ['PinY', up((by + ey) / 2)], ['Width', end.x], ['Height', end.y], ['LocPinX', end.x / 2], ['LocPinY', end.y / 2]] as const).map(([name, value]): [string, Cell] => [name, { ...(isElbow ? common[name] : BENT[name]), value: rounded(value) }])),
        ...valued('TxtPinX', at.x), ...valued('TxtPinY', at.y), ...(label && { TxtWidth: { value: wide, formula: letters!.isBroken ? `MIN(TEXTWIDTH(TheText),${most})` : 'TEXTWIDTH(TheText)' }, TxtHeight: { value: high, formula: 'TEXTHEIGHT(TheText,TxtWidth)' }, TxtLocPinX: of('TxtWidth', 0.5, wide), TxtLocPinY: of('TxtHeight', 0.5, high) }),
        LeftMargin: points(0), RightMargin: points(0), TopMargin: points(0), BottomMargin: points(0),
      },
      sections: { ...sections, Control: { rows: { TextPosition: { cells: { ...position.cells, X: number(at.x), Y: number(at.y) } } } }, Geometry1: { ...sections['Geometry1']!, rows: numbered(wayRows(way)) } },
    },
    box, isLine: true, grows: false,
  };
}
const numbered = <T>(rows: readonly T[]): Record<string, T> => Object.fromEntries(rows.map((row, i) => [String(i + 1), row]));
const straightRows = (long: number) => numbered([{ type: 'MoveTo', cells: { X: of('Width', 0, long), Y: number(0) } }, { type: 'LineTo', cells: { X: of('Width', 1, long), Y: number(0) } }]);

const hex = (pressures: readonly number[]): string => pressures.map((one) => Math.round(one * 255).toString(16).padStart(2, '0')).join('');

// Lines of several points, and strokes of a pen: they are made larger like any other shape.
function drawn(element: Element, id: string): Built {
  const { kind, x, y, points: spots, angle } = element, curved = isCurved(element), all = spots.map(([right, down]): Spot => [x + right, y + down]), { left, top, right, bottom } = aroundWay(all, false), width = right - left, height = bottom - top;
  const inner = aroundWay(all, curved), middle: Spot = [(inner.left + inner.right) / 2, (inner.top + inner.bottom) / 2], pin: Spot = [width ? (middle[0] - left) / width : 0.5, height ? (middle[1] - top) / height : 0.5], first = all[0]!, last = all.at(-1)!;
  const isLoop = all.length > 2 && Math.hypot(first[0] - last[0], first[1] - last[1]) <= NEAR, rows = shareRows({ points: all.map(([px, py]) => ({ x: inch(px - left), y: inch(bottom - py) })), curved }, inch(width), inch(height)), pressures = kind === 'pen' ? pressuresOf(element) : undefined;
  const base = newShape(id, { path: [], x: 0, y: 0, width: width * 0.75, height: height * 0.75, name: kind === 'pen' ? FREEHAND : `Line.${id}` }, own);
  return {
    shape: {
      ...base, cells: { ...base.cells, ...placed({ ...element, x: left, y: top, width, height }, pin), PinX: exact(inch(middle[0])), PinY: exact(up(middle[1])), ...lineCells(element), ...fillCells(element), ...(kind === 'line' && { BeginArrow: number(headNumber(headIn(element, 'start'))), EndArrow: number(headNumber(headIn(element, 'end'))) }), ...locks(element) },
      sections: {
        Geometry1: { cells: cells({ NoFill: isLoop ? 0 : 1, NoLine: 0, NoShow: 0, NoSnap: 0, NoQuickDrag: 0 }), rows: numbered(rows) },
        ...(pressures && { User: { rows: { boardPen: { cells: { Value: { value: pressures === 'even' ? pressures : hex(pressures), unit: 'STR' } } } } } }), ...linkRow(element),
      },
    },
    box: boxAround(angle ? all.map((spot) => turn(spot, middle, angle)) : all), isLine: false, grows: false,
  };
}

export function shapeOf(element: Element, id: string, around: Around = {}): Built {
  switch (element.kind) {
    case 'text': return written(element, id);
    case 'frame': return framed(element, id);
    case 'arrow': return led(element, id, around);
    case 'line': return element.points.length > 2 ? drawn(element, id) : led(element, id, around);
    case 'pen': return drawn(element, id);
    default: return standing(element, id, around);
  }
}
