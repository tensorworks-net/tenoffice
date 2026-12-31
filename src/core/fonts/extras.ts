// Parts of the text engine that most pages do without, and that would make every one of them larger. Whoever reads fonts
// from files has them all (files/index.ts); on a page they are loaded when a text or a document has asked for one:
// `webFonts` does that along with the fonts. Until then a text is set as well as it can be without.
import type { unpackMtx } from './mtx.ts';
import type { OFFICE_DATA_MORE } from './office-data-more.ts';
import type { lettersOf } from './office-letters.ts';
import type { OFFICE_PAIRS_MORE } from './office-pairs-more.ts';
import type { slideKerning } from './slide-kerning.ts';
import type { OUTLINES } from './outlines.ts';
import type { subsetFont } from './subset-font.ts';
import type { SYLLABLES } from './syllables.ts';

export interface Extras {
  readonly syllables: typeof SYLLABLES;    // the scripts of India and around it, whose letters are put in another order
  readonly letters: typeof lettersOf;      // how wide Hebrew, Arabic and Thai is in the fonts of Office
  readonly office: typeof OFFICE_DATA_MORE;     // the measures of its rarer fonts
  readonly pairs: typeof OFFICE_PAIRS_MORE;     // how close letters stand in others than the usual ones
  readonly slideKerning: typeof slideKerning;   // Windows pair adjustments, for PowerPoint
  readonly outlines: typeof OUTLINES;      // for formulas, letters that are bent, and a PDF
  readonly unpack: typeof unpackMtx;       // fonts as PowerPoint packs them
  readonly subset: typeof subsetFont;      // smaller font files, for a PDF
}
type Name = keyof Extras;

const LOADED: { readonly [K in Name]: () => Promise<Pick<Extras, K>> } = {
  syllables: async () => ({ syllables: (await import('./syllables.ts')).SYLLABLES }),
  letters: async () => ({ letters: (await import('./office-letters.ts')).lettersOf }),
  office: async () => ({ office: (await import('./office-data-more.ts')).OFFICE_DATA_MORE }),
  pairs: async () => ({ pairs: (await import('./office-pairs-more.ts')).OFFICE_PAIRS_MORE }),
  slideKerning: async () => ({ slideKerning: (await import('./slide-kerning.ts')).slideKerning }),
  outlines: async () => ({ outlines: (await import('./outlines.ts')).OUTLINES }),
  unpack: async () => ({ unpack: (await import('./mtx.ts')).unpackMtx }),
  subset: async () => ({ subset: (await import('./subset-font.ts')).subsetFont }),
};

const there: Partial<Extras> = {}, asked = new Set<Name>();

// One of them if it is there. If not, it is remembered that it has been asked for.
export function extra<K extends Name>(name: K): Extras[K] | undefined {
  const found = there[name];
  if (!found) asked.add(name);
  return found;
}

export function provide(some: Partial<Extras>): void { Object.assign(there, some); }

// Those that have been asked for in vain, and how many there are: more than before is a reason to set a text again.
export const missingExtras = (): Name[] => [...asked].filter((name) => !there[name]);
export const countExtras = (): number => Object.keys(there).length;

export async function loadExtra(name: Name): Promise<void> { if (!there[name]) provide(await LOADED[name]()); }
