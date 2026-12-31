// What the section a text is in says of the text itself: the document grid its lines and characters stand in, and
// whether it runs down the page.
import type { TextStyle } from '../../core/text/layout.ts';
import type { SectionProps } from '../model.ts';
import type { Turn } from './turn.ts';

// What a section says of its text.
export interface Given {
  readonly key: string;                    // the same for those that are the same
  readonly grid?: Grid;
  readonly upright?: boolean;              // the text runs down, but letters of East Asia do not lie on their side
  readonly turn?: Turn;                    // how it runs, if not across
}
// The document grid: how high lines are, and either how much is added to each character or how wide the units are that
// those of East Asia stand in.
export interface Grid {
  readonly pitch?: number;
  readonly above?: number;                 // the part of it that is left to ruby, below the line if less than zero
  readonly line?: number;                  // what space given in lines is counted in, where lines do not keep to the pitch
  readonly add?: number;
  readonly unit?: number;
  readonly fills?: boolean;                // the units are as much wider as it takes for whole ones to fill a line
  readonly snap?: boolean;
  readonly onlyEastAsian?: boolean;
}
export const NOTHING_GIVEN: Given = { key: '' };
export const givesNothing = (): Given => NOTHING_GIVEN;
export const givenOf = (grid: Grid | undefined, upright: boolean, turn: Turn | undefined): Given => (grid || upright || turn
  ? { key: JSON.stringify([grid, upright, turn]), ...(grid && { grid }), ...(upright && { upright }), ...(turn && { turn }) } : NOTHING_GIVEN);

// `usual`: the size of text in the default style, which the grid's characters are counted in.
export function gridOf({ grid = {} }: SectionProps, usual: number, writer?: 'all' | 'eastAsian'): Grid | undefined {
  const { type, linePitch: pitch, characterSpace = 0, ruby = 0 } = grid;
  if (!type) return undefined;
  const lines = { ...(pitch && { pitch }), ...(pitch && ruby && { above: ruby }) };
  // Writer reserves whole cells even in an unsnapped grid. Its Word compatibility mode exempts
  // Latin and complex scripts from this, as in tdf#149089.
  if (writer && type !== 'lines' && grid.characterSpace !== undefined) return {
    ...lines, unit: Math.max(usual + characterSpace, 1), ...(type === 'linesAndCharacters' && { snap: false }), ...(writer === 'eastAsian' && { onlyEastAsian: true }),
  };
  return { ...lines, ...(type === 'linesAndCharacters' && characterSpace && { add: characterSpace }), ...(type === 'snapToCharacters' && { unit: Math.max(usual + characterSpace, 1), fills: true }) };
}
// In tables lines keep their height, characters do not.
export const gridInCells = ({ pitch, line = pitch, add, unit, snap, onlyEastAsian }: Grid = {}): Grid | undefined =>
  (line || add || unit ? { ...(line && { line }), ...(add && { add }), ...(unit && { unit, ...(snap === false && { snap }), ...(onlyEastAsian && { onlyEastAsian }) }) } : undefined);

const spaced = new WeakMap<TextStyle, TextStyle>();
export function inGrid(style: TextStyle, { add }: Grid = {}): TextStyle {
  if (!add || style.offGrid) return style;
  const spacing = (style.spacing ?? 0) + add;
  let result = spaced.get(style);
  if (result?.spacing !== spacing) spaced.set(style, (result = { ...style, spacing }));
  return result!;
}
