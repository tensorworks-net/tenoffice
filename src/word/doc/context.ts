// What the numbers in formatting refer to: fonts, authors, styles and lists by their place in the file's tables.
import type { Color } from '../../core/color.ts';
import type { ParagraphProps } from '../../core/text/properties.ts';
import type { Style } from '../model.ts';

export interface ReadContext {
  readonly fonts: readonly (string | undefined)[];
  readonly authors: readonly (string | undefined)[]; // the first stands for whoever is not known
  readonly styles: readonly (string | undefined)[];  // ids by istd
  readonly lists: readonly (string | undefined)[];   // ids by ilfo, which counts from 1
  readonly hasTableStyles?: boolean;                 // without any, a table that does not say its indent has one
  readonly isBefore2000?: boolean;                   // when all cells of a row had the margins that its place is reckoned with
  readonly isBefore2002?: boolean;                   // when whether a row may break was said with another modification
  readonly warn: (message: string) => void;
}

export interface WriteContext {
  readonly font: (name: string) => number;
  readonly author: (name: string | undefined) => number;
  readonly style: (id: string, type: Style['type']) => number | undefined; // undefined also if it is one of another type
  readonly styleOf: (paragraph: ParagraphProps) => number; // the default one, which need not be the first, if it says none
  readonly list: (id: string) => number | undefined;
  readonly isRtl: (style: string | undefined) => boolean; // whether paragraphs of a style, or of none, are written right to left
  readonly rgb: (color: Color) => string;            // 'RRGGBB', whatever the color is made of
  readonly hasOtherSpace: boolean;                   // a style has space that is automatic or in lines, which wins over a number
  readonly lost: (what: string) => void;             // the file has no way to say this
}
