// All that extras.ts tells of, for whoever has no page to keep small.
import { type Extras, provide } from './extras.ts';
import { unpackMtx } from './mtx.ts';
import { OFFICE_DATA_MORE } from './office-data-more.ts';
import { OFFICE_PAIRS_MORE } from './office-pairs-more.ts';
import { slideKerning } from './slide-kerning.ts';
import { lettersOf } from './office-letters.ts';
import { OUTLINES } from './outlines.ts';
import { subsetFont } from './subset-font.ts';
import { SYLLABLES } from './syllables.ts';

const ALL: Extras = { syllables: SYLLABLES, letters: lettersOf, office: OFFICE_DATA_MORE, pairs: OFFICE_PAIRS_MORE, slideKerning, outlines: OUTLINES, unpack: unpackMtx, subset: subsetFont };

export const provideAll = (): void => provide(ALL);
