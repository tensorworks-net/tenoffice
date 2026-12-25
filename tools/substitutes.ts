// The lab's font index as the options of `Fonts`.
import type { SubstituteOptions } from '../src/core/fonts/substitutes.ts';
import type { FontIndex } from './reference/fonts.ts';

export const substitutesOf = ({ aliases }: FontIndex): SubstituteOptions['substitutes'] =>
  Object.fromEntries(Object.entries(aliases).map(([name, { family }]) => [name.toLowerCase(), [family]]));
