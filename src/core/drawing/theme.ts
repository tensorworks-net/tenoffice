// A document's theme: its colors, its heading and body fonts, and three grades (subtle, moderate, intense) of fills,
// lines and effects that shape styles point into.
import type { Color, ThemeColorName } from '../color.ts';
import { entryOf } from '../entries.ts';
import type { FontLooks } from '../text/properties.ts';
import type { Effects, Fill, Line } from './model.ts';

export type ThemeSlot = 'dk1' | 'lt1' | 'dk2' | 'lt2' | 'accent1' | 'accent2' | 'accent3' | 'accent4' | 'accent5' | 'accent6' | 'hlink' | 'folHlink';

export interface ThemeFont {
  readonly latin: string;
  readonly eastAsian: string;              // '' where the script decides
  readonly complex: string;
  readonly scripts?: Readonly<Record<string, string>>; // 'Jpan' → 'ＭＳ Ｐゴシック'
  readonly looks?: FontLooks;              // as the file has them, for writing it
}

// The scripts that languages are written in, by ISO 15924 as themes name them.
const SCRIPTS: Readonly<Record<string, string>> = {
  ja: 'Jpan', ko: 'Hang', ar: 'Arab', fa: 'Arab', ur: 'Arab', he: 'Hebr', th: 'Thai', am: 'Ethi', bn: 'Beng', gu: 'Gujr', km: 'Khmr', kn: 'Knda', pa: 'Guru',
  chr: 'Cher', ii: 'Yiii', bo: 'Tibt', dv: 'Thaa', hi: 'Deva', mr: 'Deva', sa: 'Deva', te: 'Telu', ta: 'Taml', syr: 'Syrc', or: 'Orya', ml: 'Mlym', lo: 'Laoo',
  si: 'Sinh', mn: 'Mong', vi: 'Viet', ug: 'Uigh', ka: 'Geor',
};
function scriptOf(language: string | undefined): string | undefined {
  if (!language) return undefined;
  if (/^zh/i.test(language)) return /hant|tw|hk|mo/i.test(language) ? 'Hant' : 'Hans';
  return entryOf(SCRIPTS, language.split('-')[0]!.toLowerCase());
}

// The font for the letters of East Asia or for complex scripts: where the theme names none, that of the language's script.
export function themeFace(font: ThemeFont, slot: 'eastAsian' | 'complex', language: string | undefined): string | undefined {
  const script = scriptOf(language), isEastAsian = script !== undefined && /^(?:Jpan|Hang|Han[st])$/.test(script);
  return font[slot] || (script && isEastAsian === (slot === 'eastAsian') ? entryOf(font.scripts, script) : undefined) || undefined;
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
