// What the numbers in formatting refer to: fonts, authors, styles and lists by their place in the file's tables.
import type { Color } from '../../core/color.ts';
import type { CharacterProps } from '../../core/text/properties.ts';

export interface ReadContext {
  readonly fonts: readonly (string | undefined)[];
  readonly authors: readonly string[];
  readonly styles: readonly (string | undefined)[];  // ids by istd
  readonly lists: readonly (string | undefined)[];   // ids by ilfo, which counts from 1
  readonly warn: (message: string) => void;
}

export interface WriteContext {
  readonly font: (name: string) => number;
  readonly author: (name: string | undefined) => number;
  readonly style: (id: string) => number | undefined;
  readonly list: (id: string) => number | undefined;
  readonly rgb: (color: Color) => string;            // 'RRGGBB', whatever the color is made of
  readonly defaults?: CharacterProps;
  readonly lost: (what: string) => void;             // the file has no way to say this
}
