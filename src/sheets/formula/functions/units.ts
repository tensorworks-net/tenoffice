// The units of CONVERT: what they measure, and how much of the first of their kind one is.
import { entryOf } from '../../../core/entries.ts';

const FOOT = 0.3048, POUND = 453.59237, GRAVITY = 9.80665, GALLON = 3.785411784e-3, IMPERIAL_GALLON = 4.54609e-3;
// Historical constants matching Excel 16.0 build 20326, including the parsec, electronvolt and atomic mass unit.
const YEAR = 365.25 * 86_400, LIGHT_YEAR = 299_792_458 * YEAR, PARSEC = 3.0856775812815532e16, SURVEY_MILE = (5280 * 1200) / 3937;
const HORSEPOWER = 550 * FOOT * (POUND / 1000) * GRAVITY, CALORIE = 4.1868, THERMAL_CALORIE = 4.184, BTU = 1055.05585262;

type Kind = 'mass' | 'length' | 'time' | 'pressure' | 'force' | 'energy' | 'power' | 'magnetism' | 'temperature' | 'volume' | 'area' | 'information' | 'speed';
interface Unit { readonly kind: Kind; readonly size: number; readonly prefixes?: 'decimal' | 'binary'; readonly power?: number; readonly zero?: number }

const of = (kind: Kind, units: Readonly<Record<string, number>>, more?: Partial<Unit>): Record<string, Unit> =>
  Object.fromEntries(Object.entries(units).flatMap(([names, size]) => names.split(' ').map((name) => [name, { kind, size, ...more }])));

const UNITS: Readonly<Record<string, Unit>> = {
  ...of('mass', { g: 1, u: 1.660538782e-24 }, { prefixes: 'decimal' }),
  ...of('mass', {
    sg: (POUND * GRAVITY) / FOOT, lbm: POUND, ozm: POUND / 16, grain: POUND / 7000, 'cwt shweight': POUND * 100, 'uk_cwt lcwt hweight': POUND * 112,
    stone: POUND * 14, ton: POUND * 2000, 'uk_ton LTON brton': POUND * 2240,
  }),
  ...of('length', { m: 1, 'ang': 1e-10, 'parsec pc': PARSEC, ly: LIGHT_YEAR }, { prefixes: 'decimal' }),
  ...of('length', { mi: 5280 * FOOT, Nmi: 1852, in: FOOT / 12, ft: FOOT, yd: 3 * FOOT, ell: 45 * (FOOT / 12), 'Picapt Pica': FOOT / 864, pica: FOOT / 72, survey_mi: SURVEY_MILE }),
  ...of('time', { 'sec s': 1 }, { prefixes: 'decimal' }),
  ...of('time', { yr: YEAR, 'day d': 86_400, hr: 3600, 'mn min': 60 }),
  ...of('pressure', { 'Pa p': 1, 'atm at': 101_325, mmHg: 133.322 }, { prefixes: 'decimal' }),
  ...of('pressure', { psi: (POUND / 1000) * GRAVITY / (FOOT / 12) ** 2, Torr: 101_325 / 760 }),
  ...of('force', { N: 1, 'dyn dy': 1e-5, pond: GRAVITY / 1000 }, { prefixes: 'decimal' }),
  ...of('force', { lbf: (POUND / 1000) * GRAVITY }),
  ...of('energy', { J: 1, e: 1e-7, c: THERMAL_CALORIE, cal: CALORIE, 'eV ev': 1.602176487e-19, 'Wh wh': 3600 }, { prefixes: 'decimal' }),
  ...of('energy', { 'HPh hh': HORSEPOWER * 3600, flb: FOOT * (POUND / 1000) * GRAVITY, 'BTU btu': BTU }),
  ...of('power', { 'W w': 1 }, { prefixes: 'decimal' }),
  ...of('power', { 'HP h': HORSEPOWER, PS: 75 * GRAVITY }),
  ...of('magnetism', { T: 1, ga: 1e-4 }, { prefixes: 'decimal' }),
  ...of('temperature', { 'K kel': 1 }, { prefixes: 'decimal' }),
  ...of('temperature', { 'C cel': 1 }, { zero: 273.15 }),
  ...of('temperature', { 'F fah': 5 / 9 }, { zero: 459.67 * (5 / 9) }),
  ...of('temperature', { Rank: 5 / 9 }),
  ...of('temperature', { Reau: 1.25 }, { zero: 273.15 }),
  ...of('volume', { 'l L lt': 1e-3, uk_pt: IMPERIAL_GALLON / 8 }, { prefixes: 'decimal' }),
  ...of('volume', { 'm3 m^3': 1, 'ang3 ang^3': 1e-30 }, { prefixes: 'decimal', power: 3 }),
  ...of('volume', {
    tsp: GALLON / 768, tspm: 5e-6, tbs: GALLON / 256, oz: GALLON / 128, cup: GALLON / 16, 'pt us_pt': GALLON / 8, qt: GALLON / 4,
    uk_qt: IMPERIAL_GALLON / 4, gal: GALLON, uk_gal: IMPERIAL_GALLON, 'in3 in^3': (FOOT / 12) ** 3, 'ft3 ft^3': FOOT ** 3, 'yd3 yd^3': (3 * FOOT) ** 3,
    'mi3 mi^3': (5280 * FOOT) ** 3, 'Nmi3 Nmi^3': 1852 ** 3, 'ly3 ly^3': LIGHT_YEAR ** 3, 'Picapt3 Picapt^3 Pica3 Pica^3': (FOOT / 864) ** 3,
    bushel: 2150.42 * (FOOT / 12) ** 3, barrel: 42 * GALLON, 'GRT regton': 100 * FOOT ** 3, MTON: 40 * FOOT ** 3,
  }),
  ...of('area', { 'm2 m^2': 1, 'ang2 ang^2': 1e-20 }, { prefixes: 'decimal', power: 2 }),
  ...of('area', { ar: 100 }, { prefixes: 'decimal' }),
  ...of('area', {
    ha: 1e4, uk_acre: 43_560 * FOOT ** 2, us_acre: SURVEY_MILE ** 2 / 640, 'in2 in^2': (FOOT / 12) ** 2, 'ft2 ft^2': FOOT ** 2, 'yd2 yd^2': (3 * FOOT) ** 2,
    'mi2 mi^2': (5280 * FOOT) ** 2, 'Nmi2 Nmi^2': 1852 ** 2, 'ly2 ly^2': LIGHT_YEAR ** 2, 'Picapt2 Picapt^2 Pica2 Pica^2': (FOOT / 864) ** 2, Morgen: 2500,
  }),
  ...of('information', { bit: 1, byte: 8 }, { prefixes: 'binary' }),
  ...of('speed', { 'm/s m/sec': 1, 'm/h m/hr': 1 / 3600 }, { prefixes: 'decimal' }),
  ...of('speed', { mph: (5280 * FOOT) / 3600 }, { prefixes: 'decimal' }),
  ...of('speed', { kn: 1852 / 3600, admkn: (6080 * FOOT) / 3600 }),
};

// Measured against Calc 26.8 in both directions. Its add-in keeps older
// factors, often as the number of these units per base unit. Even two
// names for the same measure can give different results (cwt, shweight).
const CALC_YEAR = 9_460_528_000_000_000;
const CALC: Readonly<Record<string, Unit | undefined>> = {
  ...UNITS,
  ...of('mass', { u: 1 / 6.022137e23 }, { prefixes: 'decimal' }),
  ...of('mass', {
    sg: 1 / 6.85220500053478e-5, lbm: 1 / 0.00220462291469134, ozm: 1 / 0.0352739718003627, grain: 1 / 15.43236,
    shweight: 1 / 2.204623e-5, hweight: 1 / 1.968413e-5, stone: 1 / 0.000157473, ton: 1 / 1.102311e-6, brton: 1 / 9.842065e-7,
  }),
  ...of('length', { 'parsec pc': 1 / 3.240779e-17, 'ly lightyear': CALC_YEAR }, { prefixes: 'decimal' }),
  ...of('length', { ell: 1 / 0.8748906, picapt: FOOT / 864, pica: 1 / 236.220472441 }),
  Picapt: undefined,
  ...of('pressure', { 'atm at': 1 / 9.86923299998193e-6, mmHg: 1 / 0.00750061707998627 }, { prefixes: 'decimal' }),
  ...of('pressure', { psi: 1 / 0.0001450377, Torr: 1 / 0.007500638 }),
  p: undefined,
  ...of('force', { pond: 1 / 101.9716 }, { prefixes: 'decimal' }),
  ...of('force', { lbf: 1 / 0.224808923655339 }),
  ...of('energy', { c: 1 / 0.239006249473467, cal: 1 / 0.238846190642017, 'eV ev': 1 / 6.241457e18 }, { prefixes: 'decimal' }),
  ...of('energy', { 'HPh hh': 1 / 3.725061111111111e-7, flb: 1 / 23.7304222192651, 'BTU btu': 1 / 0.000947815067349015 }),
  ...of('power', { 'HP h': 1 / 0.001341022, PS: 1 / 0.001359622 }),
  ...of('volume', {
    uk_pt: IMPERIAL_GALLON / 8, 'ly3 ly^3': CALC_YEAR ** 3, 'picapt3 picapt^3': (FOOT / 864) ** 3, 'pica3 pica^3': 1 / 13181128.7245,
    bushel: 1 / 28.37759, 'GRT regton': 1 / 0.3531467, MTON: FOOT ** 3 / 40,
    Schooner: 0.000425, Middy: 0.000285, Glass: 0.0002, Sixpack: 0.002, Humpen: 0.0005,
  }),
  Picapt3: undefined, 'Picapt^3': undefined,
  ...of('area', { 'ly2 ly^2': CALC_YEAR ** 2, 'picapt2 picapt^2': (FOOT / 864) ** 2, 'pica2 pica^2': (FOOT / 72) ** 2, acre: 1 / 0.0002471053815 }),
  Picapt2: undefined, 'Picapt^2': undefined,
  ...of('speed', { mph: 5280 * FOOT / 3600, admkn: 0.5144444 }),
  'ludicrous speed': { kind: 'speed', size: 48792658970780.49 },
  'ridiculous speed': { kind: 'speed', size: 249022.84387688388 },
};

const DECIMAL: Readonly<Record<string, number>> = {
  Y: 1e24, Z: 1e21, E: 1e18, P: 1e15, T: 1e12, G: 1e9, M: 1e6, k: 1e3, h: 1e2, da: 10, e: 10, d: 0.1, c: 0.01, m: 1e-3, u: 1e-6, n: 1e-9, p: 1e-12, f: 1e-15, a: 1e-18, z: 1e-21, y: 1e-24,
};
const BINARY: Readonly<Record<string, number>> = { Yi: 2 ** 80, Zi: 2 ** 70, Ei: 2 ** 60, Pi: 2 ** 50, Ti: 2 ** 40, Gi: 2 ** 30, Mi: 2 ** 20, ki: 2 ** 10 };

export function findUnit(name: string, calc = false): { readonly kind: Kind; readonly size: number; readonly zero: number } | undefined {
  const units = calc ? CALC : UNITS, exact = entryOf(units, name);
  if (exact) return { kind: exact.kind, size: exact.size, zero: exact.zero ?? 0 };
  for (const length of [2, 1]) {
    const unit = entryOf(units, name.slice(length)), prefix = name.slice(0, length);
    if (!unit?.prefixes) continue;
    const factor = (unit.prefixes === 'binary' ? entryOf(BINARY, prefix) : undefined) ?? entryOf(DECIMAL, prefix);
    if (factor !== undefined) return { kind: unit.kind, size: unit.size * factor ** (unit.power ?? 1), zero: 0 };
  }
  return undefined;
}
