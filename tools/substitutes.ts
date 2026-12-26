// The lab's font index as the options of `Fonts`.
import type { SubstituteOptions } from '../src/core/fonts/substitutes.ts';
import type { FontIndex } from './reference/fonts.ts';

// Where LibreOffice was told to take a weight that the name does not ask for, it is the face with a name of its own: "Lato Black".
export const substitutesOf = ({ aliases, families }: FontIndex): SubstituteOptions['substitutes'] =>
  Object.fromEntries(Object.entries(aliases).map(([name, { family, weight }]) => {
    const own = weight === undefined ? undefined : families[family]?.faces.find((face) => face.weight === weight)?.names?.[0];
    return [name.toLowerCase(), own === undefined ? [family] : [own, family]];
  }));
