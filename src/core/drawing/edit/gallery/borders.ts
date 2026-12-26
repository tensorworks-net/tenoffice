// The borders of pages that are made of little pictures, for `setSectionProps` of Word documents.
import type { Color } from '../../../color.ts';
import type { BorderLine } from '../../../text/properties.ts';
import { borderArtNames, takesColor } from '../../border-art/index.ts';
import type { Choice } from './choice.ts';

export interface BorderChoice extends Choice {
  readonly style: string;
  readonly takesColor: boolean;            // the others have colors of their own
}

// 'flowersRedRose': Flowers Red Rose
const titled = (style: string): string => style.replace(/(?<=[a-z])(?=[A-Z\d])|(?<=\d)(?=[A-Z])/g, ' ').replace(/^./, (letter) => letter.toUpperCase()).replace(/ 3 ?d$/i, ' 3D');

let choices: readonly BorderChoice[] | undefined;
export const borderChoices = (): readonly BorderChoice[] => (choices ??= borderArtNames().map((style) => {
  const colored = takesColor(style);
  return { style, name: titled(style), group: colored ? 'One Color' : 'Colored', takesColor: colored };
}));

// All around a page, as Word begins with: 24 points from its edge. `size` is that of a picture in points, 1 to 31.
export function artBorders({ style, takesColor: colored }: BorderChoice, { size = 20, color }: { readonly size?: number; readonly color?: Color } = {}): {
  readonly [Side in 'top' | 'left' | 'bottom' | 'right']: BorderLine;
} & { readonly offsetFrom: 'page' } {
  const line: BorderLine = { style, width: Math.min(31, Math.max(1, Math.round(size))), space: 24, ...(color && colored && { color }) };
  return { top: line, left: line, bottom: line, right: line, offsetFrom: 'page' };
}
