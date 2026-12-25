// The MATH table of a font: how it wants formulas to be set, which larger forms of a glyph it has, and out of which
// pieces a glyph of any size is made. Everything is in ems: parts of the size the font is set in.
import type { FontFile } from './font-file.ts';
import { readCoverage, type GlyphSet, type LookupTable } from './lookups.ts';
import { viewOf } from './sfnt.ts';

// In the order of the table, after the four numbers it begins with.
const LENGTHS = [
  'mathLeading', 'axisHeight', 'accentBaseHeight', 'flattenedAccentBaseHeight',
  'subscriptShiftDown', 'subscriptTopMax', 'subscriptBaselineDropMin',
  'superscriptShiftUp', 'superscriptShiftUpCramped', 'superscriptBottomMin', 'superscriptBaselineDropMax',
  'subSuperscriptGapMin', 'superscriptBottomMaxWithSubscript', 'spaceAfterScript',
  'upperLimitGapMin', 'upperLimitBaselineRiseMin', 'lowerLimitGapMin', 'lowerLimitBaselineDropMin',
  'stackTopShiftUp', 'stackTopDisplayStyleShiftUp', 'stackBottomShiftDown', 'stackBottomDisplayStyleShiftDown',
  'stackGapMin', 'stackDisplayStyleGapMin',
  'stretchStackTopShiftUp', 'stretchStackBottomShiftDown', 'stretchStackGapAboveMin', 'stretchStackGapBelowMin',
  'fractionNumeratorShiftUp', 'fractionNumeratorDisplayStyleShiftUp', 'fractionDenominatorShiftDown',
  'fractionDenominatorDisplayStyleShiftDown', 'fractionNumeratorGapMin', 'fractionNumDisplayStyleGapMin',
  'fractionRuleThickness', 'fractionDenominatorGapMin', 'fractionDenomDisplayStyleGapMin',
  'skewedFractionHorizontalGap', 'skewedFractionVerticalGap',
  'overbarVerticalGap', 'overbarRuleThickness', 'overbarExtraAscender',
  'underbarVerticalGap', 'underbarRuleThickness', 'underbarExtraDescender',
  'radicalVerticalGap', 'radicalDisplayStyleVerticalGap', 'radicalRuleThickness', 'radicalExtraAscender',
  'radicalKernBeforeDegree', 'radicalKernAfterDegree',
] as const;

export type MathConstant = typeof LENGTHS[number]
  | 'scriptScale' | 'scriptScriptScale'    // of the size, in scripts and in scripts of those
  | 'delimitedSubFormulaMinHeight' | 'displayOperatorMinHeight' | 'radicalDegreeBottomRaise';
export type MathConstants = Readonly<Record<MathConstant, number>>;

export type Corner = 'topRight' | 'topLeft' | 'bottomRight' | 'bottomLeft';

// A larger form of a glyph, and how high (or wide) it is.
export interface Variant {
  readonly glyph: number;
  readonly size: number;
}

// A piece of a glyph that is put together, from the bottom up or from left to right.
export interface GlyphPart extends Variant {
  readonly start: number;                  // how much of its ends may lie over its neighbors
  readonly end: number;
  readonly extender: boolean;              // it may be left out or repeated
}

export interface Stretching {
  readonly variants: readonly Variant[];   // from small to large
  readonly parts?: readonly GlyphPart[];
}

export interface MathTable {
  readonly constants: MathConstants;
  readonly minConnectorOverlap: number;
  italicCorrection(glyph: number): number; // how far a slanted glyph leans out over its advance
  accentAttachment(glyph: number): number | undefined; // where from the left the middle of an accent goes
  isExtended(glyph: number): boolean;      // so high that scripts go by its edges, as those of a box
  kern(glyph: number, corner: Corner, height: number): number; // for a script in this corner that begins at the height
  stretching(glyph: number, vertical: boolean): Stretching | undefined;
}

type Source = Pick<FontFile, 'table' | 'measures'>;
const tables = new WeakMap<object, MathTable | null>();

// Nothing if the font has none, or if it is damaged.
export function mathTableOf(font: Source): MathTable | undefined {
  let known = tables.get(font);
  if (known === undefined) {
    const data = font.table('MATH');
    tables.set(font, (known = (data && attempt(() => readMathTable(data, font.measures.unitsPerEm))) ?? null));
  }
  return known ?? undefined;
}

// Forms of a glyph for formulas, by OpenType feature: 'ssty' in scripts (the second for scripts of scripts), 'dtls' without
// its dot, 'flac' a flatter accent, for capitals, 'rtlm' for formulas from right to left.
export function mathForm({ substitution }: Pick<FontFile, 'substitution'>, glyph: number, feature: 'ssty' | 'dtls' | 'flac' | 'rtlm', which = 0): number {
  if (!substitution) return glyph;
  const { table } = substitution;
  for (const index of table.featuresFor(['math'], undefined).features.get(feature) ?? []) {
    const form = attempt(() => formOf(table, index, glyph, which));
    if (form !== undefined) return form;
  }
  return glyph;
}

function formOf(table: LookupTable, index: number, glyph: number, which: number): number | undefined {
  const { view } = table, { type, subtables } = table.lookup(index);
  if (type !== 1 && type !== 3) return undefined;
  for (const at of subtables) {
    const place = readCoverage(view, at + view.getUint16(at + 2))(glyph);
    if (place < 0) continue;
    if (type === 1) return view.getUint16(at) === 1 ? (glyph + view.getInt16(at + 4)) & 0xffff : view.getUint16(at + 6 + 2 * place);
    const forms = at + view.getUint16(at + 6 + 2 * place), count = view.getUint16(forms);
    return count ? view.getUint16(forms + 2 + 2 * Math.min(which, count - 1)) : undefined;
  }
  return undefined;
}

const nothing: GlyphSet = () => -1;
const CORNERS: readonly Corner[] = ['topRight', 'topLeft', 'bottomRight', 'bottomLeft'];

export function readMathTable(data: Uint8Array, unitsPerEm: number): MathTable {
  const view = viewOf(data), ems = (at: number): number => view.getInt16(at) / unitsPerEm;
  // An offset in the table, from the place it counts from; undefined if it leads nowhere.
  const follow = (from: number | undefined, at: number): number | undefined => {
    const offset = from === undefined ? 0 : attempt(() => view.getUint16(from + at)) ?? 0;
    return offset ? from! + offset : undefined;
  };
  const coverage = (at: number | undefined): GlyphSet => {
    const set = at === undefined ? undefined : attempt(() => readCoverage(view, at));
    return set ? guarded(set) : nothing;
  };

  const constants = follow(0, 4), info = follow(0, 6), forms = follow(0, 8);
  if (constants === undefined) throw new RangeError('A MATH table without constants');

  // A list of values for the glyphs of a set.
  const values = (list: number | undefined): ((glyph: number) => number | undefined) => {
    const set = coverage(follow(list, 0));
    return (glyph) => {
      const place = set(glyph);
      return place < 0 ? undefined : attempt(() => ems(list! + 4 + 4 * place));
    };
  };
  const italics = values(follow(info, 0)), attachments = values(follow(info, 2)), extended = coverage(follow(info, 4));
  const kerns = follow(info, 6), kerned = coverage(follow(kerns, 0));

  // Those that grow upwards are listed first, then those that grow to the side.
  const upwards = coverage(follow(forms, 2)), sideways = coverage(follow(forms, 4));
  const stretching = (glyph: number, vertical: boolean): Stretching | undefined => {
    const place = (vertical ? upwards : sideways)(glyph);
    const at = place < 0 ? undefined : follow(forms, 10 + 2 * (place + (vertical ? 0 : view.getUint16(forms! + 6))));
    if (at === undefined) return undefined;
    const variants = Array.from({ length: view.getUint16(at + 2) }, (_, i): Variant => (
      { glyph: view.getUint16(at + 4 + 4 * i), size: view.getUint16(at + 6 + 4 * i) / unitsPerEm }));
    const assembly = follow(at, 0);
    if (assembly === undefined) return { variants };
    const parts = Array.from({ length: view.getUint16(assembly + 4) }, (_, i): GlyphPart => {
      const part = assembly + 6 + 10 * i, length = (offset: number): number => view.getUint16(part + offset) / unitsPerEm;
      return { glyph: view.getUint16(part), start: length(2), end: length(4), size: length(6), extender: (view.getUint16(part + 8) & 1) !== 0 };
    });
    return { variants, parts };
  };

  return {
    constants: {
      scriptScale: view.getInt16(constants) / 100, scriptScriptScale: view.getInt16(constants + 2) / 100,
      delimitedSubFormulaMinHeight: view.getUint16(constants + 4) / unitsPerEm,
      displayOperatorMinHeight: view.getUint16(constants + 6) / unitsPerEm,
      ...Object.fromEntries(LENGTHS.map((name, i) => [name, ems(constants + 8 + 4 * i)])) as Record<typeof LENGTHS[number], number>,
      radicalDegreeBottomRaise: view.getInt16(constants + 8 + 4 * LENGTHS.length) / 100,
    },
    minConnectorOverlap: forms === undefined ? 0 : (attempt(() => view.getUint16(forms)) ?? 0) / unitsPerEm,
    italicCorrection: (glyph) => italics(glyph) ?? 0,
    accentAttachment: attachments,
    isExtended: (glyph) => extended(glyph) >= 0,
    kern(glyph, corner, height) {
      const place = kerned(glyph);
      return place < 0 ? 0 : attempt(() => {
        const at = follow(kerns, 4 + 8 * place + 2 * CORNERS.indexOf(corner));
        if (at === undefined) return 0;
        // Heights that divide it into steps, and a value for each step.
        const count = view.getUint16(at);
        let step = 0;
        while (step < count && height >= ems(at + 2 + 4 * step)) step++;
        return ems(at + 2 + 4 * (count + step));
      }) ?? 0;
    },
    stretching: (glyph, vertical) => attempt(() => stretching(glyph, vertical)),
  };
}

// What leads out of the table is as if it were not there.
function attempt<T>(get: () => T): T | undefined {
  try {
    return get();
  } catch (error) {
    if (error instanceof RangeError) return undefined;
    throw error;
  }
}
const guarded = (set: GlyphSet): GlyphSet => (glyph) => attempt(() => set(glyph)) ?? -1;
