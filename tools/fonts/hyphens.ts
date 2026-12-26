// The patterns for dividing words that go into a font pack: those of TeX, for every language whose patterns may be passed
// on by anybody. Each file goes in as it is, for its license is in it, and some of them may only be passed on whole.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { type Hyphenate, hyphenation } from '../../src/core/text/hyphenation.ts';
import { LAB, type Source } from '../corpus/source.ts';

const DIRECTORY = 'hyph-utf8/tex/generic/hyph-utf8/patterns/tex';
export const PATTERNS: Source = { name: 'hyphens', license: 'various', flatten: true, include: [`${DIRECTORY}/hyph-*.tex`],
  git: { url: 'https://github.com/hyphenation/tex-hyphen.git', commit: '5684c0f51c0b81133db2efbe60a408b4155a3ff5' } };

// The languages that Office or LibreOffice divide words of, and the file of each. One with a region goes before its language.
const FILES: Readonly<Record<string, string>> = {
  de: 'de-1996', 'en-GB': 'en-gb', 'en-AU': 'en-gb', 'en-IE': 'en-gb', 'en-IN': 'en-gb', 'en-NZ': 'en-gb', 'en-ZA': 'en-gb', en: 'en-us', nb: 'no', nn: 'no', no: 'no',
  el: 'el-monoton', sr: 'sh-cyrl', 'sr-Latn': 'sh-latn', bs: 'sh-latn', mn: 'mn-cyrl', ku: 'kmr',
  ...Object.fromEntries(['af', 'be', 'bg', 'ca', 'cs', 'cy', 'da', 'eo', 'es', 'et', 'eu', 'fi', 'fr', 'fur', 'ga', 'gl', 'hr', 'hsb', 'hu', 'hy', 'ia', 'id', 'is', 'it', 'ka',
    'kk', 'la', 'lt', 'lv', 'mk', 'nl', 'oc', 'pl', 'pms', 'pt', 'rm', 'ro', 'ru', 'sk', 'sl', 'sq', 'sv', 'tk', 'tr', 'uk'].map((name) => [name, name])),
};

// What their headers say. Whoever may choose between licenses gets one of these; patterns under the GPL alone are left out,
// and those that say nothing.
const ALLOWED = [/\bMIT\b/, /\bBSD\b/, /\bUnlicence\b/i, /Public domain/i, /\bLPPL\b/, /name: MPL/,
  /Permission is hereby granted, free of charge/, /are\s+permitted in any medium without royalty/, /is\s+permitted in any medium without royalty/, /may be freely distributed/, /may be used, modified, copied, distributed/];

export interface Patterns { readonly files: ReadonlyMap<string, Buffer>; readonly languages: Record<string, string>; readonly refused: ReadonlyMap<string, string> }

export function patternsIn(directory: string): Patterns {
  const files = new Map<string, Buffer>(), languages: Record<string, string> = {}, refused = new Map<string, string>();
  for (const [language, name] of Object.entries(FILES).sort(([a], [b]) => (a < b ? -1 : 1))) {
    const file = `hyph-${name}.tex`, data = readFileSync(join(directory, file)), said = licenseIn(data.toString('utf8'));
    if (!ALLOWED.some((pattern) => pattern.test(said))) { refused.set(language, said.slice(0, 60)); continue; }
    files.set(file, data);
    languages[language] = file;
  }
  return { files, languages, refused };
}

// The same for scripts in the lab, once `tools/fonts/pack.ts` has fetched them.
export function labHyphens(): Hyphenate {
  const { files, languages } = patternsIn(join(LAB, 'cache/font-pack', PATTERNS.name));
  return hyphenation(Object.fromEntries(Object.entries(languages).map(([language, file]) => [language, () => ({ patterns: files.get(file)!.toString('utf8') })])));
}

// The comments at the start of a file are a list of entries, of which one is the license; its lines are further to the right.
export function licenseIn(text: string): string {
  const [, own = ''] = /^% licen[cs]e:(.*(?:\n%(?: {2,}.*|\s*$))*)/m.exec(text) ?? [];
  return own.replace(/\n%?/g, ' ').replace(/\s+/g, ' ').trim();
}
