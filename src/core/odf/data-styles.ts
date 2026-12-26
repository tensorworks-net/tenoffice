// Data styles (§16.29) ↔ number format codes. A data style spells a format out as elements, one for the digits, one for
// each part of a date, and texts between them; what a code has as sections ('0;[Red]-0') are styles of their own there,
// which the main one names with the condition for each.
import { INDEXED_COLORS } from '../color-names.ts';
import { entryOf } from '../entries.ts';
import { elements, textContent, xml, type XmlElement } from '../package/xml.ts';
import { languageId, languageTag } from '../text/languages.ts';
import type { OdfStyles } from './styles.ts';
import { amount, integer, number, type Attributes } from './values.ts';

// ---- reading ----

const COLORS: Readonly<Record<string, string>> = {
  '000000': 'Black', '0000FF': 'Blue', '00FFFF': 'Cyan', '00FF00': 'Green', FF00FF: 'Magenta', FF0000: 'Red', FFFFFF: 'White', FFFF00: 'Yellow',
};
const colorCode = (text: string | undefined): string => {
  const hex = text?.replace('#', '').toUpperCase() ?? '', index = INDEXED_COLORS.indexOf(hex);
  return entryOf(COLORS, hex) ? `[${entryOf(COLORS, hex)}]` : index > 7 ? `[Color${index - 7}]` : '';
};

// The digits a style writes numbers with ('๑', '壹'), as codes ask for them.
const DIGITS: Readonly<Record<string, string>> = {
  一: '[DBNum1]', 壹: '[DBNum2]', '１': '[DBNum3]', '\u0661': '[$-2000000]', '\u06f1': '[$-3000000]', '\u0967': '[$-4000000]', '\u0e51': '[$-D000000]',
};

const isLong = ({ attributes }: XmlElement): boolean => attributes['number:style'] === 'long';
const isTextual = ({ attributes }: XmlElement): boolean => attributes['number:textual'] === 'true';

// The letters for a part of a date, by calendar where it is written in another way.
const DATE_PARTS: Readonly<Record<string, (element: XmlElement) => string>> = {
  'number:day': (element) => (isLong(element) ? 'dd' : 'd'),
  'number:month': (element) => (isTextual(element) ? (isLong(element) ? 'mmmm' : 'mmm') : isLong(element) ? 'mm' : 'm'),
  'number:year': (element) => {
    const calendar = element.attributes['number:calendar'];
    if (calendar === 'gengou') return isLong(element) ? 'ee' : 'e';
    return calendar === 'buddhist' ? 'bbbb' : isLong(element) ? 'yyyy' : 'yy';
  },
  'number:era': (element) => (isLong(element) ? 'ggg' : 'g'),
  'number:day-of-week': (element) => (isLong(element) ? 'dddd' : 'ddd'),
  'number:week-of-year': () => '',
  'number:quarter': (element) => (isLong(element) ? '"Quarter"' : '"Q"'),
  'number:hours': (element) => (isLong(element) ? 'hh' : 'h'),
  'number:minutes': (element) => (isLong(element) ? 'mm' : 'm'),
  'number:seconds': (element) => (isLong(element) ? 'ss' : 's') + decimals(amount(element.attributes['number:decimal-places'], MOST_DIGITS) ?? 0),
  'number:am-pm': () => 'AM/PM',
};
const MOST_DIGITS = 40;
const decimals = (places: number, least = places): string => (places > 0 ? `.${'0'.repeat(Math.min(least, places))}${'#'.repeat(Math.max(0, places - least))}` : '');

// Characters that mean themselves in any code, and those that do in dates.
const PLAIN = /^[-$+/():!^&'~{}<>= ]+$/, PLAIN_IN_DATES = /^[-$+/():!^&'~{}<>= .,]+$/;
const quote = (text: string, plain = PLAIN): string =>
  (!text || plain.test(text) ? text : text.includes('"') ? text.split('"').map((part) => (part ? `"${part}"` : '')).join('\\"') : `"${text}"`);

// Characters as wide as two spaces, which stand for room that is as wide as the character.
const isWide = (character: string): boolean => /[A-Zmw%@&\u0080-\uffff]/.test(character);

// A text with room in it: 'loext:blank-width-char="-1_)3"' says for which characters the spaces at 1 and 3 stand.
function textCode(element: XmlElement, plain: RegExp): string {
  const text = textContent(element), widths = element.attributes['loext:blank-width-char'];
  if (!widths) return quote(text, plain);
  let out = '', at = 0;
  for (const [, character = ' ', place] of widths.matchAll(/([^])(\d{0,9})(?:_|$)/g)) {
    const from = Number(place || 0);
    out += `${quote(text.slice(at, from), plain)}_${character}`;
    at = from + (isWide(character) && text[from + 1] === ' ' ? 2 : 1);
  }
  return out + quote(text.slice(at), plain);
}

function digitsCode(attributes: Attributes, element?: XmlElement): string {
  const places = amount(attributes['number:decimal-places'], MOST_DIGITS);
  const least = amount(attributes['number:min-decimal-places'] ?? attributes['loext:min-decimal-places'], MOST_DIGITS) ?? (attributes['number:decimal-replacement'] === '' ? 0 : places ?? 0);
  const whole = amount(attributes['number:min-integer-digits'], MOST_DIGITS) ?? 0, blank = amount(attributes['loext:max-blank-integer-digits'], MOST_DIGITS) ?? 0;
  const grouping = attributes['number:grouping'] === 'true', texts = [...elements(element, 'number:embedded-text')];
  const factor = number(attributes['number:display-factor']) ?? 1;
  if (element && places === undefined && !grouping && whole <= 1 && !blank && !texts.length && factor === 1) return 'General';
  const digits = ['0'.repeat(Math.max(0, Math.min(whole, 40) - blank)), '?'.repeat(Math.min(blank, 40))].join(''); // backwards
  const length = Math.max(digits.length, grouping ? 4 : 1, ...texts.map((text) => Math.min((integer(text.attributes['number:position']) ?? 0) + 1, 40))); // a text between digits has one before it
  let out = '';
  for (let place = length; place > 0; place--) { // counted from the point
    for (const text of texts) if (integer(text.attributes['number:position']) === place) out += quote(textContent(text));
    out += digits[place - 1] ?? '#';
    if (grouping && place > 1 && place % 3 === 1) out += ',';
  }
  for (const text of texts) if (integer(text.attributes['number:position']) === 0) out += quote(textContent(text));
  return out + decimals(places ?? 0, least) + ','.repeat(Math.max(0, Math.round(Math.log10(factor) / 3)));
}

function scientificCode({ attributes }: XmlElement): string {
  const interval = amount(attributes['number:exponent-interval'] ?? attributes['loext:exponent-interval'], MOST_DIGITS) ?? 1, whole = amount(attributes['number:min-integer-digits'], MOST_DIGITS) ?? 1;
  const digits = digitsCode({ ...attributes, 'number:decimal-places': attributes['number:decimal-places'] ?? '0' });
  const signed = (attributes['number:forced-exponent-sign'] ?? attributes['loext:forced-exponent-sign']) !== 'false';
  return `${'#'.repeat(Math.max(0, interval - whole))}${digits}E${signed ? '+' : '-'}${'0'.repeat(amount(attributes['number:min-exponent-digits'], MOST_DIGITS) ?? 2)}`;
}

function fractionCode({ attributes }: XmlElement): string {
  const whole = amount(attributes['number:min-integer-digits'], MOST_DIGITS), numerator = amount(attributes['number:min-numerator-digits'], MOST_DIGITS) ?? 1;
  const most = integer(attributes['number:max-denominator-value'] ?? attributes['loext:max-denominator-value']);
  const below = integer(attributes['number:denominator-value']) ?? '?'.repeat(most ? String(most).length : amount(attributes['number:min-denominator-digits'], MOST_DIGITS) ?? 1);
  return `${whole === undefined ? '' : `${'0'.repeat(whole) || '#'} `}${'?'.repeat(Math.max(1, numerator))}/${below}`;
}

function currencyCode(element: XmlElement): string {
  const { 'number:language': language, 'number:country': country } = element.attributes, symbol = textContent(element);
  const id = language ? languageId(country && country !== 'none' ? `${language}-${country}` : language) : undefined;
  return id === undefined ? quote(symbol) : `[$${symbol}-${id.toString(16).toUpperCase()}]`;
}

const BOOLEAN = '"TRUE";"TRUE";"FALSE"';

// One style by itself, without those for other values.
function sectionCode(style: XmlElement): string {
  const { attributes } = style;
  const isDate = style.name === 'number:date-style' || style.name === 'number:time-style', plain = isDate ? PLAIN_IN_DATES : PLAIN;
  let out = '', color = '', elapsed = attributes['number:truncate-on-overflow'] === 'false', named = false;
  for (const element of elements(style)) {
    const { name } = element;
    const part = entryOf(DATE_PARTS, name);
    if (part) {
      let code = part(element);
      if (elapsed && /^(hh?|mm?|ss?)/.test(code) && name !== 'number:month') {
        code = code.replace(/^\w+/, '[$&]');
        elapsed = false;
      }
      named ||= isTextual(element) || name === 'number:day-of-week' || name === 'number:era';
      out += code;
    } else if (name === 'style:text-properties') color = colorCode(element.attributes['fo:color']);
    else if (name === 'number:text' || name === 'loext:text') out += textCode(element, plain);
    else if (name === 'number:fill-character' || name === 'loext:fill-character') out += textContent(element) ? `*${textContent(element)[0]}` : '';
    else if (name === 'number:number') out += digitsCode(element.attributes, element);
    else if (name === 'number:scientific-number') out += scientificCode(element);
    else if (name === 'number:fraction') out += fractionCode(element);
    else if (name === 'number:currency-symbol') out += currencyCode(element);
    else if (name === 'number:text-content') out += '@';
  }
  if (style.name === 'number:percentage-style') out = out.replaceAll('"%"', '%').replace(/"([^"]*)%"/g, (_, text: string) => `${quote(text)}%`);
  // The language only matters for the names of months and days.
  const language = named && attributes['number:language'] ? languageId([attributes['number:language'], attributes['number:country']].filter(Boolean).join('-')) : undefined;
  return color + (entryOf(DIGITS, attributes['number:transliteration-format'] ?? '') ?? '') + (language === undefined ? '' : `[$-${language.toString(16).toUpperCase()}]`) + out;
}

interface Condition { readonly operator: string; readonly value: number }

const parseCondition = (text: string | undefined): Condition | undefined => {
  const match = /^\s*(?:value\(\)\s*)?(<=|>=|!=|<>|<|>|=)\s*(-?[\d.]+(?:e[+-]?\d+)?)\s*$/i.exec(text ?? '');
  return match ? { operator: match[1] === '!=' ? '<>' : match[1]!, value: Number(match[2]) } : undefined;
};
const isAny = ({ operator, value }: Condition): boolean => operator === '<=' && value > 1e300;
const is = (condition: Condition | undefined, operator: string): boolean => condition?.operator === operator && condition.value === 0;

// The code of a data style, or undefined if there is no such style.
export function formatCode(name: string | undefined, styles: OdfStyles): string | undefined {
  const style = styles.data(name);
  if (!style) return undefined;
  if (style.name === 'number:boolean-style') return BOOLEAN;
  const base = sectionCode(style);
  const sections: { condition: Condition; code: string; style: string }[] = [];
  for (const { attributes } of elements(style, 'style:map')) {
    const condition = parseCondition(attributes['style:condition']), applied = attributes['style:apply-style-name'] ?? '', other = styles.data(applied);
    // One style may be named for two conditions that are one to a code.
    if (condition && other && other !== style && sections.length < 3 && sections.at(-1)?.style !== applied) sections.push({ condition, code: sectionCode(other), style: applied });
  }
  if (!sections.length) return base;
  const [first, second, third] = sections, isText = style.name === 'number:text-style';
  const usual = isText
    ? isAny(sections.at(-1)!.condition) && !second || (is(first?.condition, '>') || is(first?.condition, '>=')) && (!second || is(second.condition, '<')) && (!third || is(third.condition, '='))
    : second ? is(first?.condition, '>') && is(second.condition, '<') && !third : is(first?.condition, '>=');
  const codes = sections.map(({ condition, code }, i) => (usual || (isText && i > 0 && i === sections.length - 1 && isAny(condition)) ? code : `[${condition.operator}${condition.value}]${code}`));
  return [...codes, base].join(';');
}

// ---- writing ----

type Token = { readonly kind: 'text' | 'pad' | 'fill' | 'digit' | 'date' | 'elapsed' | 'half' | 'exponent' | 'percent' | 'at' | 'general' | 'currency' | 'point' | 'comma' | 'slash'; readonly text: string; readonly language?: number };
interface Parsed {
  readonly tokens: readonly Token[];
  readonly condition?: Condition;
  readonly color?: string;
  readonly language?: number;
  readonly digits?: string;
}

const LONGEST = 10_000;   // letters: Excel allows 255, and of millions `SECTION` could not remember where it had been
const SECTION = /(?:"[^"]*(?:"|$)|\[[^\]]*(?:\]|$)|[\\_*][^]|[^;])*/y;
const TOKEN = /"([^"]*)(?:"|$)|\\([^])|_([^])|\*([^])|\[([^\]]{0,255})\]|(general)|(am\/pm|a\/p)|(e[+-])|(y+|m+|d+|h+|s+|e+|g+|b+|aaaa?)|([0#?])|\/([1-9]\d*)|([.,%/@])|([^])/giu;

export function splitCode(code: string): string[] {
  const sections: string[] = [];
  for (let at = 0; at <= code.length; at = SECTION.lastIndex + 1) {
    SECTION.lastIndex = at;
    sections.push(SECTION.exec(code)![0]);
  }
  return sections.slice(0, 4);
}

function parseSection(source: string): Parsed {
  const tokens: Token[] = [];
  let condition: Condition | undefined, color: string | undefined, language: number | undefined, digits: string | undefined;
  for (const [, quoted, escaped, pad, fill, bracket, general, half, exponent, date, digit, below, sign, other] of source.matchAll(TOKEN)) {
    const text = quoted ?? escaped ?? other;
    if (text !== undefined) tokens.push({ kind: 'text', text });
    else if (pad !== undefined) tokens.push({ kind: 'pad', text: pad });
    else if (fill !== undefined) tokens.push({ kind: 'fill', text: fill });
    else if (general !== undefined) tokens.push({ kind: 'general', text: general });
    else if (half !== undefined) tokens.push({ kind: 'half', text: half });
    else if (exponent !== undefined) tokens.push({ kind: 'exponent', text: exponent });
    else if (date !== undefined) tokens.push({ kind: 'date', text: date.toLowerCase() });
    else if (digit !== undefined) tokens.push({ kind: 'digit', text: digit });
    else if (below !== undefined) tokens.push({ kind: 'slash', text: '/' }, { kind: 'digit', text: below }); // the 8 of '# ?/8'
    else if (sign !== undefined) tokens.push({ kind: ({ '.': 'point', ',': 'comma', '%': 'percent', '/': 'slash', '@': 'at' } as const)[sign as '.'], text: sign });
    else if (bracket !== undefined) {
      const lower = bracket.toLowerCase(), index = /^colou?r\s*(\d+)$/.exec(lower)?.[1];
      const currency = /^\$(.*?)(?:-([0-9a-f]+))?$/i.exec(bracket), id = currency?.[2] ? Number.parseInt(currency[2], 16) : undefined;
      if (/^(h+|m+|s+)$/.test(lower)) tokens.push({ kind: 'elapsed', text: lower });
      else if (index) color = INDEXED_COLORS[Number(index) + 7];
      else if (parseCondition(lower)) condition = parseCondition(lower);
      else if (Object.entries(DIGITS).some(([, code]) => code.toLowerCase() === `[${lower}]`)) digits = Object.keys(DIGITS).find((key) => entryOf(DIGITS, key)!.toLowerCase() === `[${lower}]`);
      else if (currency?.[1]) tokens.push({ kind: 'currency', text: currency[1], ...(id !== undefined && { language: id }) });
      else if (id !== undefined && id & 0xffff) language = id & 0xffff;
      else color ??= Object.keys(COLORS).find((hex) => entryOf(COLORS, hex)!.toLowerCase() === lower);
    }
  }
  return { tokens, ...(condition && { condition }), ...(color && { color }), ...(language && { language }), ...(digits && { digits }) };
}

const languageAttributes = (id: number | undefined): Attributes => {
  const [language, ...rest] = (id === undefined ? undefined : languageTag(id))?.split('-') ?? [], country = rest.at(-1);
  return language ? { 'number:language': language, ...(country && /^([A-Z]{2}|\d{3})$/.test(country) && { 'number:country': country }) } : {};
};

// Texts with room and filling between two parts of a number: together they make one text, or two around the filling.
class Content {
  readonly children: XmlElement[] = [];
  #text = '';
  #blanks: string[] = [];

  text(text: string): void {
    this.#text += text;
  }
  pad(character: string): void {
    this.#blanks.push(`${character}${this.#text.length || ''}`);
    this.#text += isWide(character) ? '  ' : ' ';
  }
  add(...elements: XmlElement[]): void {
    if (this.#text) this.children.push(xml('number:text', { 'loext:blank-width-char': this.#blanks.join('_') || undefined }, this.#text));
    this.#text = '';
    this.#blanks = [];
    this.children.push(...elements);
  }
}

const long = (yes: boolean): Attributes => (yes ? { 'number:style': 'long' } : {});

function datePart(token: Token, isMinutes: boolean): XmlElement | undefined {
  const { text } = token, count = text.length;
  switch (text[0]) {
    case 'y': return xml('number:year', long(count > 2));
    case 'e': return xml('number:year', { 'number:calendar': 'gengou', ...long(count > 1) });
    case 'b': return xml('number:year', { 'number:calendar': 'buddhist', ...long(count > 2) });
    case 'g': return xml('number:era', { 'number:calendar': 'gengou', ...long(count > 2) });
    case 'd': return count > 2 ? xml('number:day-of-week', long(count > 3)) : xml('number:day', long(count > 1));
    case 'a': return xml('number:day-of-week', long(count > 3));
    case 'h': return xml('number:hours', long(count > 1));
    case 's': return xml('number:seconds', long(count > 1));
    case 'm': return isMinutes ? xml('number:minutes', long(count > 1)) : xml('number:month', { ...long(count === 2 || count > 3), ...(count > 2 && { 'number:textual': 'true' }) });
    default: return undefined;
  }
}

function writeDate(tokens: readonly Token[], content: Content): void {
  let last = '';
  tokens.forEach((token, i) => {
    const isTime = token.kind === 'elapsed', next = tokens.slice(i + 1).find(({ kind }) => kind === 'date' || kind === 'elapsed')?.text[0];
    if (token.kind === 'date' || isTime) {
      const element = datePart(token, isTime || (token.text.length < 3 && (last === 'h' || next === 's')));
      last = token.text[0]!;
      let places = 0;
      if (last === 's' && tokens[i + 1]?.kind === 'point') while (tokens[i + 2 + places]?.text === '0') places++;
      if (element) content.add(places ? xml(element.name, { ...element.attributes, 'number:decimal-places': places }) : element);
    } else if (token.kind === 'half') content.add(xml('number:am-pm'));
    else if (token.kind === 'pad') content.pad(token.text);
    else if (token.kind === 'fill') content.add(xml('number:fill-character', null, token.text));
    else if (token.kind === 'text' || token.kind === 'currency' || token.kind === 'comma' || token.kind === 'slash' || token.kind === 'percent') content.text(token.text);
    else if (token.kind === 'point' && !(tokens[i - 1]?.text[0] === 's' && tokens[i + 1]?.text === '0')) content.text('.');
  });
}

const DIGIT_KINDS: ReadonlySet<Token['kind']> = new Set(['digit', 'point', 'comma', 'exponent', 'slash']);

function writeNumber(tokens: readonly Token[], content: Content): void {
  const first = tokens.findIndex(({ kind }) => kind === 'digit' || (kind === 'point')), last = tokens.findLastIndex(({ kind }) => kind === 'digit');
  let end = last;
  while (tokens[end + 1]?.kind === 'comma') end++;
  tokens.forEach((token, i) => {
    if (i === first && last >= first) {
      const digits = tokens.slice(first, end + 1);
      content.add(digits.some(({ kind }) => kind === 'exponent') ? writeScientific(digits)
        : digits.some(({ kind }) => kind === 'slash') ? writeFraction(digits) : writeDigits(digits));
    } else if (i > first && i <= end && first >= 0) return;
    else if (token.kind === 'general') content.add(xml('number:number', { 'number:min-integer-digits': 1 }));
    else if (token.kind === 'at') content.add(xml('number:text-content'));
    else if (token.kind === 'pad') content.pad(token.text);
    else if (token.kind === 'fill') content.add(xml('number:fill-character', null, token.text));
    else if (token.kind === 'currency') content.add(xml('number:currency-symbol', languageAttributes(token.language), token.text));
    else if (!DIGIT_KINDS.has(token.kind) || token.kind === 'slash') content.text(token.text);
  });
}

const count = (tokens: readonly Token[], text: string): number => tokens.filter((token) => token.kind === 'digit' && token.text === text).length;

function digitAttributes(tokens: readonly Token[]): Record<string, string | number | undefined> {
  const point = tokens.findIndex(({ kind }) => kind === 'point');
  const whole = point < 0 ? tokens : tokens.slice(0, point), after = point < 0 ? [] : tokens.slice(point + 1).filter(({ kind }) => kind === 'digit');
  const least = after.findLastIndex(({ text }) => text === '0') + 1, blank = count(whole, '?');
  return {
    'number:decimal-places': after.length,
    'number:min-decimal-places': least === after.length ? undefined : least,
    'loext:max-blank-integer-digits': blank || undefined,
    'number:min-integer-digits': count(whole, '0') + blank, // the blank ones are among them
    'number:grouping': whole.some(({ kind }, i) => kind === 'comma' && whole.slice(i).some((token) => token.kind === 'digit')) ? 'true' : undefined,
  };
}

function writeDigits(tokens: readonly Token[]): XmlElement {
  let end = tokens.length, commas = 0;
  while (tokens[end - 1]?.kind === 'comma') { end--; commas++; }
  const used = tokens.slice(0, end), point = used.findIndex(({ kind }) => kind === 'point'), whole = point < 0 ? used : used.slice(0, point);
  // Texts between digits, by how many digits there are up to the point.
  const texts = whole.flatMap((token, i) => (token.kind === 'text' ? [xml('number:embedded-text', { 'number:position': whole.slice(i).filter(({ kind }) => kind === 'digit').length }, token.text)] : []));
  return xml('number:number', { ...digitAttributes(used), 'number:display-factor': commas ? 1000 ** commas : undefined }, joinTexts(texts));
}

const joinTexts = (texts: readonly XmlElement[]): XmlElement[] => {
  const out: XmlElement[] = [];
  for (const text of texts) {
    const before = out.at(-1);
    if (before?.attributes['number:position'] === text.attributes['number:position']) out[out.length - 1] = { ...text, children: [textContent(before) + textContent(text)] };
    else out.push(text);
  }
  return out;
};

function writeScientific(tokens: readonly Token[]): XmlElement {
  const at = tokens.findIndex(({ kind }) => kind === 'exponent'), mantissa = tokens.slice(0, at), point = mantissa.findIndex(({ kind }) => kind === 'point');
  const interval = (point < 0 ? mantissa : mantissa.slice(0, point)).filter(({ kind }) => kind === 'digit').length;
  return xml('number:scientific-number', {
    ...digitAttributes(mantissa), 'number:min-exponent-digits': tokens.length - at - 1,
    'number:exponent-interval': interval > 1 ? interval : undefined, 'number:forced-exponent-sign': tokens[at]!.text.endsWith('+') ? 'true' : 'false',
  });
}

function writeFraction(tokens: readonly Token[]): XmlElement {
  const slash = tokens.findIndex(({ kind }) => kind === 'slash'), before = tokens.slice(0, slash), below = tokens.slice(slash + 1).filter(({ kind }) => kind === 'digit');
  let start = slash;
  while (before[start - 1]?.kind === 'digit') start--;
  const whole = before.slice(0, start).filter(({ kind }) => kind === 'digit'), fixed = below.find(({ text }) => /[1-9]/.test(text))?.text;
  return xml('number:fraction', {
    'number:min-integer-digits': whole.length ? whole.filter(({ text }) => text === '0').length : undefined,
    'number:min-numerator-digits': Math.max(1, slash - start),
    'number:min-denominator-digits': fixed ? undefined : Math.max(1, below.length),
    'number:max-denominator-value': fixed ? undefined : '9'.repeat(Math.max(1, below.length)),
    'number:denominator-value': fixed,
  });
}

const DATE_KINDS: ReadonlySet<Token['kind']> = new Set(['date', 'elapsed', 'half']);

function writeSection({ tokens, color, language, digits }: Parsed, name: string, more: Attributes, maps: readonly XmlElement[], isText: boolean): XmlElement {
  const has = (kind: Token['kind']): boolean => tokens.some((token) => token.kind === kind);
  const isDate = tokens.some(({ kind }) => DATE_KINDS.has(kind));
  const isTime = isDate && tokens.every(({ kind, text }, i) => kind !== 'date' || /^[hs]/.test(text) || (/^mm?$/.test(text) && minutes(tokens, i)));
  const kind = isDate ? (isTime ? 'time' : 'date') : isText || has('at') ? 'text' : has('currency') ? 'currency' : has('percent') ? 'percentage' : 'number';
  const content = new Content();
  if (isDate) writeDate(tokens, content);
  else writeNumber(tokens, content);
  content.add();
  return xml(`number:${kind}-style`, {
    'style:name': name, ...languageAttributes(language), ...more, 'number:transliteration-format': digits,
    'number:truncate-on-overflow': has('elapsed') && isTime ? 'false' : undefined,
  }, color && xml('style:text-properties', { 'fo:color': `#${color.toLowerCase()}` }), content.children, maps);
}
function minutes(tokens: readonly Token[], at: number): boolean {
  const near = (list: readonly Token[]): string | undefined => list.find(({ kind }) => kind === 'date' || kind === 'elapsed')?.text[0];
  return near(tokens.slice(0, at).reverse()) === 'h' || near(tokens.slice(at + 1)) === 's';
}

const ANY: Condition = { operator: '<=', value: Number.MAX_VALUE };

// For which numbers the sections are that do not say so. `count`: of them, without that for text.
function conditionsOf(sections: readonly Parsed[], count: number): readonly Condition[] {
  const isUsual = sections.slice(0, count).every(({ condition }) => !condition), zero = (operator: string): Condition => ({ operator, value: 0 });
  const usual = [count === 1 ? ANY : zero(count === 3 ? '>' : '>='), count === 3 || isUsual ? zero('<') : ANY, isUsual ? zero('=') : ANY];
  return sections.slice(0, count).map(({ condition }, i) => condition ?? usual[i]!);
}

// The styles that say what a code does: those for some values first, then the one of that name.
export function writeDataStyle(code: string, name: string): XmlElement[] {
  if (code === BOOLEAN) return [xml('number:boolean-style', { 'style:name': name }, xml('number:boolean'))];
  const sections = splitCode(code.slice(0, LONGEST)).map(parseSection), main = sections.at(-1)!, others = sections.slice(0, -1);
  const isText = main.tokens.some(({ kind }) => kind === 'at') || sections.length === 4;
  const parts = others.map((section, i) => writeSection(section, `${name}P${i}`, { 'style:volatile': 'true' }, [], false));
  const map = ({ operator, value }: Condition, i: number): XmlElement =>
    xml('style:map', { 'style:condition': `value()${operator === '<>' ? '!=' : operator}${value}`, 'style:apply-style-name': `${name}P${i}` });
  const conditions = conditionsOf(sections, isText ? others.length : sections.length), maps = others.map((_section, i) => map(conditions[i]!, i));
  return [...parts, writeSection(main, name, {}, maps, isText)];
}
