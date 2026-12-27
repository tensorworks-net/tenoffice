// Values as cells show them: `formatValue(0.256, '0.0%').text` is '25.6%'.
import type { Color } from '../../core/color.ts';
import type { Scalar } from '../model.ts';
import { localCode, systemCode } from './builtin.ts';
import { parseNumberCode, sectionFor, textSection, type Part, type Section } from './code.ts';
import { formatDate } from './date.ts';
import { generalText, magnitude, nearFraction, toDecimal, type Decimal } from './decimal.ts';
import {
  languageId, languageTag, separatorsOf, withChineseDigits, withDigits, withNativeDigits, type Separators,
} from './locale.ts';

export interface FormattedValue {
  readonly text: string;
  readonly color?: Color;                  // that the format asks for, instead of the font's
  readonly pads?: readonly Pad[];          // spaces in the text that are as wide as some other character
  readonly fill?: { readonly at: number; readonly text: string }; // what to repeat at an index until the cell is full
  readonly overflow?: true;                // it cannot be shown (a negative date): the cell is filled with #
}
export interface Pad {
  readonly at: number;
  readonly like: string;
}

export interface FormatOptions {
  readonly locale?: string; // of the reader: separators, names and the usual dates. 'de-DE'; default 'en-US', as TEXT wants it
  readonly date1904?: boolean;
  readonly width?: number; // characters there is room for, which General adapts to. Default 11
}

export function formatValue(value: Scalar | null | undefined, code = 'General', options: FormatOptions = {}): FormattedValue {
  if (value === null || value === undefined) return { text: '' };
  if (typeof value === 'object') return { text: value.error };
  const parsed = parseNumberCode(options.locale === undefined ? code : localCode(code, options.locale));
  if (typeof value !== 'number') {
    const section = textSection(parsed), text = typeof value === 'string' ? value : value ? 'TRUE' : 'FALSE';
    return section ? put(new Output(section), section, () => text) : { text };
  }
  const found = Number.isFinite(value) ? sectionFor(parsed, value) : undefined;
  if (!found) return OVERFLOW;
  return formatNumber(found.signed ? Math.abs(value) : value, found.section, options);
}

const OVERFLOW: FormattedValue = { text: '#######', overflow: true };

// ---- output ----

class Output {
  text = '';
  readonly pads: Pad[] = [];
  fill: FormattedValue['fill'];
  readonly #section: Section;

  constructor(section: Section, sign = '') {
    this.#section = section;
    this.text = sign;
  }

  // Parts that mean the same in every kind of section.
  add(part: Part): void {
    if (part.type === 'pad') {
      this.pads.push({ at: this.text.length, like: part.text });
      this.text += ' ';
    } else if (part.type === 'fill') this.fill = { at: this.text.length, text: part.text };
    else this.text += part.text;
  }

  get result(): FormattedValue {
    const { color } = this.#section, { text, pads, fill } = this;
    return { text, ...(color && { color }), ...(pads.length && { pads }), ...(fill && { fill }) };
  }
}

// The parts of a section after each other; `value` gives the text of those that show the value.
function put(output: Output, { parts }: Section, value: (part: Part, index: number) => string | undefined): FormattedValue {
  parts.forEach((part, i) => {
    const text = part.type === 'literal' || part.type === 'pad' || part.type === 'fill' ? undefined : value(part, i);
    if (text === undefined) output.add(part);
    else output.text += text;
  });
  return output.result;
}

// ---- numbers ----

const SYSTEM_DATE = 0xf800, SYSTEM_TIME = 0xf400; // in the place of a language

function formatNumber(value: number, asked: Section, options: FormatOptions): FormattedValue {
  const isSystem = asked.language === SYSTEM_DATE || asked.language === SYSTEM_TIME;
  const section = isSystem && asked.kind === 'date' ? systemSection(asked, options.locale ?? 'en-US') : asked;
  const locale = languageTag(section.language) ?? options.locale ?? 'en-US';
  // Digits of other scripts, for what is shown of the number.
  const shaped = (text: string, spoken = false): string =>
    section.native
      ? withNativeDigits(text, section.native, locale)
      : section.chinese
        ? withChineseDigits(text, section.chinese, locale, spoken)
        : section.digits
          ? withDigits(text, section.digits)
          : text;

  if (section.kind === 'date') {
    const texts = formatDate(value, section, locale, options.date1904 ?? false);
    return texts
      ? put(
          new Output(section, texts.sign),
          section,
          (_, i) => texts.parts[i] && shaped(texts.parts[i], section.parts[i]!.text[0] !== 'y'),
        )
      : OVERFLOW;
  }
  const separators = separatorsOf(options.locale), sign = value < 0 ? '-' : '';
  switch (section.kind) {
    case 'general': case 'text': {
      const text = generalText(Math.abs(value), options.width);
      if (text === undefined) return OVERFLOW;
      return put(new Output(section, sign), section, () => shaped(text.replace('.', separators.decimal), true));
    }
    case 'fraction': return formatFraction(value, section, shaped);
    default: {
      const layout = numberLayout(section);
      const { texts, isZero } =
        section.kind === 'scientific' ? scientificTexts(value, layout, separators) : plainTexts(value, layout, separators);
      const shows = layout.whole.length + layout.fraction.length > 0;
      // A second point is only a point: 0.0.0 has 1.2.3.
      const first = section.parts.findIndex(({ type }) => type === 'point');
      return put(new Output(section, isZero && shows ? '' : sign), section, ({ type }, i) => shaped(texts.get(i) ?? (type === 'point' && i > first ? '.' : '')));
    }
  }
}

function systemSection({ language: asked, ...section }: Section, locale: string): Section {
  const { parts } = parseNumberCode(systemCode(asked === SYSTEM_TIME ? 'time' : 'date', locale)).sections[0]!,
    language = languageId(locale);
  return { ...section, parts, ...(language !== undefined && { language }) };
}

// Where in a section the digits are.
interface NumberLayout {
  readonly parts: readonly Part[];
  readonly whole: readonly number[];       // indexes of the digits before the point
  readonly fraction: readonly number[];
  readonly exponent: readonly number[];
  readonly power: number;                  // of ten that the number is multiplied by: 2 for each %, -3 for each comma at the end
  readonly groups: boolean;                // commas between thousands
}

const layouts = new WeakMap<Section, NumberLayout>();

function numberLayout(section: Section): NumberLayout {
  let layout = layouts.get(section);
  if (layout) return layout;
  const { parts } = section, places = { whole: [] as number[], fraction: [] as number[], exponent: [] as number[] };
  let where: keyof typeof places = 'whole', power = 0, groups = false, commas = 0;
  const point = parts.findIndex(({ type }) => type === 'point');
  parts.forEach(({ type }, i) => {
    if (type === 'digit') places[where].push(i);
    else if (type === 'point' && where === 'whole') where = 'fraction';
    else if (type === 'exponent') where = 'exponent';
    else if (type === 'percent') power += 2;
    if (type !== 'comma') return;
    commas++;
    const next = parts[i + 1]?.type;
    if (next === 'comma') return;
    // Between two digits they ask for groups; behind the last one before the point, or of all, they divide by a thousand each.
    if (next === 'digit') groups ||= where === 'whole';
    else if (
      !parts.slice(i + 1, where === 'whole' && point >= 0 ? point : undefined).some((part) => part.type === 'digit') &&
      places.whole.length + places.fraction.length
    )
      power -= 3 * commas;
    commas = 0;
  });
  layouts.set(section, (layout = { parts, ...places, power, groups }));
  return layout;
}

const PLACEHOLDER = { '0': '0', '#': '', '?': ' ' } as const;
const placeholder = (parts: readonly Part[], index: number): string => PLACEHOLDER[parts[index]!.text as '0'];

// Digits from the right on, what does not fit at the first place. `texts` gets what each part shows.
function putWhole(
  texts: Map<number, string>,
  whole: string, parts: readonly Part[], places: readonly number[],
  group = '',
  further = 3,
): void {
  for (let i = places.length - 1, place = 0; i >= 0; i--, place++) {
    const separate = (digit: string, at: number): string =>
      group && at > 2 && (at - 3) % further === 0 ? digit + (digit === ' ' ? ' ' : group) : digit;
    const digit = whole[whole.length - 1 - place] ?? placeholder(parts, places[i]!);
    let text = digit && separate(digit, place);
    if (i === 0) for (let at = place + 1; at < whole.length; at++) text = separate(whole[whole.length - 1 - at]!, at) + text;
    texts.set(places[i]!, text);
  }
}

function putFraction(texts: Map<number, string>, fraction: string, parts: readonly Part[], places: readonly number[]): void {
  const end = fraction.replace(/(?<!0)0+$/, '').length;
  places.forEach((index, i) => texts.set(index, i < end ? fraction[i]! : placeholder(parts, index)));
}

function plainTexts(
  value: number, layout: NumberLayout, separators: Separators,
): { texts: Map<number, string>; isZero: boolean } {
  return digitTexts(toDecimal(value, layout.power, layout.fraction.length), layout, separators);
}

function digitTexts(
  decimal: Decimal,
  { parts, whole, fraction, groups }: NumberLayout,
  separators: Separators,
): { texts: Map<number, string>; isZero: boolean } {
  const texts = new Map<number, string>();
  putWhole(texts, decimal.whole, parts, whole, groups ? separators.group : '', separators.further);
  putFraction(texts, decimal.fraction, parts, fraction);
  const point = parts.findIndex(({ type }) => type === 'point');
  if (point >= 0) texts.set(point, (whole.length ? '' : decimal.whole) + separators.decimal);
  parts.forEach(({ type }, i) => type === 'percent' && texts.set(i, '%'));
  return { texts, isZero: decimal.whole === '' && !/[1-9]/.test(decimal.fraction) };
}

// The exponent is a multiple of how many digits there are before the point. Percent signs and commas are only shown, a zero
// fills all places before the point and that of the exponent, and the exponent's sign stands before its first digit.
function scientificTexts(
  value: number, layout: NumberLayout, separators: Separators,
): { texts: Map<number, string>; isZero: boolean } {
  const { parts, whole, fraction, exponent } = layout,
    step = Math.max(1, whole.length);
  let shift = value === 0 ? 0 : whole.length ? Math.floor(magnitude(value) / step) * step : magnitude(value) + 1;
  let decimal = toDecimal(value, -shift, fraction.length);
  if (decimal.whole.length > whole.length) decimal = toDecimal(value, -(shift += step), fraction.length); // 9.99 became 10.0
  const result = digitTexts(value === 0 ? { ...decimal, whole: '0'.repeat(whole.length) } : decimal, layout, separators),
    { texts } = result;
  putWhole(texts, String(Math.abs(shift)), parts, exponent);
  const mark = parts.findIndex(({ type }) => type === 'exponent'),
    { text } = parts[mark]!,
    first = exponent[0];
  const sign = shift < 0 ? '-' : text.endsWith('+') ? '+' : '';
  texts.set(mark, first === undefined ? text[0]! + sign : text[0]!);
  if (first !== undefined) texts.set(first, sign + texts.get(first)!);
  return { ...result, isZero: value === 0 || result.isZero };
}

// ---- fractions ----

function formatFraction(value: number, section: Section, shaped: (text: string) => string): FormattedValue {
  const { parts } = section,
    slash = parts.findIndex(({ type }) => type === 'slash');
  // The numerator is the last digits before the slash; those further left, behind something else, are for the whole.
  const isDigit = (i: number): boolean => parts[i]?.type === 'digit',
    indexes = parts.map((_, i) => i);
  let from = indexes.findLast((i) => i < slash && isDigit(i))!;
  while (isDigit(from - 1)) from--;
  const wholes = indexes.filter((i) => i < from && isDigit(i)),
    over = indexes.filter((i) => i >= from && i < slash && isDigit(i));
  const under = indexes.filter((i) => i > slash && (isDigit(i) || parts[i]!.type === 'denominator'));
  const fixed = parts.find(({ type }) => type === 'denominator');

  const size = Math.abs(value),
    rest = wholes.length ? size - Math.floor(size) : size;
  let [numerator, denominator] = fixed
    ? [Math.round(rest * Number(fixed.text)), Number(fixed.text)]
    : nearFraction(rest, 10 ** Math.min(under.length, 9) - 1);
  // With a fixed denominator Excel has 16 bits for the numerator. Otherwise the integral part must fit below INT_MAX.
  if (fixed ? numerator > 32_767 : rest >= 2_147_483_647) return OVERFLOW;
  let whole = wholes.length ? Math.floor(size) : 0;
  if (wholes.length && numerator >= denominator) [whole, numerator] = [whole + 1, 0];

  const texts = new Map<number, string>(),
    has = (places: readonly number[], text: string): boolean => places.some((i) => parts[i]!.text === text);
  const isEmpty = numerator === 0 && wholes.length > 0 && !has(over, '0'); // nothing over
  const showsWhole = whole > 0 || (!numerator && (isEmpty || has(wholes, '0') || has(wholes, '?')));
  const digits = whole < 1e15 ? String(whole) : toDecimal(whole, 0, 0).whole;
  putWhole(texts, showsWhole ? digits : '', parts, wholes);
  putWhole(texts, String(numerator), parts, over);
  if (!fixed) {
    const text = String(denominator),
      missing = under.length - text.length,
      isLeading = parts[under[0]!]?.text === '0';
    under.forEach((index, i) =>
      texts.set(index, isLeading ? (text[i - missing] ?? '0') : (text[i] ?? placeholder(parts, index))),
    );
  }
  // Without a fraction, what is after the whole gives way, and without a whole what is between them. If any ? is there, the room stays.
  const last = wholes.at(-1) ?? from,
    start = over[0]!;
  const gone = isEmpty ? [last + 1, under.at(-1)!] : !showsWhole && !has(wholes, '0') ? [last + 1, start - 1] : undefined;
  const keepsRoom = has(wholes, '?') || has(over, '?') || (isEmpty && has(under, '?'));
  const shown =
    !gone || !wholes.length
      ? parts
      : parts.map((part, i): Part =>
          i < gone[0]! || i > gone[1]! ? part : { type: 'literal', text: keepsRoom ? ' '.repeat(part.text.length) : '' },
        );
  return put(new Output(section, value < 0 && (wholes.length || numerator) ? '-' : ''), { ...section, parts: shown }, (part, i) =>
    shaped(texts.get(i) ?? (part.type === 'digit' ? '' : part.text)),
  );
}
