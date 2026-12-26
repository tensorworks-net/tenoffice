// The lists of a page. HTML has lists within lists, each with a kind of its own; Word has a list with nine levels. So a list
// that stands in no other makes one of Word's, and those within it are its levels, for as long as they fit.
import { entryOf, setEntry } from '../../core/entries.ts';
import type { XmlElement } from '../../core/package/xml.ts';
import type { AtRule } from '../../core/html/css.ts';
import type { Style } from '../../core/html/style.ts';
import type { WrittenSign } from '../../core/html/signs.ts';
import { cssLength, unquote } from '../../core/html/values.ts';
import { equal } from '../../core/equal.ts';
import { isSymbolFont } from '../../core/fonts/symbols.ts';
import type { List, ListDefinition, ListLevel } from '../model.ts';
import { formatNumber } from '../resolve/number-format.ts';
import { characterOf, fontOf, type Mutable } from './look.ts';
import type { WebItem } from './web-word.ts';

export const LEVELS = 9, STEP = 36, HANG = 18;

// The bullets and numbers that Word begins with, each level further in than the one before.
const BULLETS = [{ text: '\uf0b7', font: 'Symbol' }, { text: 'o', font: 'Courier New' }, { text: '\uf0a7', font: 'Wingdings' }] as const;
const NUMBERS = ['decimal', 'lowerLetter', 'lowerRoman'] as const;
const indent = (level: number): Pick<ListLevel, 'paragraph'> => ({ paragraph: { indentStart: STEP * (level + 1), indentFirst: -HANG } });
const bullet = (level: number, { text, font }: { readonly text: string; readonly font?: string } = BULLETS[level % 3]!): ListLevel =>
  ({ start: 1, format: 'bullet', text, ...indent(level), ...(font && { character: { font: { latin: font, other: font } } }) });
const number = (level: number, format: string = NUMBERS[level % 3]!): ListLevel => ({ start: 1, format, text: `%${level + 1}.`, ...indent(level) });

const FORMATS: Readonly<Record<string, string>> = {
  decimal: 'decimal', 'decimal-leading-zero': 'decimalZero', 'lower-alpha': 'lowerLetter', 'lower-latin': 'lowerLetter', 'upper-alpha': 'upperLetter', 'upper-latin': 'upperLetter', 'lower-roman': 'lowerRoman',
  'upper-roman': 'upperRoman', hebrew: 'hebrew1', hiragana: 'aiueoFullWidth', katakana: 'aiueoFullWidth', 'katakana-iroha': 'irohaFullWidth', 'cjk-ideographic': 'chineseCounting', 'cjk-decimal': 'japaneseDigitalTenThousand',
  'simp-chinese-informal': 'chineseCounting', 'simp-chinese-formal': 'chineseLegalSimplified', 'trad-chinese-informal': 'taiwaneseCounting', 'japanese-informal': 'japaneseCounting', 'japanese-formal': 'japaneseLegal',
  'korean-hangul-formal': 'koreanCounting', 'arabic-indic': 'arabicAlpha', thai: 'thaiNumbers', devanagari: 'hindiNumbers',
};
const SHAPES: Readonly<Record<string, { readonly text: string; readonly font?: string }>> = { disc: BULLETS[0], circle: BULLETS[1], square: BULLETS[2] };
// What Word writes for them, where the fonts have been left out.
const WITHOUT_FONT: typeof SHAPES = { '·': BULLETS[0], '\uf0b7': BULLETS[0], o: BULLETS[1], '§': BULLETS[2], '\uf0a7': BULLETS[2] };

// By what CSS calls it.
export function levelOf(type: string | undefined, level: number, isOrdered: boolean, value?: number): ListLevel {
  if (type === undefined) return isOrdered ? number(level, 'decimal') : bullet(level);
  if (type === 'none') return { start: 1, format: 'none', text: '', ...indent(level) };
  const shape = entryOf(SHAPES, type), own = /^["']/.test(type) ? unquote(type).trim() : undefined;
  if (own !== undefined) return isOrdered ? guess(own, undefined, level, value) : bullet(level, { text: own });
  if (shape) return bullet(level, shape);
  return entryOf(FORMATS, type) ? number(level, entryOf(FORMATS, type)) : isOrdered ? number(level, 'decimal') : bullet(level);
}

export interface OpenList {
  readonly id: string;
  readonly level: number;
  readonly isOrdered: boolean;
  readonly start?: number;                 // said, but not used yet
}

// Either the sign that Word wrote before a paragraph, or a list of HTML around it, with the number if the page says one.
interface SeenItem extends Partial<WrittenSign> { readonly look?: ListLevel; readonly value?: number | undefined }

export class Lists {
  readonly definitions: Record<string, Mutable<ListDefinition>> = {};
  readonly lists: Record<string, List> = {};
  readonly #claimed = new Map<string, Set<number>>(); // which levels of a definition a list of the page has given their look
  readonly #named = new Map<string, string>();        // lists that go on where they are named again: Word's and those of Google Docs
  readonly #counts = new Map<string, readonly number[]>(); // what the levels of Word's are at, by the definition
  readonly #sheet: readonly AtRule[];

  constructor(at: readonly AtRule[]) {
    this.#sheet = at.filter(({ name }) => name === 'list');
  }

  #add(levels: readonly ListLevel[], type: ListDefinition['type'] = 'hybrid'): string {
    const id = String(Object.keys(this.lists).length + 1);
    setEntry(this.definitions, id, { type, levels });
    setEntry(this.lists, id, { definition: id });
    this.#claimed.set(id, new Set());
    return id;
  }

  // An `ol` or `ul`. `around` is the list whose item it is in, `indentStart` how far in its text is.
  open(element: XmlElement, level: ListLevel, isOrdered: boolean, around: OpenList | undefined, isSecond: boolean): OpenList {
    const depth = around ? Math.min(LEVELS - 1, around.level + 1) : 0, { attributes } = element, start = Number.parseInt(attributes.start ?? '', 10), own: ListLevel = Number.isNaN(start) ? level : { ...level, start: Math.max(0, start) };
    const kix = /\blst-(kix_\w+)-(\d)/.exec(attributes.class ?? '');
    if (kix) return this.#again(`${kix[1]} ${isOrdered}`, Math.min(LEVELS - 1, Number(kix[2])), own, isOrdered, /\bstart\b/.test(attributes.class!) && kix[2] === '0');
    // A second list in the same item would go on counting.
    if (around && !isSecond && this.#claim(around.id, depth, own)) return { id: around.id, level: depth, isOrdered };
    const base = around && entryOf(this.definitions, entryOf(this.lists, around.id)!.definition)?.levels;
    return { id: this.#fresh(depth, own, isOrdered, base), level: depth, isOrdered };
  }
  #fresh(level: number, look: ListLevel, isOrdered: boolean, others: readonly ListLevel[] = Array.from({ length: LEVELS }, (_, i) => (isOrdered ? number(i) : bullet(i)))): string {
    const id = this.#add(others.map((other, i) => (i === level ? look : other)));
    this.#claimed.set(id, new Set([level]));
    return id;
  }

  #again(name: string, level: number, look: ListLevel, isOrdered: boolean, isNew: boolean): OpenList {
    let id = isNew ? undefined : this.#named.get(name);
    if (id === undefined || !this.#claim(id, level, look)) this.#named.set(name, (id = this.#fresh(level, look, isOrdered)));
    return { id, level, isOrdered };
  }

  // Word's on the web. If only the end of a list was copied, it goes on from there.
  web({ list, level, look, position }: WebItem): OpenList {
    const name = `web ${list}`, id = this.#named.get(name), known = id !== undefined && this.#claimed.get(id)?.has(level) ? entryOf(this.definitions, id)?.levels[level] : undefined;
    return this.#again(name, level, { ...look, start: known?.start ?? (id === undefined ? position : 1) }, look.format !== 'bullet', false);
  }

  // Whether the level is free or looks like that anyway.
  #claim(id: string, level: number, look: ListLevel): boolean {
    const claimed = this.#claimed.get(id), definition = entryOf(this.definitions, entryOf(this.lists, id)!.definition);
    if (!claimed || !definition) return false;
    if (claimed.has(level)) return equal(definition.levels[level], look);
    definition.levels = definition.levels.map((other, i) => (i === level ? look : other));
    claimed.add(level);
    return true;
  }

  // From this item on, counting goes on from a number that it says itself.
  restart({ id, level, isOrdered }: OpenList, start: number): OpenList {
    const next = String(Object.keys(this.lists).length + 1);
    setEntry(this.lists, next, { definition: entryOf(this.lists, id)!.definition, overrides: { [level]: { start } } });
    this.#claimed.set(next, this.#claimed.get(id) ?? new Set());
    return { id: next, level, isOrdered };
  }

  // How far in the text of a level is.
  indentOf({ id, level }: { readonly id: string; readonly level: number }): number {
    return entryOf(this.definitions, entryOf(this.lists, id)?.definition ?? '')?.levels[level]?.paragraph?.indentStart ?? STEP * (level + 1);
  }

  // ---- Word's ----

  // `mso-list: l0 level1 lfo1`: the list lfo1 is made from the definition l0, of which the style sheet has the levels. On
  // the clipboard of some programs only what is seen of the number is left.
  word(text: string, { sign = '', font, look: usual, value }: SeenItem = {}): { readonly id: string; readonly level: number } | undefined {
    const [, definition, depth, use] = /^\s*(l\d+)\s+level(\d)(?:\s+(lfo\d+))?/.exec(text) ?? [];
    if (!definition) return undefined;
    const name = `${definition} ${use ?? ''}`, level = Math.min(LEVELS, Math.max(1, Number(depth))) - 1;
    let id = this.#named.get(name);
    if (id === undefined) {
      const known = this.#levelsOf(definition);
      id = this.#add(known.some(Boolean) ? Array.from({ length: LEVELS }, (_, i) => known[i] ?? number(i)) : Array.from({ length: LEVELS }, (_, i) => number(i)));
      this.#claimed.set(id, new Set(known.flatMap((look, i) => (look ? [i] : []))));
      this.#named.set(name, id);
    }
    if (!this.#claimed.get(id)!.has(level)) {
      const look = sign || !usual ? guess(sign, font, level) : { ...usual, text: usual.text.replace(/%\d/, `%${level + 1}`) };
      this.#claim(id, level, { ...look, start: entryOf(this.definitions, entryOf(this.lists, id)!.definition)!.levels[level]!.start }); // an item below may have said it
    }
    const counted = this.#counted(id, level, sign.replace(/\s+/g, ''), value);
    if (counted !== id) this.#named.set(name, counted);
    return { id: counted, level };
  }

  // The number is to be the one that was seen, though only a part of the list was copied, or it had begun anew there.
  #counted(id: string, level: number, sign: string, value?: number): string {
    const { definition: name, overrides } = entryOf(this.lists, id)!, definition = entryOf(this.definitions, name)!, claimed = this.#claimed.get(id)!, before = this.#counts.get(name), counts = [...before ?? []];
    const usual = counts[level] === undefined ? overrides?.[level]?.start ?? definition.levels[level]!.start ?? 1 : counts[level] + 1, seen = numbersIn(sign, definition.levels, level, claimed), own = seen.get(level)?.value ?? value ?? usual;
    for (const [at, { value, format }] of seen) {
      if (at >= level || counts[at] !== undefined) continue;
      definition.levels = definition.levels.with(at, { ...definition.levels[at]!, format, start: value });
      counts[at] = value;
    }
    for (let at = 0; at < level; at++) counts[at] ??= definition.levels[at]!.start ?? 1;
    this.#counts.set(name, [...counts.slice(0, level), own]);
    if (own === usual) return id;
    if (before) return this.restart({ id, level, isOrdered: true }, own).id;
    setEntry(this.lists, id, { definition: name, overrides: { [level]: { start: own } } });
    return id;
  }

  // PowerPoint's: `kind` is 'bullet', or 'numbullet3,1' with the number that it begins with. Numbers of a kind go on until one begins again.
  slide({ kind = '', sign, font, size }: WrittenSign): { readonly id: string; readonly level: number } {
    const isNumber = kind.startsWith('num'), name = `${size} ${isNumber ? kind : `${kind} ${sign} ${font}`}`, start = Number(kind.split(',')[1] ?? 1), level = guess(sign, font, 0, start);
    const look = { ...level, start, ...(size && { character: { ...level.character, size, sizeComplex: size } }) };
    let id = this.#named.get(name);
    if (id === undefined || (isNumber && plainNumber(start, look.format) === sign.replace(/[^\p{L}\p{N}]+/gu, ''))) this.#named.set(name, (id = this.#add([look])));
    return { id, level: 0 };
  }

  #levelsOf(name: string): (ListLevel | undefined)[] {
    return Array.from({ length: LEVELS }, (_, i) => {
      const rules = this.#sheet.filter(({ prelude }) => prelude.trim() === `${name}:level${i + 1}`);
      return rules.length ? wordLevel(Object.fromEntries(rules.flatMap(({ declarations }) => declarations.map(({ name, value }) => [name, value]))), i) : undefined;
    });
  }
}

const WORD_FORMATS: Readonly<Record<string, string>> = {
  bullet: 'bullet', 'alpha-lower': 'lowerLetter', 'alpha-upper': 'upperLetter', 'roman-lower': 'lowerRoman', 'roman-upper': 'upperRoman', 'arabic-leading-zero': 'decimalZero', image: 'bullet', none: 'none',
  ordinal: 'ordinal', 'text': 'cardinalText', 'ordinal-text': 'ordinalText', 'hebrew': 'hebrew1',
};
function wordLevel(own: Style, level: number): ListLevel {
  const bare = own['mso-level-number-format'] === 'bullet' && own['font-family'] === undefined ? entryOf(WITHOUT_FONT, unquote(own['mso-level-text'] ?? '')) : undefined;
  const format = entryOf(WORD_FORMATS, own['mso-level-number-format'] ?? '') ?? 'decimal', text = own['mso-level-text'], start = cssLength(own['margin-left']), first = cssLength(own['text-indent']), font = fontOf(own['font-family']);
  const suffix = own['mso-level-suffix'], tab = cssLength(own['mso-level-tab-stop']), align = own['mso-level-number-position'], size = cssLength(own['font-size']) ?? 12, { size: _, sizeComplex: _1, ...character } = characterOf(own, size, {});
  const written = text === undefined ? (format === 'bullet' ? '\uf0b7' : `%${level + 1}.`) : unquote(text).replace(/\\(.)/g, '$1');
  return {
    start: Number.parseInt(own['mso-level-start-at'] ?? '1', 10) || 0, format, text: format === 'bullet' && font && isSymbolFont(font) ? toSymbols(written) : written,
    ...(suffix === 'space' ? { follow: 'space' } : suffix === 'none' ? { follow: 'nothing' } : {}), ...(align === 'center' ? { align } : align === 'right' ? { align: 'end' } : {}),
    ...(own['mso-level-legal-format'] === 'yes' && { legal: true }), paragraph: { indentStart: start ?? STEP * (level + 1), indentFirst: first ?? -HANG, ...(tab !== undefined && { tabs: [{ at: tab }] }) },
    ...(Object.keys(character).length || own['font-size'] ? { character: { ...character, ...(own['font-size'] && { size, sizeComplex: size }) } } : {}), ...(bare && bullet(level, bare)),
  };
}
const toSymbols = (text: string): string => text.replace(/[\x21-\xff]/g, (letter) => String.fromCharCode(0xf000 + letter.charCodeAt(0)));

// Which number of which level a sign shows, if it is written as the level has it: '2.c' for '%1.%2'. How levels above are written that
// nothing else is known of is seen from it as well.
function numbersIn(sign: string, levels: readonly ListLevel[], level: number, known: ReadonlySet<number>): Map<number, { readonly value: number; readonly format: string }> {
  const found = new Map<number, { readonly value: number; readonly format: string }>(), { text, format, legal } = levels[level]!;
  if (!sign || format === 'bullet' || format === 'none') return found;
  const places = [...text.matchAll(/%([1-9])/g)].map(([, at]) => Number(at) - 1), pattern = text.replace(/\s+/g, '').split(/%[1-9]/).map((part) => part.replace(/[^\p{L}\p{N}]/gu, '\\$&')).join('([\\p{L}\\p{N}\\p{M}]{1,20}?)');
  for (const [i, piece] of (new RegExp(`^${pattern}$`, 'u').exec(sign)?.slice(1) ?? []).entries()) {
    const at = places[i]!, usual = levels[at]!.format, own = known.has(at) ? usual : formatOf(piece) ?? usual, shown = legal ? 'decimal' : own;
    const value = /^\d+$/.test(piece) ? Number(piece) : ONE_TO_MOST.find((value) => plainNumber(value, shown) === piece);
    if (value !== undefined && plainNumber(value, shown) === piece) found.set(at, { value, format: own });
  }
  return found;
}

// What the numbers of lists are written with, those that are seen most first.
const SIGNS = ['decimal', 'lowerRoman', 'upperRoman', 'lowerLetter', 'upperLetter', 'ordinal', 'cardinalText', 'ordinalText', 'decimalFullWidth', 'decimalEnclosedCircle', 'chineseCounting', 'ideographTraditional', 'aiueoFullWidth',
  'ganada', 'russianLower', 'russianUpper', 'hebrew1', 'arabicAlpha', 'hindiNumbers', 'thaiLetters', 'thaiNumbers'] as const;
const PIECES = /\d+(?:st|nd|rd|th)(?!\p{L})|\p{Nd}+|第|[一二三四五六七八九十百]+|[\p{L}\p{M}]+|\p{No}/gu, ONE_TO_MOST = Array.from({ length: 50 }, (_, i) => i + 1);
let formats: Map<string, string> | undefined;

const plainNumber = (value: number, format: string): string => formatNumber(value, format).replace(/\u200c/g, '');

// The format of a number as it is written, that in which it is the smallest: 'v' is five and 'c' is three.
function formatOf(piece: string): string | undefined {
  if (/^\d+$/.test(piece)) return /^0\d$/.test(piece) ? 'decimalZero' : 'decimal';
  if (!formats) {
    formats = new Map();
    for (const value of ONE_TO_MOST) for (const format of SIGNS) {
      const text = plainNumber(value, format);
      if (!formats.has(text)) formats.set(text, format);
    }
  }
  return formats.get(piece);
}

// The level that has this sign: '1.', '(b)', 'Article 2', '第三章'. `value` is the number that is in it, if that is known.
function guess(sign: string, font: string | undefined, level: number, value?: number): ListLevel {
  const text = sign.replace(/\s+/g, ' ').trim(), pieces = text.match(PIECES) ?? [];
  if (font !== undefined && isSymbolFont(font)) return bullet(level, { text: toSymbols(text), font });
  if (!text) return bullet(level, BULLETS[0]);
  if (!pieces.length || text === 'o') return bullet(level, entryOf(WITHOUT_FONT, text) ?? { text });
  const formats = pieces.map(formatOf), last = formats.findLastIndex(Boolean), said = value === undefined ? -1 : formats.findLastIndex((format, i) => format && plainNumber(value, format) === pieces[i]), own = said < 0 ? last : said;
  // '2.1.' has the number of the level above, if there is one.
  const above = level ? [...formats.keys()].filter((i) => i < own && formats[i]).slice(-level) : [], first = level - above.length + 1;
  let i = -1;
  return { ...number(level, formats[own] ?? 'none'), text: text.replace(PIECES, (piece) => {
    i++;
    return i === own ? `%${level + 1}` : above.includes(i) ? `%${first + above.indexOf(i)}` : piece;
  }) };
}
