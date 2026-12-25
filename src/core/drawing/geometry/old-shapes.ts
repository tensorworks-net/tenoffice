// The shape types of VML (o:spt, `#_x0000_t13`) and of the binary drawings (MS-ODRAW MSOSPT), as DrawingML's presets.
//
// Most have one of the same look, but count its adjustments differently: the old ones in 21600ths of the width or the
// height, from the top left; the new ones in 100000ths, usually of the shorter side, from wherever is handy. All are
// linear for a given size, so the table has them as expressions, and going back is solving the equations.
import { entryOf } from '../../entries.ts';
import type { Geometry } from '../model.ts';
import { customGeometry, parseOldFormula, parseOldPath } from './old-geometry.ts';
import { PRESET_SHAPES } from './preset-shapes.ts';

// preset | the old adjustments a, b, c… where the file has none | the preset's adjustments, each with what the old one
// is a part of and what the new one is (w: width, h: height, s: the shorter), or `angle`. A ~ is for upside down.
const SHAPES: Readonly<Record<number, string>> = {
  1: 'rect', 2: 'roundRect|3600|a s/s', 3: 'ellipse', 4: 'diamond', 5: 'triangle|10800|a w/w', 6: 'rtTriangle',
  7: 'parallelogram|5400|a w/s', 8: 'trapezoid~|5400|a w/s', 9: 'hexagon|5400|a w/s', 10: 'octagon|6326|a s/s', 11: 'plus|5400|a s/s', 12: 'star5',
  13: 'rightArrow|16200,5400|21600-2b h/h;21600-a w/s', 14: 'rightArrow|16200,5400|21600-2b h/h;21600-a w/s', 15: 'homePlate|16200|21600-a w/s',
  16: 'cube|5400|a s/s', 17: 'wedgeRoundRectCallout|1350,25920|a-10800 w/w;b-10800 h/h;3600 s/s', 18: 'star16|2700|10800-a s/s',
  20: 'line', 21: 'plaque|3600|a s/s', 22: 'can|5400|a h/s', 23: 'donut|5400|a s/s',
  32: 'straightConnector1', 33: 'bentConnector2', 34: 'bentConnector3|10800|a w/w', 35: 'bentConnector4|10800,10800|a w/w;b h/h',
  36: 'bentConnector5|10800,10800,10800|a w/w;b h/h;c w/w', 37: 'curvedConnector2', 38: 'curvedConnector3|10800|a w/w',
  39: 'curvedConnector4|10800,10800|a w/w;b h/h', 40: 'curvedConnector5|10800,10800,10800|a w/w;b h/h;c w/w',
  41: 'callout1|-8280,24300,-1800,4050|d h/h;c w/w;b h/h;a w/w',
  42: 'callout2|-10080,24300,-3600,4050,-1800,4050|f h/h;e w/w;d h/h;c w/w;b h/h;a w/w',
  43: 'callout3|23400,24400,25200,21600,25200,4050,23400,4050|h h/h;g w/w;f h/h;e w/w;d h/h;c w/w;b h/h;a w/w',
  44: 'accentCallout1|-8280,24300,-1800,4050|d h/h;c w/w;b h/h;a w/w',
  45: 'accentCallout2|-10080,24300,-3600,4050,-1800,4050|f h/h;e w/w;d h/h;c w/w;b h/h;a w/w',
  46: 'accentCallout3|23400,24400,25200,21600,25200,4050,23400,4050|h h/h;g w/w;f h/h;e w/w;d h/h;c w/w;b h/h;a w/w',
  47: 'borderCallout1|-8280,24300,-1800,4050|d h/h;c w/w;b h/h;a w/w',
  48: 'borderCallout2|-10080,24300,-3600,4050,-1800,4050|f h/h;e w/w;d h/h;c w/w;b h/h;a w/w',
  49: 'borderCallout3|23400,24400,25200,21600,25200,4050,23400,4050|h h/h;g w/w;f h/h;e w/w;d h/h;c w/w;b h/h;a w/w',
  50: 'accentBorderCallout1|-8280,24300,-1800,4050|d h/h;c w/w;b h/h;a w/w',
  51: 'accentBorderCallout2|-10080,24300,-3600,4050,-1800,4050|f h/h;e w/w;d h/h;c w/w;b h/h;a w/w',
  52: 'accentBorderCallout3|23400,24400,25200,21600,25200,4050,23400,4050|h h/h;g w/w;f h/h;e w/w;d h/h;c w/w;b h/h;a w/w',
  53: 'ribbon|5400,2700|b h/h;21600-2a w/w', 54: 'ribbon2|5400,18900|21600-b h/h;21600-2a w/w', 55: 'chevron|16200|21600-a w/s',
  56: 'pentagon', 57: 'noSmoking|2700|a s/s', 58: 'star8|2538|10800-a w/w', 59: 'star16|2700|10800-a w/w', 60: 'star32|2700|10800-a w/w',
  61: 'wedgeRectCallout|1350,25920|a-10800 w/w;b-10800 h/h', 62: 'wedgeRoundRectCallout|1350,25920|a-10800 w/w;b-10800 h/h;3600 s/s',
  63: 'wedgeEllipseCallout|1350,25920|a-10800 w/w;b-10800 h/h', 64: 'wave|2809,10800|a h/h;b-10800 w/w', 65: 'foldedCorner|18900|21600-a s/s',
  66: 'leftArrow|5400,5400|21600-2b h/h;a w/s', 67: 'downArrow|16200,5400|21600-2b w/w;21600-a h/s', 68: 'upArrow|5400,5400|21600-2b w/w;a h/s',
  69: 'leftRightArrow|4320,5400|21600-2b h/h;a w/s', 70: 'upDownArrow|5400,4320|21600-2a w/w;b h/s', 71: 'irregularSeal1', 72: 'irregularSeal2',
  73: 'lightningBolt', 74: 'heart', 75: 'rect', 76: 'quadArrow|6480,8640,4320|21600-2b s/s;10800-a s/s;c s/s',
  77: 'leftArrowCallout|7200,5400,3600,8100|21600-2d h/s;10800-b h/s;c w/s;21600-a w/w',
  78: 'rightArrowCallout|14400,5400,18000,8100|21600-2d h/s;10800-b h/s;21600-c w/s;a w/w',
  79: 'upArrowCallout|7200,5400,3600,8100|21600-2d w/s;10800-b w/s;c h/s;21600-a h/h',
  80: 'downArrowCallout|14400,5400,18000,8100|21600-2d w/s;10800-b w/s;21600-c h/s;a h/h',
  81: 'leftRightArrowCallout|5400,5500,2700,8100|21600-2d h/s;10800-b h/s;c w/s;21600-2a w/w',
  82: 'upDownArrowCallout|5400,5500,2700,8100|21600-2d w/s;10800-b w/s;c h/s;21600-2a h/h',
  83: 'quadArrowCallout|5400,8100,2700,9450|21600-2d s/s;10800-b s/s;c s/s;21600-2a w/w',
  84: 'bevel|2700|a s/s', 85: 'leftBracket|1800|a h/s', 86: 'rightBracket|1800|a h/s', 87: 'leftBrace|1800,10800|a h/s;b h/h',
  88: 'rightBrace|1800,10800|a h/s;b h/h', 89: 'leftUpArrow|9257,18514,6171|2b-a-21600 s/s;10800-0.5a s/s;c s/s',
  90: 'bentUpArrow|9257,18514,7200|2b-a-21600 w/s;10800-0.5a w/s;c h/s', 91: 'bentArrow|15126,2912|12158-2b h/s;6079 h/s;21600-a w/s;9450 s/s',
  92: 'star24|2700|10800-a w/w', 93: 'stripedRightArrow|16200,5400|21600-2b h/h;21600-a w/s', 94: 'notchedRightArrow|16200,5400|21600-2b h/h;21600-a w/s',
  95: 'blockArc|11796480,5400|a angle;11796480-a angle;10800-b s/s', 96: 'smileyFace|17520|a-16515 h/h', 97: 'verticalScroll|2700|a s/s',
  98: 'horizontalScroll|2700|a s/s', 101: 'uturnArrow||6110 w/s;5937 w/s;5975 h/s;9250 w/s;14285 h/h',
  102: 'curvedRightArrow|12960,19440,14400|2b-a-21600 h/s;21600-a h/s;21600-c w/s', 103: 'curvedLeftArrow|12960,19440,7200|2b-a-21600 h/s;21600-a h/s;c w/s',
  104: 'curvedUpArrow|12960,19440,7200|2b-a-21600 w/s;21600-a w/s;c h/s', 105: 'curvedDownArrow|12960,19440,14400|2b-a-21600 w/s;21600-a w/s;21600-c h/s',
  106: 'cloudCallout|1350,25920|a-10800 w/w;b-10800 h/h', 107: 'ellipseRibbon|5400,5400,18900|b h/h;21600-2a w/w;21600-c h/h',
  108: 'ellipseRibbon2|5400,16200,2700|21600-b h/h;21600-2a w/w;c h/h',
  109: 'flowChartProcess', 110: 'flowChartDecision', 111: 'flowChartInputOutput', 112: 'flowChartPredefinedProcess', 113: 'flowChartInternalStorage',
  114: 'flowChartDocument', 115: 'flowChartMultidocument', 116: 'flowChartTerminator', 117: 'flowChartPreparation', 118: 'flowChartManualInput',
  119: 'flowChartManualOperation', 120: 'flowChartConnector', 121: 'flowChartPunchedCard', 122: 'flowChartPunchedTape', 123: 'flowChartSummingJunction',
  124: 'flowChartOr', 125: 'flowChartCollate', 126: 'flowChartSort', 127: 'flowChartExtract', 128: 'flowChartMerge', 129: 'flowChartOfflineStorage',
  130: 'flowChartOnlineStorage', 131: 'flowChartMagneticTape', 132: 'flowChartMagneticDisk', 133: 'flowChartMagneticDrum', 134: 'flowChartDisplay',
  135: 'flowChartDelay', 176: 'flowChartAlternateProcess', 177: 'flowChartOffpageConnector',
  178: 'callout1|-1800,24300,-1800,4050|d h/h;c w/w;b h/h;a w/w', 179: 'accentCallout1|-1800,24300,-1800,4050|d h/h;c w/w;b h/h;a w/w',
  180: 'borderCallout1|-1800,24300,-1800,4050|d h/h;c w/w;b h/h;a w/w', 181: 'accentBorderCallout1|-1800,24300,-1800,4050|d h/h;c w/w;b h/h;a w/w',
  182: 'leftRightUpArrow|6480,8640,6171|21600-2b s/s;10800-a s/s;c s/s', 183: 'sun|5400|a w/w', 184: 'moon|10800|a w/s',
  185: 'bracketPair|3600|a s/s', 186: 'bracePair|1800|a s/s', 187: 'star4|8100|10800-a w/w', 188: 'doubleWave|1404,10800|a h/h;b-10800 w/w',
  189: 'actionButtonBlank', 190: 'actionButtonHome', 191: 'actionButtonHelp', 192: 'actionButtonInformation', 193: 'actionButtonForwardNext',
  194: 'actionButtonBackPrevious', 195: 'actionButtonEnd', 196: 'actionButtonBeginning', 197: 'actionButtonReturn', 198: 'actionButtonDocument',
  199: 'actionButtonSound', 200: 'actionButtonMovie', 201: 'rect', 202: 'rect',
};

// Text in the shape of something (WordArt): the same for DrawingML's text warps.
const WARPS: Readonly<Record<number, string>> = {
  24: 'textPlain|10800|a w/w', 25: 'textStop|4800|a h/h', 26: 'textTriangle|10800|a h/h', 27: 'textCanDown|3086|a h/h', 28: 'textWave1|2809,10800|a h/h;b-10800 w/w',
  29: 'textArchUpPour|11796480,5400|a angle;2b s/s', 30: 'textCanDown|3086|a h/h', 31: 'textArchUp|11796480|a angle',
  136: 'textPlain|10800|a w/w', 137: 'textStop|4800|a h/h', 138: 'textTriangle|10800|a h/h', 139: 'textTriangleInverted|10800|a h/h',
  140: 'textChevron|5400|a h/h', 141: 'textChevronInverted|16200|a h/h', 142: 'textRingInside|13500|a h/h', 143: 'textRingOutside|13500|a h/h',
  144: 'textArchUp|11796480|a angle', 145: 'textArchDown|0|a angle', 146: 'textCircle|-11730944|a angle', 147: 'textButton|11796480|a angle',
  148: 'textArchUpPour|11796480,5400|a angle;2b s/s', 149: 'textArchDownPour|0,5400|a angle;2b s/s', 150: 'textCirclePour|-11730944,5400|a angle;2b s/s',
  151: 'textButtonPour|11796480,5400|a angle;2b s/s', 152: 'textCurveUp|9931|a h/h', 153: 'textCurveDown|9931|a h/h',
  154: 'textCascadeUp|9600|a h/h', 155: 'textCascadeDown|9600|a h/h', 156: 'textWave1|2809,10800|a h/h;b-10800 w/w', 157: 'textWave2|2809,10800|a h/h;b-10800 w/w',
  158: 'textDoubleWave1|1404,10800|a h/h;b-10800 w/w', 159: 'textWave4|1404,10800|a h/h;b-10800 w/w', 160: 'textInflate|2945|a h/h', 161: 'textDeflate|4050|a h/h',
  162: 'textInflateBottom|14706|a h/h', 163: 'textDeflateBottom|11796|a h/h', 164: 'textInflateTop|6894|a h/h', 165: 'textDeflateTop|9804|a h/h',
  166: 'textDeflateInflate|6054|a h/h', 167: 'textDeflateInflateDeflate|6054|a h/h', 168: 'textFadeRight|7200|a h/h', 169: 'textFadeLeft|7200|a h/h',
  170: 'textFadeUp|7200|a w/w', 171: 'textFadeDown|7200|a w/w', 172: 'textSlantUp|12000|a h/h', 173: 'textSlantDown|9600|a h/h',
  174: 'textCanUp|18514|a h/h', 175: 'textCanDown|3086|a h/h',
};

// What has no preset that looks like it: old adjustments | formulas | path, as in VML.
const CIRCULAR_ARROW = '-11796480,0,5400|sum 0 0 #0;sum #1 0 #0;sumangle @1 360 0;if @1 @1 @2;sum 0 0 @3;sum 0 0 #1;prod #2 1 2;sum @6 5400 0;'
  + 'cos 13500 #1;sin 13500 #1;sum #2 0 2700;cos @10 #1;sin @10 #1;cos @7 #1;sin @7 #1;sin 5400 #1;cos 5400 #1;'
  + 'sum @13 10800 @15;sum @14 @16 -10800;sum @8 10800 0;sum @9 10800 0;sum @11 10800 0;sum @12 10800 0'
  + '|al10800,10800,10800,10800@0@4l@19@20@17@18@21@22ae10800,10800#2#2@5@3xe';
const OUTLINES: Readonly<Record<number, string>> = {
  // An arc of a circle around #2, #3; the pie under it is filled but not drawn
  19: '-5898240,0,0,21600|sum 0 0 #0;sum #1 0 #0;sumangle @1 360 0;if @1 @1 @2;sum 0 0 @3|al#2#3,21600,21600@0@4nfeal#2#3,21600,21600@0@4l#2#3nsxe',
  99: CIRCULAR_ARROW,
  100: CIRCULAR_ARROW,
};

export const CONNECTORS: ReadonlySet<number> = new Set([32, 33, 34, 35, 36, 37, 38, 39, 40]);
export const isOldWordArt = (type: number): boolean => type in WARPS;

// ---- from the old types ----

export interface OldShape {
  readonly geometry: Geometry;
  readonly upsideDown?: true;              // the preset is the old shape turned over
}
type Adjustments = readonly (number | undefined)[];
interface Size { readonly width: number; readonly height: number }

// What an old type looks like; undefined for what is no shape by itself (0, for those that bring their outline).
export function readOldShape(type: number, adjust: Adjustments = [], size?: Size): OldShape | undefined {
  if (OUTLINES[type]) return { geometry: { custom: oldOutline(OUTLINES[type], adjust) } };
  const row = SHAPES[type];
  if (row === undefined) return undefined;
  const { preset, upsideDown } = parseRow(row), converted = convert(row, adjust, size, adjustmentsOf(entryOf(PRESET_SHAPES, preset)));
  return { geometry: { preset, ...(converted && { adjust: converted }) }, ...(upsideDown && { upsideDown }) };
}

// The warp of old WordArt, as `TextBody.warp` has it.
export function readOldWarp(type: number, adjust: Adjustments = [], size?: Size): { readonly preset: string; readonly adjust?: Readonly<Record<string, number>> } | undefined {
  const row = WARPS[type];
  if (row === undefined) return undefined;
  const converted = convert(row, adjust, size);
  return { preset: parseRow(row).preset, ...(converted && { adjust: converted }) };
}

function oldOutline(row: string, adjust: Adjustments) {
  const [defaults, formulas, path] = row.split('|') as [string, string, string];
  return customGeometry({
    adjust: defaults.split(',').map((value, i) => adjust[i] ?? Number(value)),
    formulas: formulas.split(';').map(parseOldFormula),
    path: parseOldPath(path),
  });
}

// ---- and back ----

const typesOf = (rows: Readonly<Record<number, string>>): ReadonlyMap<string, number> => {
  const types = new Map<string, number>();
  for (const [type, row] of Object.entries(rows)) { // the first is the usual one, but not for the obsolete types up to 31
    const { preset } = parseRow(row), known = types.get(preset);
    if (known === undefined || (known > 13 && known < 32)) types.set(preset, Number(type));
  }
  return types;
};
let shapeTypes: ReadonlyMap<string, number> | undefined, warpTypes: ReadonlyMap<string, number> | undefined;

export interface OldType {
  readonly type: number;
  readonly adjust: readonly number[];
  readonly upsideDown?: true;
}

// The old type for a preset, or undefined if there was none like it yet.
export function writeOldShape(geometry: Extract<Geometry, { preset: string }>, size?: Size): OldType | undefined {
  const type = (shapeTypes ??= typesOf(SHAPES)).get(geometry.preset);
  if (type === undefined) return undefined;
  const { upsideDown } = parseRow(SHAPES[type]!);
  const adjust = convertBack(SHAPES[type]!, { ...adjustmentsOf(entryOf(PRESET_SHAPES, geometry.preset)), ...geometry.adjust }, size);
  return { type, adjust, ...(upsideDown && { upsideDown }) };
}

export function writeOldWarp(warp: { readonly preset: string; readonly adjust?: Readonly<Record<string, number>> }, size?: Size): OldType | undefined {
  const type = (warpTypes ??= typesOf(WARPS)).get(warp.preset);
  return type === undefined ? undefined : { type, adjust: convertBack(WARPS[type]!, warp.adjust ?? {}, size) };
}

// ---- adjustments ----

interface Term { readonly constant: number; readonly factors: readonly number[]; readonly unit: string }
interface Row { readonly preset: string; readonly upsideDown: boolean; readonly defaults: readonly number[]; readonly terms: readonly Term[] }

function parseRow(row: string): Row {
  const [name, defaults, terms] = row.split('|') as [string, string?, string?];
  return {
    preset: name.replace('~', ''), upsideDown: name.endsWith('~'),
    defaults: defaults ? defaults.split(',').map(Number) : [],
    terms: terms ? terms.split(';').map(parseTerm) : [],
  };
}

// '21600-2b h/s'
function parseTerm(text: string): Term {
  const [expression, unit] = text.split(' ') as [string, string];
  const factors: number[] = Array(8).fill(0);
  let constant = 0;
  for (const [, sign, amount, letter] of expression.matchAll(/([+-]?)([\d.]*)([a-h]?)/g)) {
    if (!amount && !letter) continue;
    const value = Number(amount || 1) * (sign === '-' ? -1 : 1);
    if (letter) factors[letter.charCodeAt(0) - 97] = value;
    else constant += value;
  }
  return { constant, factors, unit };
}

const TURN = 21_600_000;
const turned = (angle: number): number => ((angle % TURN) + TURN) % TURN;

function scale(unit: string, { width, height }: Size = { width: 1, height: 1 }): number {
  if (unit === 'angle') return 60_000 / 65_536;
  const w = Math.abs(width), h = Math.abs(height), lengths: Readonly<Record<string, number>> = { w, h, s: Math.min(w, h) };
  const ratio = entryOf(lengths, unit[0]!)! / entryOf(lengths, unit[2]!)!;
  return (100_000 / 21_600) * (Number.isFinite(ratio) && ratio > 0 ? ratio : 1);
}

const adjustmentsOf = (definition: string | undefined): Record<string, number> =>
  Object.fromEntries((definition?.slice(0, definition.indexOf('|')) || '').split(';').filter(Boolean).map((text) => {
    const [name, value] = text.split(' ') as [string, string];
    return [name, Number(value)];
  }));

// A preset with one adjustment calls it 'adj', and some 'adj1'.
const nameOf = (index: number, { terms }: Row, known: Readonly<Record<string, number>>): string => (terms.length > 1 || (!('adj' in known) && 'adj1' in known) ? `adj${index + 1}` : 'adj');

// Undefined if they are what the preset has anyway.
function convert(row: string, adjust: Adjustments, size: Size | undefined, usual: Readonly<Record<string, number>> = {}): Record<string, number> | undefined {
  const parsed = parseRow(row);
  const old = parsed.defaults.map((value, i) => adjust[i] ?? value);
  let changed = false;
  const result = Object.fromEntries(parsed.terms.map(({ constant, factors, unit }, i) => {
    const step = scale(unit, size), value = old.reduce((sum, each, k) => sum + each * factors[k]!, constant) * step;
    const name = nameOf(i, parsed, usual), whole = Math.round(unit === 'angle' ? turned(value) : value);
    changed ||= !(Math.abs(whole - (entryOf(usual, name) ?? NaN)) <= Math.max(2, step)); // the old ones are whole numbers too, and coarser
    return [name, whole];
  }));
  return changed ? result : undefined;
}

// Solves the equations for the old adjustments by elimination. What they do not say anything about stays as it usually is.
function convertBack(row: string, adjust: Readonly<Record<string, number>>, size: Size | undefined): number[] {
  const parsed = parseRow(row), count = parsed.defaults.length, result = [...parsed.defaults];
  const equations = parsed.terms.flatMap(({ constant, factors, unit }, i) => {
    const value = entryOf(adjust, nameOf(i, parsed, adjust));
    return value === undefined || !factors.some(Boolean) ? [] : [[...factors.slice(0, count), value / scale(unit, size) - constant]];
  });
  const solved: number[][] = [];
  for (let column = 0; column < count; column++) {
    const index = equations.findIndex((equation) => Math.abs(equation[column]!) > 1e-9);
    if (index < 0) continue;
    const [pivot] = equations.splice(index, 1) as [number[]];
    const normal = pivot.map((value) => value / pivot[column]!);
    for (const others of [equations, solved]) for (const equation of others) {
      const factor = equation[column]!;
      normal.forEach((value, k) => { equation[k] = equation[k]! - factor * value; });
    }
    solved[column] = normal;
  }
  solved.forEach((equation, column) => { result[column] = Math.round(equation[count]!); });
  return result;
}
