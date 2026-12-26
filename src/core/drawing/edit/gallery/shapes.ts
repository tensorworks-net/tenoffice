// The styles for shapes and lines that Office's galleries offer. They only point into the theme: with another theme they
// look like that.
import type { Color } from '../../../color.ts';
import type { Line, ShapeStyle } from '../../model.ts';
import type { ThemeSlot } from '../../theme.ts';
import type { Choice } from './choice.ts';

export interface ShapeChoice extends Choice {
  readonly style: ShapeStyle;
}

// What each column is in: the color of text, then the accents.
const COLUMNS: readonly (readonly [name: string, slot: ThemeSlot])[] = [
  ['Text 1', 'dk1'], ...([1, 2, 3, 4, 5, 6] as const).map((n) => [`Accent ${n}`, `accent${n}`] as const),
];

// Rows, from quiet to loud: which of the theme's grades of lines, fills and effects they take, and 'own' for the column's color.
type Grade = readonly [index: 0 | 1 | 2 | 3, color: 'own' | 'dark' | 'lt1' | 'dk1' | 'tx1'];
type Row = readonly [name: string, line: Grade, fill: Grade, effect: Grade, text: Grade[1]];

const SHAPES: readonly Row[] = [
  ['Colored Outline', [2, 'own'], [1, 'lt1'], [0, 'own'], 'dk1'],
  ['Colored Fill', [2, 'dark'], [1, 'own'], [0, 'own'], 'lt1'],
  ['Light 1 Outline, Colored Fill', [3, 'lt1'], [1, 'own'], [1, 'own'], 'lt1'],
  ['Subtle Effect', [1, 'own'], [2, 'own'], [1, 'own'], 'dk1'],
  ['Moderate Effect', [1, 'own'], [3, 'own'], [2, 'own'], 'lt1'],
  ['Intense Effect', [0, 'own'], [3, 'own'], [3, 'own'], 'lt1'],
];
const LINES: readonly Row[] = [
  ['Subtle Line', [1, 'own'], [0, 'own'], [0, 'own'], 'tx1'],
  ['Moderate Line', [2, 'own'], [0, 'own'], [1, 'own'], 'tx1'],
  ['Intense Line', [3, 'own'], [0, 'own'], [2, 'own'], 'tx1'],
];

const styles = (rows: readonly Row[]): readonly ShapeChoice[] => rows.flatMap(([group, line, fill, effect, text]) => COLUMNS.map(([column, slot]) => {
  const colorOf = (color: Grade[1]): Color => (color === 'own' ? { theme: slot } : color === 'dark' ? { theme: slot, changes: [['shade', 0.15]] } : { theme: color });
  const to = ([index, color]: Grade): { readonly index: number; readonly color: Color } => ({ index, color: colorOf(color) });
  return { name: `${group} - ${column}`, group, style: { line: to(line), fill: to(fill), effect: to(effect), font: { role: 'minor', color: colorOf(text) } } };
}));

export const SHAPE_STYLES = styles(SHAPES), LINE_STYLES = styles(LINES);

// What a line keeps when it is given a style: where it points.
export const endsOnly = (line: Line | undefined): Line | undefined =>
  (line?.head || line?.tail ? { ...(line.head && { head: line.head }), ...(line.tail && { tail: line.tail }) } : undefined);
