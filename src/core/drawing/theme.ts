// A document's theme: its colors, its heading and body fonts, and three grades (subtle, moderate, intense) of fills,
// lines and effects that shape styles point into.
import type { Color, ThemeColorName } from '../color.ts';
import type { Effects, Fill, Line } from './model.ts';

export type ThemeSlot = 'dk1' | 'lt1' | 'dk2' | 'lt2' | 'accent1' | 'accent2' | 'accent3' | 'accent4' | 'accent5' | 'accent6' | 'hlink' | 'folHlink';

export interface ThemeFont {
  readonly latin: string;
  readonly eastAsian: string;              // '' where the script decides
  readonly complex: string;
  readonly scripts?: Readonly<Record<string, string>>; // 'Jpan' → 'ＭＳ Ｐゴシック'
}

export interface Theme {
  readonly name: string;
  readonly colorsName?: string;
  readonly fontsName?: string;
  readonly formatsName?: string;
  readonly colors: Readonly<Record<ThemeSlot, Color>>;
  readonly major: ThemeFont;
  readonly minor: ThemeFont;
  readonly fills: readonly Fill[];
  readonly lines: readonly Line[];
  readonly effects: readonly EffectStyle[];
  readonly backgrounds: readonly Fill[];
  readonly extra?: string;
}

export interface EffectStyle extends Effects {
  readonly scene3d?: string;               // XML of the camera, lights and bevels
}

// Which slot of the theme 'bg1', 'tx1' and the others mean here: a master, or a slide overriding it, may swap them.
export type ColorMap = Readonly<Partial<Record<ThemeColorName, ThemeSlot>>>;
