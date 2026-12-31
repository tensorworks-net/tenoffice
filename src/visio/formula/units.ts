// The units of cells and formulas, by the names that files give them.
import { entryOf } from '../../core/entries.ts';

export type Dimension = 'length' | 'area' | 'angle' | 'time' | 'part' | 'currency';

export interface Unit {
  readonly dimension: Dimension;
  readonly size: number;                   // of one, in inches or square ones, radians, days or as a fraction of 1
  readonly shown: string;                  // behind a number: '3 mm'
}

const MM = 1 / 25.4, POINT = 1 / 72, DIDOT = MM * 0.375; // as Visio has it, rounded from 1/2660 of a meter
const length = (size: number, shown: string): Unit => ({ dimension: 'length', size, shown });
const angle = (size: number, shown: string): Unit => ({ dimension: 'angle', size, shown });
const time = (size: number, shown: string): Unit => ({ dimension: 'time', size, shown });

export const UNITS: Readonly<Record<string, Unit>> = {
  IN: length(1, ' in.'), IN_F: length(1, ' in.'), FT: length(12, ' ft.'), F_I: length(12, ' ft.'), YD: length(36, ' yd.'), MI: length(63360, ' mi.'), MI_F: length(63360, ' mi.'), NM: length(1852000 * MM, ' nm.'),
  MM: length(MM, ' mm'), CM: length(10 * MM, ' cm'), M: length(1000 * MM, ' m'), KM: length(1e6 * MM, ' km'),
  PT: length(POINT, ' pt'), P: length(12 * POINT, ' p'), P_PT: length(12 * POINT, ' p'), D: length(DIDOT, ' d'), C: length(12 * DIDOT, ' c'), C_D: length(12 * DIDOT, ' c'),
  AC: { dimension: 'area', size: 6272640, shown: ' acre' }, HA: { dimension: 'area', size: (1e5 * MM) ** 2, shown: ' ha' },
  // The unit of the page, of the drawing and of text, whatever these are: the number is of inches all the same
  DP: length(1, ' in.'), DL: length(1, ' in.'), DT: length(1, ' in.'),
  DEG: angle(Math.PI / 180, ' deg.'), RAD: angle(1, ' rad.'), DA: angle(1, ' rad.'), AD: angle(Math.PI / 180, ' deg.'), AM: angle(Math.PI / 10800, "'"), AS: angle(Math.PI / 648000, '"'),
  DE: time(1, ' ed.'), ED: time(1, ' ed.'), EW: time(7, ' ew.'), EH: time(1 / 24, ' eh.'), EM: time(1 / 1440, ' em.'), ES: time(1 / 86400, ' es.'), DATE: time(1, ''),
  CY: { dimension: 'currency', size: 1, shown: '$' },
  PER: { dimension: 'part', size: 0.01, shown: '%' },
};

// The one of a cell. That of other areas and of volumes has a power, 'CM^2', which files do not have a name for.
export function unitNamed(name = ''): Unit | undefined {
  if (!name.includes('^')) return entryOf(UNITS, name);
  const [base = '', power] = name.split('^'), unit = entryOf(UNITS, base);
  return unit && power ? { ...unit, size: unit.size ** Number(power), shown: `${unit.shown}^${power}` } : unit;
}
export const unitInFile = (name: string | undefined): string | undefined => (name?.includes('^') ? undefined : name);

// What people and FORMATEX write for them besides.
const OTHERS: Readonly<Record<string, string>> = {
  '%': 'PER', '"': 'IN', '\'': 'FT', '°': 'DEG', INCH: 'IN', INCHES: 'IN', 'IN.': 'IN', FEET: 'FT', FOOT: 'FT', 'FT.': 'FT', 'FEET/INCH': 'F_I', YARD: 'YD', YARDS: 'YD', MILE: 'MI', MILES: 'MI',
  MILLIMETER: 'MM', MILLIMETERS: 'MM', CENTIMETER: 'CM', CENTIMETERS: 'CM', METER: 'M', METERS: 'M', KILOMETER: 'KM', KILOMETERS: 'KM', POINT: 'PT', POINTS: 'PT', PICA: 'P', PICAS: 'P',
  '$': 'CY', ACRE: 'AC', ACRES: 'AC', HECTARES: 'HA', PICAPOINTS: 'P_PT', 'CICERO/DIDOT': 'C_D', '˚': 'AD',
  DEGREE: 'DEG', DEGREES: 'DEG', 'DEG.': 'DEG', RADIAN: 'RAD', RADIANS: 'RAD', 'RAD.': 'RAD', PERCENT: 'PER',
};

export function unitOf(name: string): Unit | undefined {
  const upper = name.trim().toUpperCase();
  if (upper.startsWith('SQ ')) return unitNamed(`${upper.slice(3)}^2`);
  return entryOf(UNITS, upper) ?? entryOf(UNITS, entryOf(OTHERS, upper) ?? '');
}

const names = new Map(Object.entries(UNITS).map(([name, unit]) => [unit, name]));
export const unitName = (unit: Unit): string => names.get(unit)!;

// Callers asking only for the number need not carry its display unit through a calculation.
export interface ResultUnit { name?: string | undefined }

const NUMBER = /^([-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][-+]?\d+)?)\s*([^\s\d]{0,12})$/;
const FRACTION = /^([-+]?)(?:(\d+)\s+)?(\d+)\s*\/\s*(\d+)\s*([^\s\d]{0,12})$/;
const FEET = /^([-+]?)(\d+(?:\.\d*)?)\s*(?:ft\.?|feet|foot|')/i;

function measurement(text: string, inches = false, result?: ResultUnit): number | undefined {
  const plain = NUMBER.exec(text);
  const fraction = !plain && text.includes('/') ? FRACTION.exec(text) : undefined;
  if (!plain && (!fraction || !Number(fraction[4]))) return undefined;
  const name = plain ? plain[2] : fraction![5], unit = name ? unitOf(name) : undefined;
  if (name && !unit || inches && unit !== UNITS['IN']) return undefined;
  const number = plain ? Number(plain[1]) : (fraction![1] === '-' ? -1 : 1) * (Number(fraction![2] ?? 0) + Number(fraction![3]) / Number(fraction![4]));
  const value = number * (unit?.size ?? 1);
  if (result && unit && Number.isFinite(value)) result.name = unitName(unit);
  return Number.isFinite(value) ? value : undefined;
}

// The number in a text, with its unit if it has one. Nothing else may be in it.
export function toNumber(text: string, result?: ResultUnit): number | undefined {
  const clean = text.trim(), simple = measurement(clean, false, result);
  if (simple !== undefined) return simple;
  const feet = FEET.exec(clean);
  if (!feet) return /^true$/i.test(clean) ? 1 : /^false$/i.test(clean) ? 0 : undefined;
  const rest = clean.slice(feet[0].length).trimStart().replace(/^-\s*/, '');
  const inches = /^[\d.]/.test(rest) ? measurement(rest, true) : undefined;
  const value = Number(feet[2]) * 12 + (inches ?? 0);
  if (inches === undefined || !Number.isFinite(value)) return undefined;
  if (result) result.name = 'F_I';
  return feet[1] === '-' ? -value : value;
}
