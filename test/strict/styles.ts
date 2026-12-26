// The styles of a Word file, its lists, and that what the text says about both, fonts and authors is there ([MS-DOC] 2.9.147,
// 2.9.149, 2.9.271).
import { strings, type Fib, type Tell } from './fib.ts';
import type { Counts } from './parts.ts';
import { checkLook, type TextOf } from './text.ts';
import { CODE, KIND, NAME, i16, i32, u16, u32, type Modification } from './values.ts';

const OLD_NUMBERS = 2047;                  // those of Word 6, which a paragraph says in full
const NONE = 0xfff, OWN = 0xffe, FIXED = 15, KINDS = { paragraph: 1, character: 2, table: 3, list: 4 } as const;
// Which modifications a style may not have, by its kind and what they modify.
const NOT_FOR_CHARACTERS = ['CFSpecVanish', 'CIstd', 'CIstdPermute', 'CPlain', 'CMajority', 'CDispFldRMark', 'CIdslRMarkDel', 'CLbcCRJ', 'CPbiIBullet', 'CPbiGrf'];
const NOT_FOR_PARAGRAPHS = ['PIstd', 'PIstdPermute', 'PIncLvl', 'PNest80', 'PDcs', 'PHugePapx', 'PFInnerTtp', 'PFOpenTch', 'PNest', 'PIstdListPermute', 'PTableProps', 'PTIstdInfo'];
const NOT_FOR_TABLES = ['TDxaLeft', 'TDefTable', 'TDefTableShd80', 'TDefTableShd3rd', 'TDefTableShd', 'TDefTableShd2nd', 'TWidthAfter', 'TFKeepFollow', 'TBrcTopCv', 'TBrcLeftCv', 'TBrcBottomCv', 'TBrcRightCv', 'TSetBrc80', 'TInsert', 'TDelete', 'TDxaCol', 'TMerge', 'TSplit'];
const isBad = (look: readonly Modification[], names: readonly string[]): string | undefined => names.find((name) => look.some(({ code }) => code === CODE[name]));

interface Style { readonly id: number; readonly kind: number; readonly base: number; readonly next: number; readonly link: number; readonly name: string; readonly looks: readonly (readonly Modification[])[] }

function checkStyles(data: Uint8Array, tell: Tell): readonly (Style | undefined)[] {
  const head = u16(data), count = u16(data, 2), size = u16(data, 4), styles: (Style | undefined)[] = [];
  if (count < FIXED || count >= OWN) tell('There are too few or too many styles', count);
  if (size !== 10 && size !== 18) { tell('The head of a style has a length that there is not', size); return styles; }
  if (!(u16(data, 6) & 1)) tell('fStdStylenamesWritten is not set');
  if (u16(data, 10) !== FIXED) tell('istdMaxFixedWhenSaved is not 15', u16(data, 10));
  if (head >= 22 && (u16(data, 22) !== 4 || head < 22 + 2 - 2 + u16(data, 8) * 4)) tell('The defaults of hidden styles are not one for each that there is', `${u16(data, 22)}, ${head} for ${u16(data, 8)}`);
  let at = 2 + head;
  for (let index = 0; index < count; index++) {
    const length = u16(data, at), style = data.subarray(at + 2, at + 2 + length);
    if (at + 2 + length > data.length) { tell('The styles are cut off', `${index} of ${count}`); break; }
    at += 2 + length + (length & 1);
    if (!length) { styles.push(undefined); continue; }
    if (index === 13 || index === 14) tell('A style stands at a place that must be empty', index);
    const flags = u16(style), kindAndBase = u16(style, 2), setsAndNext = u16(style, 4), kind = kindAndBase & 15, sets = setsAndNext & 15, isRevised = size === 18 && (u16(style, 10) & 0x1000) !== 0;
    if (kind < 1 || kind > 4) { tell('A style is of a kind that there is not', kind); styles.push(undefined); continue; }
    if (u16(style, 6) !== length) tell('A style has another length than it says', `${u16(style, 6)} for ${length}`);
    if (sets !== [0, 2, 1, 3, 1][kind]! + (isRevised && kind < 3 ? 1 : 0)) tell('A style does not have the formatting that its kind has', `${sets} for kind ${kind}`);
    if (size === 18 && (u16(style, 16) >> 4) > 99) tell('A style has a priority above 99', u16(style, 16) >> 4);
    const letters = u16(style, size), named = size + 2 + letters * 2, name = String.fromCharCode(...Array.from({ length: letters }, (_, i) => u16(style, size + 2 + i * 2)));
    if (u16(style, named)) tell('The name of a style does not end with 0');
    if (!name || name.split(',').some((one) => !one)) tell('A style has an empty name', name);
    let from = named + 2;
    const looks: (readonly Modification[])[] = [];
    const parts = kind === KINDS.paragraph ? [KIND.paragraph, KIND.character] : kind === KINDS.character ? [KIND.character] : kind === KINDS.table ? [KIND.table, KIND.paragraph, KIND.character] : [KIND.paragraph];
    for (const part of parts) {
      const long = u16(style, from), isParagraph = part === KIND.paragraph, own = style.subarray(from + 2 + (isParagraph ? 2 : 0), from + 2 + long);
      if (from + 2 + long > style.length) { tell('The formatting of a style is cut off', name); break; }
      if (isParagraph && long >= 2 && u16(style, from + 2) !== index && kind !== KINDS.list) tell('The formatting of a style is for another one', `${u16(style, from + 2)} in ${index}`);
      const look = checkLook(own, [part], `a style of kind ${kind}`, tell);
      const bad = part === KIND.character ? isBad(look, kind === KINDS.table ? NOT_FOR_CHARACTERS : [...NOT_FOR_CHARACTERS, 'CCnf']) : part === KIND.table ? isBad(look, NOT_FOR_TABLES)
        : kind === KINDS.list ? NAME.get(look.find(({ code }) => code !== CODE.PIlfo)?.code ?? 0) : isBad(look, kind === KINDS.table ? NOT_FOR_PARAGRAPHS : [...NOT_FOR_PARAGRAPHS, 'PCnf']);
      if (bad) tell('A style has formatting that no style may have', bad);
      looks.push(look);
      from += 2 + long + (long & 1);
    }
    if (!isRevised && from !== length + (length & 1) && from !== length) tell('A style is longer than what is in it', `${from} of ${length}`);
    styles.push({ id: flags & 0xfff, kind, base: kindAndBase >> 4, next: setsAndNext >> 4, link: size === 18 ? u16(style, 10) & 0xfff : 0, name, looks });
  }
  if (at !== data.length) tell('The styles are longer than what is in them', `${at} of ${data.length}`);

  // Names should not be there twice, but are in one of a hundred of Word's files.
  styles.forEach((style, index) => {
    if (!style) return;
    const { base, next, link, kind } = style;
    if (base !== NONE && (base === index || !styles[base])) tell('A style is based on one that is not there', `${style.name}: ${base}`);
    else if (base !== NONE && styles[base]!.kind !== kind) tell('A style is based on one of another kind', style.name);
    if (!styles[next]) tell('A style is followed by one that is not there', `${style.name}: ${next}`);
    if (link && !styles[link]) tell('A style is linked to one that is not there', `${style.name}: ${link}`);
    for (let at = base, left = styles.length; at !== NONE && styles[at]; at = styles[at]!.base) if (!left--) { tell('Styles are based on each other in a circle', style.name); break; }
  });
  // At the first places stand fixed ones.
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 65, 105, 107].forEach((id, index) => { if (styles[index] && styles[index]!.id !== id) tell('Another style stands at one of the fixed places', `${index}: ${styles[index]!.id} (${styles[index]!.name})`); });
  return styles;
}

// ---- lists ----

const NOT_A_FORMAT = [8, 9, 15, 19], NO_NUMBER = 0xff, BULLET = 0x17;
// Where a level ends.
function checkLevel(data: Uint8Array, at: number, level: number, tell: Tell): number {
  const format = data[at + 4]!, places = [...data.subarray(at + 6, at + 15)], used = places.slice(0, places.includes(0) ? places.indexOf(0) : 9), characters = data[at + 24]!, paragraphs = data[at + 25]!;
  const text = at + 28 + paragraphs + characters, letters = u16(data, text), hasNumbers = format !== NO_NUMBER && format !== BULLET;
  if (text + 2 + letters * 2 > data.length) { tell('A level of a list is cut off'); return data.length; }
  if (hasNumbers && (i32(data, at) < 0 || i32(data, at) > 0x7fff)) tell('A list begins with a number that it may not begin with', i32(data, at));
  if (NOT_A_FORMAT.includes(format)) tell('A level has a format of numbers that there is not', format);
  if ((data[at + 5]! & 3) > 2) tell('A level is aligned in a way that there is not');
  if (data[at + 15]! > 2) tell('Something follows a number that may not', data[at + 15]);
  if (used.length > level + 1 || used.some((place, i) => i > 0 && place <= used[i - 1]!)) tell('The places of numbers in a level are not in order or too many', `${used.join(' ')} in ${level}`);
  for (const place of used) {
    const number = u16(data, text + place * 2);
    if (place > letters || number > level) tell('A place in a level is for a number that is not there', `${number} at ${place} of ${letters} in ${level}`);
  }
  if (format === BULLET && (letters > 1 || used.length)) tell('A bullet is more than one character', letters);
  checkLook(data.subarray(at + 28, at + 28 + paragraphs), [KIND.paragraph], 'a level of a list', tell);
  checkLook(data.subarray(at + 28 + paragraphs, text), [KIND.character], 'a level of a list', tell);
  return text + 2 + letters * 2;
}

function checkLists(table: Uint8Array, fib: Fib, styles: readonly (Style | undefined)[], tell: Tell): number {
  const lists = fib.part('lists'), overrides = fib.part('listOverrides'), count = lists.length ? u16(lists) : 0, ids = new Set<number>();
  if (lists.length && lists.length !== 2 + count * 28) tell('The lists have another length than they say', `${lists.length} for ${count}`);
  let at = fib.at('lists') + lists.length;
  for (let i = 0; i < count; i++) {
    const list = lists.subarray(2 + i * 28, 30 + i * 28), id = i32(list), flags = list[26]!;
    if (ids.has(id) || id === -1) tell('Two lists have the same number, or one has none');
    ids.add(id);
    if (flags & 0xe0) tell('Something is set in a list that must be 0', flags);
    for (let level = 0; level < 9; level++) {
      const style = u16(list, 8 + level * 2);
      if (style !== NONE && styles[style]?.kind !== KINDS.paragraph) tell('A level of a list is for a style that is not there', style);
    }
    for (let level = 0; level < (flags & 1 ? 1 : 9); level++) at = checkLevel(table, at, level, tell);
  }
  if (overrides.length && at !== fib.at('listOverrides')) tell('There is something between the levels of the lists and their uses', fib.at('listOverrides') - at);
  const names = strings(fib.part('listNames'), 'listNames', 0, tell).texts.filter(Boolean);
  if (new Set(names).size !== names.length || names.some((name) => name.length > 255)) tell('Two lists have the same name, or one is too long');
  if (!overrides.length) return 0;
  const uses = u32(overrides);
  at = 4 + uses * 16;
  for (let i = 0; i < uses; i++) {
    const use = overrides.subarray(4 + i * 16, 20 + i * 16);
    if (!ids.has(i32(use))) tell('A use of a list is for a list that is not there');
    if (![0, 0xfc, 0xfd, 0xfe, 0xff].includes(use[13]!)) tell('A use of a list is for a field that there is not', use[13]);
    at += 4;
    for (let k = use[12]!; k > 0; k--) {
      const flags = overrides[at + 4]!, level = flags & 15;
      if (level > 8) tell('A use of a list changes a level that there is not', level);
      if ((flags & 0x30) === 0x10 && (i32(overrides, at) < 0 || i32(overrides, at) > 0x7fff)) tell('A list begins with a number that it may not begin with', i32(overrides, at));
      at += 8;
      if (flags & 0x20) at = checkLevel(overrides, at, level, tell);
    }
  }
  if (at !== overrides.length) tell('The uses of lists have another length than what is in them', `${at} of ${overrides.length}`);
  return uses;
}

// ---- what refers to them ----

export function checkStylesAndLists(table: Uint8Array, fib: Fib, text: TextOf, looks: Iterable<readonly Modification[]>, { fonts, authors }: Counts, tell: Tell): void {
  const styles = checkStyles(fib.part('styles'), tell), uses = checkLists(table, fib, styles, tell);
  const FONTS = ['CRgFtc0', 'CRgFtc1', 'CRgFtc2', 'CFtcBi'].map((name) => CODE[name]), AUTHORS = ['CIbstRMark', 'CIbstRMarkDel'].map((name) => CODE[name]), CHANGES = ['CPropRMark', 'CPropRMark90', 'PPropRMark', 'TPropRMark', 'SPropRMark'].map((name) => CODE[name]);
  const check = (look: readonly Modification[]): void => {
    for (const { code, value } of look) {
      if (FONTS.includes(code) && u16(value) >= Math.max(1, fonts)) tell('A font is used that is not there', `${u16(value)} of ${fonts}`);
      if (code === CODE.CSymbol && u16(value) >= fonts) tell('A font is used that is not there', `${u16(value)} of ${fonts}`);
      if (AUTHORS.includes(code) && u16(value) >= Math.max(1, authors)) tell('A change is by somebody who is not in the list', `${u16(value)} of ${authors}`);
      if (CHANGES.includes(code) && value[0] && u16(value, 1) >= Math.max(1, authors)) tell('A change is by somebody who is not in the list', `${u16(value, 1)} of ${authors}`);
      if (code === CODE.CIstd && styles[u16(value)]?.kind !== KINDS.character) tell('A style of characters is used that is not there', u16(value));
      if (code === CODE.TIstd && u16(value) !== NONE && styles[u16(value)]?.kind !== KINDS.table) tell('A table style is used that is not there', u16(value));
      if (code === CODE.PIlfo) { const use = u16(value) > 0xf801 ? -i16(value) : u16(value) === 0xf801 ? 0 : u16(value); if (use > uses && use !== OLD_NUMBERS) tell('A list is used that is not there', `${use} of ${uses}`); }
    }
  };
  for (const { style, look } of text.paragraphs) {
    if (styles[style]?.kind !== KINDS.paragraph) tell('A paragraph has a style that is not there', style);
    check(look);
  }
  for (const look of looks) check(look);
  for (const style of styles) for (const look of style?.looks ?? []) check(look);
}
