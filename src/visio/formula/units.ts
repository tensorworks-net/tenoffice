// The units of cells and formulas, by the names that files give them.
import { entryOf } from '../../core/entries.ts';

export type Dimension = 'length' | 'angle' | 'time' | 'part';

export interface Unit {
  readonly dimension: Dimension;
  readonly size: number;                   // of one, in inches, radians, days or as a fraction of 1
  readonly shown: string;                  // behind a number: '3 mm'
}

const MM = 1 / 25.4, POINT = 1 / 72, DIDOT = MM * 0.375972; // 1/2660 of a meter, as France had it
const length = (size: number, shown: string): Unit => ({ dimension: 'length', size, shown });
const angle = (size: number, shown: string): Unit => ({ dimension: 'angle', size, shown });
const time = (size: number, shown: string): Unit => ({ dimension: 'time', size, shown });

export const UNITS: Readonly<Record<string, Unit>> = {
  IN: length(1, ' in.'), IN_F: length(1, ' in.'), FT: length(12, ' ft.'), F_I: length(12, ' ft.'), YD: length(36, ' yd.'), MI: length(63360, ' mi.'), MI_F: length(63360, ' mi.'), NM: length(1852000 * MM, ' nm.'),
  MM: length(MM, ' mm'), CM: length(10 * MM, ' cm'), M: length(1000 * MM, ' m'), KM: length(1e6 * MM, ' km'),
  PT: length(POINT, ' pt'), P: length(12 * POINT, ' p'), P_PT: length(12 * POINT, ' p'), D: length(DIDOT, ' d'), C: length(12 * DIDOT, ' c'), C_D: length(12 * DIDOT, ' c'),
  // The unit of the page, of the drawing and of text, whatever these are: the number is of inches all the same
  DP: length(1, ' in.'), DL: length(1, ' in.'), DT: length(1, ' in.'),
  DEG: angle(Math.PI / 180, ' deg.'), RAD: angle(1, ' rad.'), DA: angle(1, ' rad.'), AD: angle(Math.PI / 180, ' deg.'), AM: angle(Math.PI / 10800, "'"), AS: angle(Math.PI / 648000, '"'),
  DE: time(1, ' ed.'), ED: time(1, ' ed.'), EW: time(7, ' ew.'), EH: time(1 / 24, ' eh.'), EM: time(1 / 1440, ' em.'), ES: time(1 / 86400, ' es.'), DATE: time(1, ''),
  PER: { dimension: 'part', size: 0.01, shown: '%' },
};

// What people and FORMATEX write for them besides.
const OTHERS: Readonly<Record<string, string>> = {
  '%': 'PER', '"': 'IN', '\'': 'FT', '°': 'DEG', INCH: 'IN', INCHES: 'IN', 'IN.': 'IN', FEET: 'FT', FOOT: 'FT', 'FT.': 'FT', 'FEET/INCH': 'FT', YARD: 'YD', YARDS: 'YD', MILE: 'MI', MILES: 'MI',
  MILLIMETER: 'MM', MILLIMETERS: 'MM', CENTIMETER: 'CM', CENTIMETERS: 'CM', METER: 'M', METERS: 'M', KILOMETER: 'KM', KILOMETERS: 'KM', POINT: 'PT', POINTS: 'PT', PICA: 'P', PICAS: 'P',
  DEGREE: 'DEG', DEGREES: 'DEG', 'DEG.': 'DEG', RADIAN: 'RAD', RADIANS: 'RAD', 'RAD.': 'RAD', PERCENT: 'PER',
};

export function unitOf(name: string): Unit | undefined {
  const upper = name.trim().toUpperCase();
  return entryOf(UNITS, upper) ?? entryOf(UNITS, entryOf(OTHERS, upper) ?? '');
}

const NUMBER = /^\s*([-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?)\s*([^\s\d]{0,12})\s*$/;

// The number in a text, with its unit if it has one. Nothing else may be in it.
export function toNumber(text: string): number | undefined {
  const match = NUMBER.exec(text);
  if (!match) return /^\s*true\s*$/i.test(text) ? 1 : /^\s*false\s*$/i.test(text) ? 0 : undefined;
  const unit = match[2] ? unitOf(match[2]) : undefined;
  return match[2] && !unit ? undefined : Number(match[1]) * (unit?.size ?? 1);
}
