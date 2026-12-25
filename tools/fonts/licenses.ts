// Under which license a font may be passed on, by what it says itself. Only fonts of which that is known go into the pack,
// and none that would oblige whoever serves it to more than keeping the notices: under the GPL and AGPL a site would
// have to offer the sources of the fonts, and IPA's license wants a changed font to be replaceable by the original.
import { viewOf } from '../../src/core/fonts/sfnt.ts';

export type License = 'OFL-1.1' | 'Apache-2.0' | 'Bitstream-Vera' | 'GUST-Font-License';

const COPYLEFT = /GNU|\bGPL\b|General Public|Affero|Liberation Fonts license/i;
const STATED: readonly (readonly [RegExp, License])[] = [
  [/Open Font License|\bOFL\b/i, 'OFL-1.1'], [/Apache License/i, 'Apache-2.0'], [/Bitstream Vera|DejaVu/i, 'Bitstream-Vera'], [/GUST Font License/i, 'GUST-Font-License'],
];
// Fonts that say nothing: where it is written instead.
const ELSEWHERE: readonly (readonly [family: RegExp, License])[] = [
  [/^(Alef|Frank Ruhl Hofshi)$/, 'OFL-1.1'],                // LibreOffice's file LICENSE
  [/^TeX Gyre/, 'GUST-Font-License'],                       // the file copyright beside them
];

export interface Notice {
  readonly copyright: string;
  readonly license: License | undefined;   // undefined: not for us
  readonly said: string;                   // what it goes by
  readonly reserved: boolean;              // its name is not to be used for a changed one, and a part of it is one
}

export function noticeOf(family: string, table: Uint8Array | undefined): Notice {
  const names = namesIn(table), copyright = (names.get(0) ?? '').replace(/\s+/g, ' ').trim();
  const said = [names.get(13), names.get(14), copyright].filter(Boolean).join(' ').replace(/\s+/g, ' ');
  const open = STATED.find(([words]) => words.test(said))?.[1] ?? ELSEWHERE.find(([names]) => names.test(family))?.[1];
  // Under both, as Linux Libertine is: whoever passes it on may choose.
  const license = COPYLEFT.test(said) && open !== 'OFL-1.1' ? undefined : open;
  return { copyright, license, said, reserved: license === 'GUST-Font-License' || /reserved font name/i.test(said) };
}

// By their numbers: 0 copyright, 13 license, 14 where to read it.
export function namesIn(table: Uint8Array | undefined): Map<number, string> {
  const names = new Map<number, string>();
  if (!table || table.length < 6) return names;
  const view = viewOf(table), storage = view.getUint16(4);
  for (let i = 0, at = 6; i < view.getUint16(2); i++, at += 12) {
    const platform = view.getUint16(at), id = view.getUint16(at + 6), start = storage + view.getUint16(at + 10);
    if (names.has(id) && !(platform === 3 && view.getUint16(at + 4) === 0x409)) continue;
    const bytes = table.subarray(start, start + view.getUint16(at + 8));
    names.set(id, new TextDecoder(platform === 1 ? 'macintosh' : 'utf-16be').decode(bytes));
  }
  return names;
}
