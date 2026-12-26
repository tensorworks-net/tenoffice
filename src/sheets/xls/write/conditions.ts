// Conditional formats and what may be typed into cells. Rules go into the records that Excel 97 knows where there is a
// formula for them, three for a set of ranges, with what is new about them beside; all others into those of Excel 2007.
import { entryOf } from '../../../core/entries.ts';
import type { CellRange } from '../../grid.ts';
import type { ConditionalFormat, ConditionalRule, Sheet, Threshold } from '../../model.ts';
import { bounds, parseRanges } from '../../refs.ts';
import type { Writer } from '../../../core/ole/biff/bytes.ts';
import type { Tokens, WriteFormulaOptions } from '../../biff/formula/write.ts';
import { ruleFormulas } from '../../biff/rule-formulas.ts';
import {
  AVERAGES, COMPARISONS, ICON_SETS, IME_MODES, PERIOD_NUMBERS, PERIODS, TEXT_RULES, THRESHOLDS, VALIDATION_ERRORS, VALIDATION_OPERATORS,
  VALIDATION_TYPES,
} from '../../biff/rules.ts';
import { writeDifferential, writeSized } from '../differential.ts';
import { writeLongColor } from '../look.ts';
import { RECORD, type RecordWriter } from '../../../core/ole/biff/records.ts';
import { writeLong } from '../../../core/ole/biff/text.ts';
import type { LinkTable } from './links.ts';
import type { Losses } from './losses.ts';
import { fits, writeRange, writeRanges } from './ranges.ts';
import type { StyleTable } from './styles.ts';

export interface RuleTarget {
  readonly records: RecordWriter;
  readonly links: LinkTable;
  readonly styles: StyleTable;
  readonly losses: Losses
}

const COMPARE = 1, FORMULA = 2, SCALE = 3, BAR = 4, ICONS = 6; // kinds of rules
const OLD_ROOM = 3, MOST_RANGES = 513;
const EMPTY: Tokens = { tokens: new Uint8Array(0), extra: new Uint8Array(0) };

// The template a rule is made from, which says what its formula is about, and the 16 bytes that go with it.
function templateOf(rule: ConditionalRule): readonly [number: number, ...parameters: number[]] {
  switch (rule.type) {
    case 'cell': return [0];
    case 'formula': return [1];
    case 'scale': return [2];
    case 'bar': return [3];
    case 'icons': return [4];
    case 'top': return [5, (rule.bottom ? 0 : 1) | (rule.percent ? 2 : 0), rule.rank & 255, rule.rank >> 8];
    case 'unique': return [7];
    case 'text': return [8, TEXT_RULES.indexOf(rule.operator)];
    case 'blanks': return [9];
    case 'noBlanks': return [0x0a];
    case 'errors': return [0x0b];
    case 'noErrors': return [0x0c];
    case 'duplicates': return [0x1b];
    case 'date': return [
      Number(Object.entries(PERIODS).find(([, period]) => period === rule.period)?.[0] ?? 1),
      Math.max(0, (PERIOD_NUMBERS as readonly string[]).indexOf(rule.period)),
    ];
    case 'average': {
      const kind = Object.entries(AVERAGES).find(([, one]) => !one.below === !rule.below && !one.orEqual === !rule.orEqual);
      return [Number(kind?.[0] ?? 0x19), rule.deviations ?? 0];
    }
  }
}

export function writeConditions(
  { records, links, styles, losses }: RuleTarget, sheet: Pick<Sheet, 'conditions'>, index: number,
): void {
  let id = 0;
  const groups = new Map<string, ConditionalFormat[]>();
  for (const condition of [...sheet.conditions ?? []].sort((a, b) => a.priority - b.priority)) {
    const group = groups.get(condition.ranges);
    if (group) group.push(condition);
    else groups.set(condition.ranges, [condition]);
  }
  for (const [text, conditions] of groups) {
    const ranges = parseRanges(text).filter(fits).slice(0, MOST_RANGES), box = bounds(ranges);
    if (!box) continue;
    const here = { row: box.top, column: box.left };
    const options: WriteFormulaOptions = { as: 'V', array: true, relativeTo: here, here };
    const encode = (formula: string): Tokens | undefined => links.formula(formula, index, options);
    // Excel drops a scale, a bar or icons with a threshold that says how far a cell is from here. They know fixed places only.
    const encodeThreshold = (formula: string): Tokens | undefined => links.formula(formula, index, { as: 'V', here });
    // Each rule with its formulas, if it has any that can be written
    const rules = conditions.flatMap((condition): Rule[] => {
      const tokens = ruleFormulas(condition.rule, ranges)?.map(encode);
      const isOwn = condition.rule.type === 'scale' || condition.rule.type === 'bar' || condition.rule.type === 'icons';
      return tokens?.every((one) => one !== undefined) ? [{ condition, tokens }] : isOwn ? [{ condition }] : [];
    });
    losses.add('rules', conditions.length - rules.length);
    const old = rules.filter(({ tokens }) => tokens), others = rules.filter(({ tokens }) => !tokens);
    const header = (out: Writer, count: number): void => {
      writeRanges(writeRange(out.u16(count).u16(++id << 1), box), ranges);
    };
    // Excel 2003 has room for three, and Excel repeats the ranges for the others
    for (let at = 0; at < old.length; at += OLD_ROOM) {
      const some = old.slice(at, at + OLD_ROOM);
      records.record(RECORD.CondFmt, (out) => header(out, some.length));
      for (const rule of some) records.record(RECORD.CF, (out) => writeOld(out, rule, styles));
      const own = id;
      some.forEach((rule, i) => tied(records, RECORD.CFEx, box, (out) => writeMore(out.u32(0).u16(own), rule, i, styles)));
    }
    if (!others.length) continue;
    tied(records, RECORD.CondFmt12, box, (out) => header(out, others.length));
    for (const rule of others) tied(records, RECORD.CF12, undefined, (out) => writeNew(out, rule, styles, encodeThreshold));
  }
}

interface Rule { readonly condition: ConditionalFormat; readonly tokens?: readonly (Tokens | undefined)[] }

// A record of a later version that belongs to a range.
export function tied(records: RecordWriter, type: number, range: CellRange | undefined, write: (out: Writer) => unknown): void {
  records.record(type, (out) => {
    out.u16(type).u16(range ? 1 : 0);
    if (range) writeRange(out, range);
    else out.zeros(8);
    write(out);
  });
}

const kindOf = (rule: ConditionalRule): readonly [kind: number, operator: number] =>
  (rule.type === 'cell' ? [COMPARE, Math.max(0, COMPARISONS.indexOf(rule.operator))]
    : [rule.type === 'scale' ? SCALE : rule.type === 'bar' ? BAR : rule.type === 'icons' ? ICONS : FORMULA, 0]);

function writeOld(out: Writer, { condition: { rule, format }, tokens = [] }: Rule, styles: StyleTable): void {
  const [kind, operator] = kindOf(rule), [first = EMPTY, second = EMPTY] = tokens;
  out.u8(kind).u8(operator).u16(first.tokens.length).u16(second.tokens.length);
  writeDifferential(out, format ?? {}, styles.color);
  out.bytes(first.tokens).bytes(first.extra).bytes(second.tokens).bytes(second.extra);
}

function writeTemplate(out: Writer, parameters: readonly number[]): void {
  out.u8(16).bytes(parameters).zeros(16 - parameters.length);
}

function writeMore(out: Writer, { condition: { rule, priority, stop, format } }: Rule, at: number, styles: StyleTable): void {
  const [, operator] = kindOf(rule), [template, ...parameters] = templateOf(rule);
  out.u16(at).u8(operator).u8(template).u16(priority).u8(1 | (stop ? 2 : 0)).u8(format ? 1 : 0);
  if (format) writeSized(out, format, styles.color);
  writeTemplate(out, parameters);
}

function writeNew(
  out: Writer, { condition: { rule, priority, stop, format }, tokens = [] }: Rule, styles: StyleTable,
  encode: (formula: string) => Tokens | undefined,
): void {
  const [kind, operator] = kindOf(rule), [first = EMPTY, second = EMPTY] = tokens, [template, ...parameters] = templateOf(rule);
  out.u8(kind).u8(operator).u16(first.tokens.length).u16(second.tokens.length);
  writeSized(out, format, styles.color);
  out.bytes(first.tokens).bytes(first.extra).bytes(second.tokens).bytes(second.extra);
  out.u16(0).u8(stop ? 2 : 0).u16(priority).u16(template);
  writeTemplate(out, parameters);
  if (rule.type === 'scale') writeScale(out, rule, encode);
  else if (rule.type === 'bar') writeBar(out, rule, encode);
  else if (rule.type === 'icons') writeIcons(out, rule, encode);
}

// ---- scales, bars and icons ----

type Encode = (formula: string) => Tokens | undefined;
type RuleOf<K extends ConditionalRule['type']> = Extract<ConditionalRule, { readonly type: K }>;

// CFVO: the kind, and a formula or a number if there is one.
function writeThreshold(out: Writer, { type, value }: Threshold, encode: Encode): void {
  const plain = type === 'autoMin' ? 'min' : type === 'autoMax' ? 'max' : type, isEdge = plain === 'min' || plain === 'max';
  const number = Number(value);
  const tokens = !isEdge && value !== undefined && (plain === 'formula' || Number.isNaN(number)) ? encode(value) : undefined;
  out.u8(THRESHOLDS.indexOf(plain)).u16(tokens?.tokens.length ?? 0);
  if (tokens) out.bytes(tokens.tokens).bytes(tokens.extra);
  else if (!isEdge) out.f64(Number.isNaN(number) ? 0 : number);
}

function writeScale(out: Writer, { stops }: RuleOf<'scale'>, encode: Encode): void {
  const last = Math.max(1, stops.length - 1);
  out.u16(0).u8(0).u8(stops.length).u8(stops.length).u8(3);
  stops.forEach(({ at }, i) => { writeThreshold(out, at, encode); out.f64(i / last); });
  stops.forEach(({ color }, i) => writeLongColor(out.f64(i / last), color));
}

function writeBar(
  out: Writer, { min, max, color, showValue = true, minLength = 10, maxLength = 90, direction }: RuleOf<'bar'>, encode: Encode,
): void {
  out.u16(0).u8(0).u8((direction === 'rightToLeft' ? 1 : 0) | (showValue ? 0 : 2)).u8(minLength).u8(maxLength);
  writeLongColor(out, color);
  writeThreshold(out, min, encode);
  writeThreshold(out, max, encode);
}

const LIKE_LATER: Readonly<Record<string, typeof ICON_SETS[number]>> = { '3Stars': '3Signs', '3Triangles': '3Arrows', '5Boxes': '5Quarters' };

function writeIcons(out: Writer, { set, thresholds, reverse, showValue = true }: RuleOf<'icons'>, encode: Encode): void {
  // Sets that came later look like others of as many icons. Excel does not open a file whose set has another number of them.
  const isKnown = (ICON_SETS as readonly string[]).includes(set), shown = isKnown ? set : entryOf(LIKE_LATER, set) ?? '3Arrows';
  out.u16(0).u8(0).u8(thresholds.length).u8((ICON_SETS as readonly string[]).indexOf(shown)).u8((showValue ? 0 : 1) | (reverse ? 4 : 0));
  for (const threshold of thresholds) {
    writeThreshold(out, threshold, encode);
    out.u8(threshold.exclusive ? 0 : 1).u32(0);
  }
}

// ---- validations ----

const LONGEST = { title: 32, message: 255 } as const;

export function writeValidations(
  { records, links, losses }: RuleTarget, { validations = [] }: Pick<Sheet, 'validations'>, index: number,
): void {
  const known = validations.flatMap((validation) => {
    const ranges = parseRanges(validation.ranges).filter(fits), box = bounds(ranges);
    return box ? [{ validation, ranges, here: { row: box.top, column: box.left } }] : [];
  });
  if (!known.length) return;
  records.record(RECORD.DVal, (out) => out.u16(0).u32(0).u32(0).u32(0xffffffff).u32(known.length));
  for (const { validation, ranges, here } of known) {
    const { type, operator = 'between', formulas, allowBlank, dropdown = true, error = {}, prompt = {}, ime } = validation;
    const isList = type === 'list', typed = isList && /^"[^"]*"$/.test(formulas[0] ?? '');
    const encoded = formulas.slice(0, 2).map((formula, i) => {
      const text = typed && !i ? formula.replaceAll(',', '\0') : formula;
      const tokens = links.formula(text, index, { as: isList ? 'R' : 'V', relativeTo: here, here });
      if (!tokens) losses.add('rules');
      return tokens ?? EMPTY;
    });
    records.record(RECORD.Dv, (out) => {
      out.u32((VALIDATION_TYPES.indexOf(type) | (Math.max(0, VALIDATION_ERRORS.indexOf(error.style ?? 'stop')) << 4)
        | (typed ? 0x80 : 0) | (allowBlank ? 0x100 : 0) | (dropdown ? 0 : 0x200)
        | (Math.max(0, (IME_MODES as readonly (string | undefined)[]).indexOf(ime)) << 10) | (prompt.show ? 0x40000 : 0)
        | (error.show ? 0x80000 : 0) | (VALIDATION_OPERATORS.indexOf(operator) << 20)) >>> 0);
      for (const [text, most] of [
        [prompt.title, LONGEST.title], [error.title, LONGEST.title], [prompt.message, LONGEST.message],
        [error.message, LONGEST.message],
      ] as const) {
        writeLong(out, text?.slice(0, most) || '\0');
      }
      for (const { tokens, extra } of [encoded[0] ?? EMPTY, encoded[1] ?? EMPTY]) {
        out.u16(tokens.length).u16(0).bytes(tokens).bytes(extra);
      }
      writeRanges(out, ranges);
    });
  }
}

