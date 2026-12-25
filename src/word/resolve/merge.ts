// Putting one level of formatting over another. What an upper level says replaces what is below it, property by property,
// but for those that are made of parts: fonts, tabs, borders of a table.
import type { CharacterProps, FontNames, ParagraphProps, TabStop } from '../../core/text/properties.ts';
import { isEmpty } from '../../core/text/text.ts';
import type { CellProps, RowProps, TableProps } from '../model.ts';

const NONE = Object.freeze({});

export function mergeCharacter(below: CharacterProps, above: CharacterProps | undefined): CharacterProps {
  if (!above || isEmpty(above)) return below;
  if (isEmpty(below)) return above;
  return { ...below, ...above, ...(below.font && above.font && { font: mergeFonts(below.font, above.font) }) };
}

// A font for the letters beyond ASCII goes with the one for ASCII, unless it is given itself.
const mergeFonts = (below: FontNames, above: FontNames): FontNames => ({ ...below, ...above });

// The properties that are switched, not set, by styles (§17.7.3): bold from a character style in a paragraph whose style is
// bold makes it regular. `initial` is what the document's defaults say.
const TOGGLES = ['bold', 'boldComplex', 'italic', 'italicComplex', 'emboss', 'engrave', 'shadow', 'hidden'] as const;

export function toggleCharacter(below: CharacterProps, style: CharacterProps, initial: CharacterProps): CharacterProps {
  const merged = mergeCharacter(below, style);
  if (merged === below || merged === style) return merged;
  const result = { ...merged } as { -readonly [K in keyof CharacterProps]: CharacterProps[K] };
  for (const key of TOGGLES) if (style[key] !== undefined) result[key] = (below[key] ?? false) !== (style[key] !== (initial[key] ?? false));
  if (style.caps) result.caps = below.caps === style.caps && style.caps !== initial.caps ? 'none' : style.caps === 'none' ? below.caps ?? 'none' : style.caps;
  if (style.strike) result.strike = below.strike === 'single' && style.strike === 'single' && initial.strike !== 'single' ? 'none' : style.strike;
  return result;
}

export function mergeParagraph(below: ParagraphProps, above: ParagraphProps | undefined): ParagraphProps {
  if (!above || isEmpty(above)) return below;
  if (isEmpty(below)) return above;
  return { ...below, ...above, ...(below.tabs && above.tabs && { tabs: mergeTabs(below.tabs, above.tabs) }) };
}

// Tab stops add up. One at the same place replaces the other, or clears it.
function mergeTabs(below: readonly TabStop[], above: readonly TabStop[]): readonly TabStop[] {
  const places = new Set(above.map((tab) => tab.at));
  return [...below.filter((tab) => !places.has(tab.at)), ...above].sort((a, b) => a.at - b.at);
}

export function mergeTable(below: TableProps, above: TableProps | undefined): TableProps {
  if (!above) return below;
  return {
    ...below, ...above,
    ...(below.borders && above.borders && { borders: { ...below.borders, ...above.borders } }),
    ...(below.cellMargins && above.cellMargins && { cellMargins: { ...below.cellMargins, ...above.cellMargins } }),
  };
}
export const mergeRow = (below: RowProps, above: RowProps | undefined): RowProps => (above ? { ...below, ...above } : below);
export function mergeCell(below: CellProps, above: CellProps | undefined): CellProps {
  if (!above) return below;
  return {
    ...below, ...above,
    ...(below.borders && above.borders && { borders: { ...below.borders, ...above.borders } }),
    ...(below.margins && above.margins && { margins: { ...below.margins, ...above.margins } }),
  };
}

export { NONE };
