// What the numbers in control words refer to: entries of the tables at the start of the file.
import type { Color } from '../../core/color.ts';
import type { BorderLine } from '../../core/text/properties.ts';
import type { Style, WordDocument } from '../model.ts';
import type { Mutable } from './codec.ts';

export type Slot = 'latin' | 'other' | 'eastAsian' | 'complex' | 'symbol';

export interface Font {
  readonly name: string;
  readonly codepage: number;
  readonly role?: string;                  // in the theme: '+mn-lt'
}

// Which border the words that follow describe.
export interface Side {
  readonly on: 'character' | 'paragraph' | 'row' | 'cell' | 'section';
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  readonly get: (props: any) => BorderLine | undefined;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  readonly set: (props: any, line: BorderLine | undefined) => void;
}

export interface ReadContext {
  color(index: number): Color;
  font(number: number): Font | undefined;
  style(number: number, type?: Style['type']): string | undefined;
  author(number: number): string | undefined;
  side: Side | undefined;
}

export interface WriteContext {
  readonly document: WordDocument;
  color(color: Color | undefined): number;
  font(name: string, slot?: Slot): number;
  style(id: string): number | undefined;
  list(id: string): number | undefined;
  author(name: string | undefined): number;
}

export type { Mutable };
