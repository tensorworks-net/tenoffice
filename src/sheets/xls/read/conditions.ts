// Conditional formats and what may be typed into cells. A set of ranges (CondFmt) is followed by its rules (CF), which up
// to Excel 2003 were three at most, comparisons and formulas. Later kinds of rules are in records of their own (CF12),
// for ranges of their own (CondFmt12) or tied to those of old (CFEx), as are the parts of old rules that are new.
import type { CellFormat, ConditionalFormat, ConditionalRule, Threshold, Validation } from '../../model.ts';
import { constantText } from '../../formula/print.ts';
import { type Area, areaName, bounds, parseArea, parseRanges, sameName } from '../../refs.ts';
import type { Reader } from '../../../core/ole/biff/bytes.ts';
import type { Cell, Links } from '../../biff/formula/read.ts';
import {
  AVERAGES, COMPARISONS, ICON_SETS, PERIODS, TEXT_RULES, THRESHOLDS, VALIDATION_ERRORS, VALIDATION_OPERATORS, VALIDATION_TYPES,
  IME_MODES,
} from '../../biff/rules.ts';
import { readDifferential, readSized } from '../differential.ts';
import { readLongColor } from '../look.ts';
import { RECORD } from '../../../core/ole/biff/records.ts';
import type { Context, Handlers } from './context.ts';
import type { LinkReader } from './links.ts';
import { readRanges, type SheetDraft } from './view.ts';

interface Group { readonly id: number; readonly ranges: string; readonly base: Cell; readonly rules: Draft[] }
interface Draft {
  ranges: string;
  type: number;
  operator: number;
  formulas: string[];
  priority?: number;
  stop?: boolean;
  inactive?: boolean;
  format?: CellFormat | undefined;
  rule?: ConditionalRule;                  // unless the type, operator and formulas say it all
}

// A place on the sheet itself does not name it, but Excel does so in the thresholds of this format.
function withoutSheet(formula: string, name: string): string {
  const { sheet, ...area } = parseArea(formula) ?? {};
  return sheet?.sheet !== undefined && !sheet.book && !sheet.last && sameName(sheet.sheet, name) ? areaName(area as Area) : formula;
}

export const firstCell = (ranges: string): Cell => {
  const box = bounds(parseRanges(ranges));
  return { row: box?.top ?? 0, column: box?.left ?? 0 };
};

export function conditionHandlers(
  sheet: SheetDraft, context: Context, links: Links, reader: LinkReader, name: string,
): Handlers & { readonly end: () => void } {
  const groups: Group[] = [], validations: Validation[] = [];
  let current: Group | undefined, extended: Group | undefined;
  const formula = (from: Reader, size: number, base: Cell): string => reader.formula(from, size, links, base);
  const open = (from: Reader): void => {
    const id = from.skip(2).u16() >> 1, ranges = readRanges(from.skip(8));
    groups.push((current = { id, ranges, base: firstCell(ranges), rules: [] }));
    extended = undefined;
  };
  const threshold = (from: Reader, base: Cell): Threshold => {
    const type = THRESHOLDS[from.u8()] ?? 'number', size = from.u16();
    if (size) return { type, value: withoutSheet(formula(from, size, base), name) };
    return { type, ...(type !== 'min' && type !== 'max' && { value: constantText(from.f64()) }) };
  };

  // What a template says that the formulas do not, or only by the way they are written.
  const fromTemplate = (template: number, parameters: Reader, formulas: readonly string[]): ConditionalRule | undefined => {
    if (template === FILTER) return readTop(parameters);
    const own = formulas.length ? { formulas } : {}, first = parameters.u16(), average = AVERAGES[template];
    const plain = PLAIN_TEMPLATES[template];
    if (template === TEXT) return { type: 'text', operator: TEXT_RULES[first] ?? 'contains', text: textIn(formulas[0]), ...own };
    if (PERIODS[template]) return { type: 'date', period: PERIODS[template], ...own };
    if (average) return { type: 'average', ...average, ...(first && { deviations: first }) };
    if (plain) return { type: plain, ...(plain !== 'unique' && plain !== 'duplicates' && own) };
    return undefined;
  };

  const readNew = (from: Reader): void => {
    const group = extended ?? current;
    if (!group) return;
    const { base } = group, type = from.skip(12).u8(), operator = from.u8(), size1 = from.u16(), size2 = from.u16();
    const format = readSized(from);
    const formulas = [size1, size2].flatMap((size) => (size ? [formula(from, size, base)] : []));
    from.skip(from.u16());                 // whether it is active, as a formula
    const flags = from.u8(), priority = from.u16(), template = from.u16(), parameters = from.sub(from.u8());
    const own = type === SCALE ? readScale(from, base) : type === BAR ? readBar(from, base) : type === ICONS
      ? readIcons(from, base) : type === FILTER ? readTop(from.skip(3)) : undefined; // where the template's parameters say nothing
    const rule = own ?? (parameters.left >= 5 ? fromTemplate(template, parameters, formulas) : undefined);
    group.rules.push({
      ranges: group.ranges, type, operator, formulas, priority, stop: (flags & 2) !== 0, format, ...(rule && { rule }),
    });
  };
  const readTop = (from: Reader): ConditionalRule => {
    const flags = from.u8();
    return { type: 'top', rank: from.u16(), ...(flags & 2 && { percent: true }), ...(!(flags & 1) && { bottom: true }) };
  };
  const readScale = (from: Reader, base: Cell): ConditionalRule => {
    const count = from.skip(3).u8(), at: Threshold[] = [];
    from.skip(2);
    for (let i = 0; i < count; i++) {
      at.push(threshold(from, base));
      from.skip(8);
    }
    return { type: 'scale', stops: at.map((at) => ({ at, color: readLongColor(from.skip(8)) ?? { auto: true } })) };
  };
  const readBar = (from: Reader, base: Cell): ConditionalRule => {
    const flags = from.skip(3).u8(), minLength = from.u8(), maxLength = from.u8();
    const color = readLongColor(from) ?? { auto: true as const };
    const min = threshold(from, base), max = threshold(from, base);
    return {
      type: 'bar', min, max, color, ...(minLength !== 10 && { minLength }), ...(maxLength !== 90 && { maxLength }),
      ...(flags & 2 && { showValue: false }),
      ...(flags & 1 && { direction: 'rightToLeft' as const }),
    };
  };
  const readIcons = (from: Reader, base: Cell): ConditionalRule => {
    const count = from.skip(3).u8(), set = ICON_SETS[from.u8()] ?? '3TrafficLights1', flags = from.u8();
    const thresholds: Threshold[] = [];
    for (let i = 0; i < count; i++) {
      const at = threshold(from, base), isEqual = from.u8() !== 0;
      thresholds.push({ ...at, ...(!isEqual && { exclusive: true }) });
      from.skip(4);
    }
    return { type: 'icons', set, thresholds, ...(flags & 1 && { showValue: false }), ...(flags & 4 && { reverse: true }) };
  };

  return {
    [RECORD.CondFmt]: open,
    [RECORD.CondFmt12]: (from) => open(from.skip(12)),
    [RECORD.CF]: (from) => {
      if (!current) return;
      const type = from.u8(), operator = from.u8(), sizes = [from.u16(), from.u16()], format = readDifferential(from);
      const { base, ranges, rules } = current;
      rules.push({
        ranges, type, operator, formulas: sizes.flatMap((size) => (size ? [formula(from, size, base)] : [])), format,
      });
    },
    [RECORD.CFEx]: (from) => {
      const isNew = from.skip(12).u32() !== 0, id = from.u16(), group = groups.find((one) => one.id === id);
      extended = group;
      if (isNew || !group) return;
      const rule = group.rules[from.u16()], template = from.skip(1).u8(), priority = from.u16(), flags = from.u8();
      const hasFormat = from.u8() !== 0;
      if (!rule) return;
      const format = hasFormat ? readSized(from) : undefined, own = fromTemplate(template, from.sub(from.u8()), rule.formulas);
      Object.assign(rule, { priority, stop: (flags & 2) !== 0, inactive: !(flags & 1) }, format && { format },
        own && { rule: own });
    },
    [RECORD.CF12]: readNew,

    [RECORD.Dv]: (from) => {
      const flags = from.u32(), { text } = context;
      const given = (): string => { const value = text.long(from); return value === '\0' ? '' : value; };
      const promptTitle = given(), errorTitle = given(), prompt = given(), message = given();
      const [first, second] = [0, 1].map(() => {
        const size = from.u16(), tokens = from.skip(2).sub(size);
        return { size, tokens };
      }) as [{ size: number; tokens: Reader }, { size: number; tokens: Reader }];
      const ranges = readRanges(from), base = firstCell(ranges), type = VALIDATION_TYPES[flags & 15] ?? 'any';
      const operator = VALIDATION_OPERATORS[(flags >> 20) & 15];
      const formulas = [first, second].flatMap(({ size, tokens }) => (size ? [formula(tokens, size, base)] : []));
      const isList = type === 'list', style = VALIDATION_ERRORS[(flags >> 4) & 7], ime = IME_MODES[(flags >> 10) & 255];
      // A list that was typed in has zeros between its items.
      if (isList && flags & 0x80 && formulas[0]) formulas[0] = formulas[0].replaceAll('\0', ',');
      const error = {
        ...(style && style !== 'stop' && { style }), ...(flags & 0x80000 && { show: true }),
        ...(errorTitle && { title: errorTitle }), ...(message && { message }),
      };
      const hint = {
        ...(flags & 0x40000 && { show: true }), ...(promptTitle && { title: promptTitle }), ...(prompt && { message: prompt }),
      };
      validations.push({
        type, ranges, formulas,
        ...(operator && operator !== 'between' && type !== 'any' && !isList && type !== 'custom' && { operator }),
        ...(flags & 0x100 && { allowBlank: true }),
        ...(isList && flags & 0x200 && { dropdown: false }), ...(ime && { ime }), ...(Object.keys(error).length && { error }),
        ...(Object.keys(hint).length && { prompt: hint }),
      });
    },

    end: () => {
      const rules = groups.flatMap((group) => group.rules).filter((rule) => !rule.inactive);
      let last = Math.max(0, ...rules.map(({ priority = 0 }) => priority));
      const conditions = rules.flatMap(({
        ranges, priority, stop, format, rule, type, operator, formulas,
      }): ConditionalFormat[] => {
        const comparison = COMPARISONS[operator];
        const own: ConditionalRule | undefined = rule
          ?? (type === COMPARE && comparison ? { type: 'cell', operator: comparison, formulas } : formulas.length
            ? { type: 'formula', formulas } : undefined);
        // Before there was a choice, the first rule that holds was the only one that counts.
        return own ? [
          {
            ranges, priority: priority ?? ++last, ...(stop !== false && { stop: true }),
            ...(format && Object.keys(format).length && { format }), rule: own,
          },
        ] : [];
      });
      if (conditions.length) sheet.conditions = conditions;
      if (validations.length) sheet.validations = validations;
    },
  };
}

const COMPARE = 1, SCALE = 3, BAR = 4, ICONS = 6;              // kinds of rules
const FILTER = 5, TEXT = 8;                                    // templates; the first is a kind of rule too
const PLAIN_TEMPLATES: Readonly<Record<number, 'unique' | 'duplicates' | 'blanks' | 'noBlanks' | 'errors' | 'noErrors'>> =
  { 7: 'unique', 0x1b: 'duplicates', 9: 'blanks', 0x0a: 'noBlanks', 0x0b: 'errors', 0x0c: 'noErrors' };

// The text a rule looks for is only in its formula: NOT(ISERROR(SEARCH("this",A1))).
export function textIn(formula = ''): string {
  const quoted = /"((?:[^"]|"")*)"/.exec(formula)?.[1];
  return quoted === undefined ? '' : quoted.replaceAll('""', '"');
}
