// Number format codes, '#,##0.00_);[Red]\(#,##0.00\)', taken apart: ECMA-376 part 1, 18.8.30 and 18.8.31. A code has up to four
// sections, for positive numbers, negative ones, zero and text, or for what their conditions say.
import type { Color } from '../../core/color.ts';
import { entryOf } from '../../core/entries.ts';
import { languageId } from './locale.ts';

export type Part =
  | { readonly type: 'literal'; readonly text: string }
  | { readonly type: 'pad'; readonly text: string }       // '_x': room as wide as this character
  | { readonly type: 'fill'; readonly text: string }      // '*x': the character repeated until the cell is full
  | { readonly type: 'digit'; readonly text: '0' | '#' | '?' }
  | { readonly type: 'point' | 'comma' | 'percent' | 'slash' | 'text' | 'general'; readonly text: string } // `text` is '@'
  | { readonly type: 'denominator'; readonly text: string }  // the 8 of '# ?/8'
  | { readonly type: 'exponent'; readonly text: string }     // 'E+', 'e-'…
  | { readonly type: 'date'; readonly text: string }         // a run of one letter: y, m, d, h, s, n (minutes), e, g, b, a
  | { readonly type: 'elapsed'; readonly text: string }      // [h], [mm], [ss]
  | { readonly type: 'half'; readonly text: string }         // 'AM/PM', 'A/P'
  | { readonly type: 'subseconds'; readonly text: string };  // the zeros of 'ss.000'

export type Operator = '<' | '<=' | '=' | '<>' | '>=' | '>';

export interface Section {
  readonly kind: 'general' | 'number' | 'scientific' | 'fraction' | 'date' | 'text';
  readonly parts: readonly Part[];
  readonly condition?: { readonly operator: Operator; readonly value: number };
  readonly color?: Color;
  readonly language?: number; // Windows' number of a language and country, from [$-407]
  readonly calendar?: number; // Windows' number of a calendar: 7 is the Thai one
  readonly digits?: number; // the shapes of digits, as [$-D000000] numbers them, or
  readonly chinese?: 1 | 2 | 3; // as [DBNum1] says: 一二三, 壹貳參, １２３, or
  readonly native?: number; // as LibreOffice's [NatNum1] says
  readonly firstYear?: boolean; // the first year of an era is 元年
  readonly refused?: boolean; // Excel does not take it: an n without quotes, a t before a point, digits in a date. Files have such codes all the same
}

export interface NumberCode {
  readonly sections: readonly Section[];
}

const COLORS: Readonly<Record<string, string>> = {
  black: '000000', blue: '0000FF', cyan: '00FFFF', green: '00FF00', magenta: 'FF00FF', red: 'FF0000', white: 'FFFFFF',
  yellow: 'FFFF00',
};

const LONGEST = 10_000;   // letters: Excel allows 255, and of millions `SECTION` could not remember where it had been
const parsed = new Map<string, NumberCode>();

export function parseNumberCode(code: string): NumberCode {
  let result = parsed.get(code);
  if (!result) {
    if (parsed.size > 5000) parsed.clear();
    parsed.set(code, (result = { sections: splitSections(code.slice(0, LONGEST)).map(parseSection) }));
  }
  return result;
}

const SECTION = /(?:"[^"]*(?:"|$)|\[[^\]]*(?:\]|$)|[\\_*][^]|[^;])*/y;

function splitSections(code: string): string[] {
  const sections: string[] = [];
  for (let at = 0; at <= code.length; at = SECTION.lastIndex + 1) {
    SECTION.lastIndex = at;
    sections.push(SECTION.exec(code)![0]);
  }
  return sections.slice(0, 4);
}

type Mutable<T> = { -readonly [K in keyof T]: T[K] };

const TOKEN = new RegExp(
  [
    '(?<quoted>"[^"]*(?:"|$))', '\\\\(?<escaped>[^])', '_(?<pad>[^])', '\\*(?<fill>[^])', '\\[(?<bracket>[^\\]]*)\\]',
    '(?<general>general)', '(?<half>am/pm|a/p|上午/下午|午前/午後)', '(?<calendar>b[12])', '(?<exponent>e[+-])',
    '(?<date>y+|m+|d+|h+|s+|e+|g+|b+|aaaa?)', '(?<digit>[0#?])', '/(?<denominator>[1-9]\\d*)', '(?<sign>[.,%/@])',
    '(?<other>[^])',
  ].join('|'),
  'giu',
);
const REFUSED = /^(?:n|t+\.)/i;
const SIGNS = { '.': 'point', ',': 'comma', '%': 'percent', '/': 'slash', '@': 'text' } as const;

function parseSection(source: string): Section {
  const section: Partial<Mutable<Section>> = {}, parts: Part[] = [];
  let hasColon = false;
  // Thai Excel's 't' before digits asks for Thai ones.
  if (/^t[0#?]/i.test(source)) {
    section.digits = 0x0d;
    source = source.slice(1);
  }
  for (const { groups = {}, index } of source.matchAll(TOKEN)) {
    const { quoted, escaped, pad, fill, bracket, half, calendar, exponent, date, digit, denominator, sign, other } = groups;
    if (quoted !== undefined) parts.push({ type: 'literal', text: quoted.replace(/^"|"$/g, '') });
    else if (escaped !== undefined || other !== undefined) {
      parts.push({ type: 'literal', text: (escaped ?? other)! });
      if (other && REFUSED.test(source.slice(index))) section.refused = true;
      hasColon ||= other === ':';
    }
    else if (pad !== undefined) parts.push({ type: 'pad', text: pad });
    else if (fill !== undefined) parts.push({ type: 'fill', text: fill });
    else if (bracket !== undefined) readBracket(bracket, section, parts);
    else if (half !== undefined) parts.push({ type: 'half', text: half });
    else if (calendar !== undefined) section.calendar = calendar[1] === '2' ? 6 : 1;
    else if (exponent !== undefined) parts.push({ type: 'exponent', text: exponent });
    else if (date !== undefined) parts.push({ type: 'date', text: date.toLowerCase() });
    else if (digit !== undefined) parts.push({ type: 'digit', text: digit as '0' });
    else if (denominator !== undefined) parts.push({ type: 'slash', text: '/' }, { type: 'denominator', text: denominator });
    else if (sign !== undefined) parts.push({ type: SIGNS[sign as '.'], text: sign });
    else parts.push({ type: 'general', text: '' });
  }
  const kind = kindOf(parts);
  if (kind === 'date') {
    const shown = dateParts(parts), parted = shown.filter(({ type }) => type === 'subseconds').map(({ text }) => text.length);
    const digits = parts.filter(({ type }) => type === 'digit').length;
    if (digits > parted.reduce((a, b) => a + b, 0) || Math.max(0, ...parted) > 3) section.refused = true;
    return { ...section, kind, parts: shown };
  }
  if (hasColon) section.refused = true;      // it is for times alone: 0\:00 has one between digits
  return { ...section, kind, parts: kind === 'text' || kind === 'general' ? parts : numberParts(parts, kind) };
}

function readBracket(text: string, section: Partial<Mutable<Section>>, parts: Part[]): void {
  const lower = text.toLowerCase();
  const condition = /^(<=|>=|<>|<|>|=)\s*([-+]?[\d.]+(?:e[-+]?\d+)?)$/.exec(lower);
  if (condition) section.condition = { operator: condition[1] as Operator, value: Number(condition[2]) };
  else if (/^(h+|m+|s+)$/.test(lower)) parts.push({ type: 'elapsed', text: lower });
  else if (entryOf(COLORS, lower)) section.color = { rgb: entryOf(COLORS, lower)! };
  else if (/^colou?r\s*\d+$/.test(lower)) section.color = { indexed: Number(lower.replace(/\D+/, '')) + 7 };
  else if (/^dbnum[123]$/.test(lower)) section.chinese = Number(lower[5]) as 1;
  else if (/^natnum[1-8]$/.test(lower)) section.native = Number(lower[6]);
  else if (/^\$-x-sys(?:date|time)$/.test(lower)) section.language = lower.endsWith('date') ? 0xf800 : 0xf400;
  else if (/^\$.*-[a-z]{2,3}(?:-[a-z\d]{1,8}){1,4}(?:,[\da-f]+)?$/.test(lower) && readTag(text, section, parts)) return;
  else if (text[0] === '$') {
    // [$€-407]: a currency, a language and what goes with it
    const dash = text.lastIndexOf('-'),
      code = dash > 0 && /^[\da-f]+$/i.test(text.slice(dash + 1)) ? parseInt(text.slice(dash + 1), 16) : undefined;
    const currency = text.slice(1, code === undefined ? undefined : dash);
    if (currency && !(code === undefined && /^-[a-z]/i.test(currency))) parts.push({ type: 'literal', text: currency }); // [$-xx-YY] is a language unknown here
    if (code === undefined) return;
    if (code & 0xffff) section.language = code & 0xffff;
    if ((code >> 16) & 0xff) section.calendar = (code >> 16) & 0xff;
    if (code >>> 24) section.digits = code >>> 24;
  }
}

// Later versions of Excel name languages, with the numbers of a calendar and of digits behind them: [$-th-TH,D07]
function readTag(text: string, section: Partial<Mutable<Section>>, parts: Part[]): boolean {
  const [, currency = '', tag = '', option = ''] = /^\$(.*?)-([a-z]{2,3}(?:-[a-z\d]{1,8}){1,4})(?:,([\da-f]+))?$/i.exec(text) ?? [],
    language = languageId(tag),
    numbers = parseInt(option || '0', 16);
  if (language === undefined) return false;
  if (currency) parts.push({ type: 'literal', text: currency });
  section.language = language;
  if (numbers & 0x7f) section.calendar = numbers & 0x7f;
  if (numbers >> 8) section.digits = numbers >> 8;
  if (/-x-gannen$/i.test(tag)) section.firstYear = true;
  return true;
}

function kindOf(parts: readonly Part[]): Section['kind'] {
  const types = new Set(parts.map(({ type }) => type));
  if (types.has('elapsed') || types.has('half') || types.has('date')) return 'date';
  if (types.has('text')) return 'text';
  if (types.has('general')) return 'general';
  if (types.has('exponent') && types.has('digit')) return 'scientific';
  return types.has('slash') &&
    parts.findIndex(({ type }) => type === 'digit') < parts.findIndex(({ type }) => type === 'slash') &&
    types.has('digit')
    ? 'fraction'
    : 'number';
}

// In a number, what has no meaning there is shown as it is. So are commas that do not follow a digit, though only one of several.
function numberParts(parts: readonly Part[], kind: Section['kind']): Part[] {
  const isPlain = ({ type }: Part): boolean =>
    (type === 'exponent' && kind !== 'scientific') || ((type === 'slash' || type === 'denominator') && kind !== 'fraction');
  const out: Part[] = [];
  parts.forEach((part, i) => {
    const before = out.at(-1), isLoose = part.type === 'comma' && (before === undefined || before.type === 'literal');
    if (isLoose && parts[i - 1]?.type === 'comma') return;
    out.push(isLoose || isPlain(part) ? { type: 'literal', text: part.text } : part);
  });
  return out;
}

// In a date, zeros behind a point are parts of a second, and m is minutes (written n from here on) next to hours and seconds.
function dateParts(parts: readonly Part[]): Part[] {
  const out: Part[] = [];
  let last = '';                           // the letter of the last date or time before
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i]!;
    if (part.type === 'point' && parts[i + 1]?.type === 'digit' && parts[i + 1]!.text === '0') {
      let zeros = '';
      while (parts[i + 1]?.type === 'digit' && parts[i + 1]!.text === '0') zeros += parts[++i]!.text;
      out.push({ type: 'subseconds', text: zeros });
    } else if (part.type === 'date') {
      const next = parts.slice(i + 1).find(({ type }) => type === 'date' || type === 'elapsed')?.text[0];
      const isMinutes =
        part.text[0] === 'm' && part.text.length < 3 && (last === 'h' || next === 's' || (last === 's' && next === 'h'));
      last = part.text[0]!;
      out.push(isMinutes ? { type: 'date', text: part.text.replaceAll('m', 'n') } : part);
    } else if (part.type === 'elapsed') {
      last = part.text[0]!;
      out.push(part);
    } else if (['half', 'pad', 'fill', 'literal'].includes(part.type)) out.push(part);
    else out.push({ type: 'literal', text: part.text });
  }
  return out;
}

// ---- which section ----

const holds = (value: number, { operator, value: limit }: { readonly operator: Operator; readonly value: number }): boolean => {
  switch (operator) {
    case '<': return value < limit;
    case '<=': return value <= limit;
    case '=': return value === limit;
    case '<>': return value !== limit;
    case '>=': return value >= limit;
    case '>': return value > limit;
  }
};

const GENERAL: Section = { kind: 'general', parts: [{ type: 'general', text: '' }] };

// The section for a number, and whether it stands for the minus sign: it does if only negative numbers get there.
// Undefined if no section takes the number, which Excel shows as #####.
export function sectionFor(code: NumberCode, value: number): { readonly section: Section; readonly signed: boolean } | undefined {
  let { sections } = code;
  if (sections.at(-1)!.kind === 'text' || sections.length === 4) sections = sections.slice(0, -1);
  if (!sections.length)
    return { section: { ...GENERAL, ...(code.sections[0]!.color && { color: code.sections[0]!.color }) }, signed: false };
  const [first, second, third] = sections as [Section, Section?, Section?];
  if (!first.condition && !second?.condition) {
    if (value < 0 && second) return { section: second, signed: true };
    return { section: value === 0 && third ? third : first, signed: false };
  }
  // Without a condition of its own, the first section is for positive numbers and the second for negative ones, or for
  // the rest if there is no third.
  const a = first.condition ?? { operator: third ? '>' : '>=', value: 0 } as const;
  const b = second?.condition ?? (third && first.condition ? { operator: '<', value: 0 } as const : undefined);
  const onlyNegative = (condition: { readonly operator: Operator; readonly value: number }): boolean =>
    (condition.operator === '<' && condition.value <= 0) ||
    (condition.operator === '<=' && condition.value < 0) ||
    (condition.operator === '=' && condition.value < 0);
  if (holds(value, a)) return { section: first, signed: onlyNegative(a) };
  if (second && (!b || holds(value, b))) {
    const rest = !b && ((a.operator === '>' && a.value <= 0) || (a.operator === '>=' && a.value <= 0));
    return { section: second, signed: b ? onlyNegative(b) : rest };
  }
  return third ? { section: third, signed: false } : undefined;
}

// The section for text, or undefined if text is shown as it is.
export function textSection({ sections }: NumberCode): Section | undefined {
  return sections[3] ?? (sections.at(-1)!.kind === 'text' ? sections.at(-1) : undefined);
}

// Whether numbers in this format are dates or times.
export const isDateCode = (code: string | undefined): boolean =>
  code !== undefined && code !== 'General' && parseNumberCode(code).sections[0]!.kind === 'date';
