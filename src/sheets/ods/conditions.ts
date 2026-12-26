// Conditional formats: calcext:conditional-formats, as LibreOffice writes them, and before that style:map in the styles of
// cells (§16.3). What is to be true is one text: 'between(1,[.A1])', 'formula-is([.B2]>5)'.
import { entryOf } from '../../core/entries.ts';
import { quoteSheet, splitAddresses, parseAddress } from '../../core/odf/addresses.ts';
import { color, complexColor, defined, encodeName, integer, words, writeComplexColor } from '../../core/odf/values.ts';
import type { Color } from '../../core/color.ts';
import { child, elements, xml, type XmlElement } from '../../core/package/xml.ts';
import { MAX_COLUMNS, MAX_ROWS, type CellRange } from '../grid.ts';
import type { CellFormat, Comparison, ConditionalFormat, ConditionalRule, DataBar, Threshold } from '../model.ts';
import { bounds, cellName, parseCell, parseRange, parseRanges, rangesName } from '../refs.ts';
import { ruleFormulas } from '../biff/rule-formulas.ts';
import { sheetColor, type FormatReader } from './formats.ts';
import { movedFormula, readFormula, toOpenFormula, type FormulaPlace } from './formulas.ts';

type Rule<K extends ConditionalRule['type']> = Extract<ConditionalRule, { readonly type: K }>;
interface Origin { readonly row: number; readonly column: number }

// ---- addresses ----

// 'Sheet1.A1:Sheet1.B2 Sheet1.D4' as 'A1:B2 D4'
export const rangesOf = (addresses: string | undefined): string => splitAddresses(addresses).flatMap((part) => {
  const cells = parseAddress(part)?.cells.replaceAll('$', ''), range = cells && parseRange(cells);
  return range ? [rangesName([range])] : [];
}).join(' ');

export function addressOf({ top, left, bottom, right }: CellRange, sheet: string): string {
  const name = quoteSheet(sheet);
  return `${name}.${cellName(top, left)}:${name}.${cellName(Math.min(bottom, MAX_ROWS - 1), Math.min(right, MAX_COLUMNS - 1))}`;
}
export const addressesOf = (ranges: string, sheet: string): string => parseRanges(ranges).map((range) => addressOf(range, sheet)).join(' ');

export function originOf(address: string | undefined): Origin | undefined {
  return parseCell(parseAddress(address)?.cells.replaceAll('$', '') ?? '');
}
// Formulas count from the first cell of all the ranges.
export function firstCell(ranges: string): Origin {
  const { top = 0, left = 0 } = bounds(parseRanges(ranges)) ?? {};
  return { row: top, column: left };
}

// ---- what is to be true ----

export const COMPARISONS = words<Comparison>({ '=': 'equal', '!=': 'notEqual', '<>': 'notEqual', '<': 'lessThan', '<=': 'lessThanOrEqual', '>': 'greaterThan', '>=': 'greaterThanOrEqual' });
const TEXTS = words<Rule<'text'>['operator']>({ 'contains-text': 'contains', 'not-contains-text': 'notContains', 'begins-with': 'beginsWith', 'ends-with': 'endsWith' });
const TOPS = words<string>({ 'top-elements': 'top', 'bottom-elements': 'bottom', 'top-percent': 'topPercent', 'bottom-percent': 'bottomPercent' });
const AVERAGES: Readonly<Record<string, Rule<'average'>>> = {
  'above-average': { type: 'average' }, 'below-average': { type: 'average', below: true }, 'above-equal-average': { type: 'average', orEqual: true }, 'below-equal-average': { type: 'average', below: true, orEqual: true },
};
const PLAIN = words<ConditionalRule['type']>({ duplicate: 'duplicates', unique: 'unique', 'is-error': 'errors', 'is-no-error': 'noErrors' });

// Arguments at the commas that are in no parentheses, brackets or quotes.
export function splitArguments(text: string): string[] {
  const parts: string[] = [];
  let depth = 0, from = 0;
  for (const { 0: found, index } of text.matchAll(/"(?:[^"]|"")*"|'(?:[^']|'')*'|[()[\]{},]/g)) {
    if ('([{'.includes(found)) depth++;
    else if (')]}'.includes(found)) depth--;
    else if (found === ',' && depth === 0) {
      parts.push(text.slice(from, index));
      from = index + 1;
    }
  }
  return [...parts, text.slice(from)].map((part) => part.trim());
}

export function readCondition(source: string, formula: (text: string) => string): ConditionalRule | undefined {
  // As maps in styles have it, in Excel's files with the grammar in front
  const text = source.trim().replace(/^(?:of|oooc):=?/, '').replace(/^cell-content\(\)\s*/, '').replace(/^cell-content-is-(?=(?:not-)?between)/, '').replace(/^is-true-formula(?=\()/, 'formula-is');
  if (Object.hasOwn(AVERAGES, text)) return entryOf(AVERAGES, text);
  const plain = PLAIN.read(text);
  if (plain) return { type: plain } as ConditionalRule;
  const call = /^([a-z-]+)\s*\(([^]*)\)$/.exec(text);
  if (call) {
    const [, name = '', inner = ''] = call, operator = TEXTS.read(name), top = TOPS.read(name);
    if (name === 'formula-is') return inner.trim() ? { type: 'formula', formulas: [formula(inner)] } : undefined; // empty is what Excel makes of some rules
    if (name === 'between' || name === 'not-between') return { type: 'cell', operator: name === 'between' ? 'between' : 'notBetween', formulas: splitArguments(inner).map(formula) };
    if (operator) return { type: 'text', operator, text: inner.replace(/^"([^]*)"$/, '$1') };
    if (top) return { type: 'top', rank: integer(inner) ?? 10, ...(top.endsWith('Percent') && { percent: true }), ...(top.startsWith('bottom') && { bottom: true }) };
    return undefined;
  }
  const [, sign, rest = ''] = /^(<=|>=|!=|<>|=|<|>)\s*([^]*)$/.exec(text) ?? [], operator = COMPARISONS.read(sign);
  return operator && { type: 'cell', operator, formulas: [formula(rest)] };
}

// `formula` gives a formula as the file has it, without its 'of:='.
export function writeCondition(rule: ConditionalRule, formula: (text: string) => string, first: string): string | undefined {
  switch (rule.type) {
    case 'cell': {
      const [a = '0', b = '0'] = rule.formulas.map(formula);
      return rule.operator === 'between' ? `between(${a},${b})` : rule.operator === 'notBetween' ? `not-between(${a},${b})` : `${COMPARISONS.write(rule.operator)}${a}`;
    }
    case 'formula': return `formula-is(${formula(rule.formulas[0] ?? 'FALSE')})`;
    case 'text': return `${TEXTS.write(rule.operator)}("${rule.text}")`;
    case 'top': return `${TOPS.write(`${rule.bottom ? 'bottom' : 'top'}${rule.percent ? 'Percent' : ''}`)}(${rule.rank})`;
    // LibreOffice does not count in deviations
    case 'average': return `${rule.below ? 'below' : 'above'}-${rule.orEqual ? 'equal-' : ''}average`;
    case 'duplicates': case 'unique': case 'errors': case 'noErrors': return PLAIN.write(rule.type);
    case 'blanks': return `formula-is(LEN(TRIM([.${first}]))=0)`;
    case 'noBlanks': return `formula-is(LEN(TRIM([.${first}]))>0)`;
    default: return undefined;
  }
}

// ---- scales, bars and icons ----

const THRESHOLDS = words<Threshold['type']>({ minimum: 'min', maximum: 'max', number: 'number', percent: 'percent', percentile: 'percentile', formula: 'formula', 'auto-minimum': 'autoMin', 'auto-maximum': 'autoMax' });
const HAS_VALUE: ReadonlySet<Threshold['type']> = new Set(['number', 'percent', 'percentile', 'formula']);
const PERIODS = words<string>({
  today: 'today', yesterday: 'yesterday', tomorrow: 'tomorrow', 'last-7-days': 'last7Days', 'this-week': 'thisWeek', 'last-week': 'lastWeek', 'next-week': 'nextWeek', 'this-month': 'thisMonth',
  'last-month': 'lastMonth', 'next-month': 'nextMonth', 'this-year': 'thisYear', 'last-year': 'lastYear', 'next-year': 'nextYear',
});
const colorOf = (text: string | undefined): Color => color(text) ?? { auto: true };

function readThreshold({ attributes }: XmlElement, formula: (text: string) => string): Threshold {
  const type = THRESHOLDS.read(attributes['calcext:type']) ?? 'number', value = attributes['calcext:value'] ?? '0';
  return { type, ...(HAS_VALUE.has(type) && { value: type === 'formula' ? formula(value.replace(/^=/, '')) : value }) };
}
const writeThreshold = ({ type, value = '0' }: Threshold, formula: (text: string) => string): Record<string, string | undefined> =>
  ({ 'calcext:value': HAS_VALUE.has(type) ? (type === 'formula' || !Number.isFinite(Number(value)) ? `=${formula(value)}` : value) : '0', 'calcext:type': THRESHOLDS.write(type === 'number' && !Number.isFinite(Number(value)) ? 'formula' : type) });

function readVisual(element: XmlElement, formula: (text: string) => string): ConditionalRule | undefined {
  const { name, attributes } = element;
  if (name === 'calcext:color-scale') {
    return { type: 'scale', stops: [...elements(element, 'calcext:color-scale-entry')].map((entry) => { const themed = complexColor(entry, 'loext:color-complex-color'); return { at: readThreshold(entry, formula), color: themed ? sheetColor(themed) : colorOf(entry.attributes['calcext:color']) }; }) };
  }
  const entries = [...elements(element, 'calcext:formatting-entry')], thresholds = entries.map((entry) => readThreshold(entry, formula));
  if (name === 'calcext:icon-set') {
    const custom = entries.flatMap(({ attributes: { 'calcext:custom-iconset-name': set, 'calcext:custom-iconset-index': icon } }) => (set === undefined ? [] : [{ set, icon: integer(icon) ?? 0 }]));
    const shows = attributes['calcext:show-value'] ?? entries[0]?.attributes['calcext:show-value'];
    return { type: 'icons', set: attributes['calcext:icon-set-type'] ?? '3Arrows', thresholds, ...(shows === 'false' && { showValue: false }), ...(custom.length === entries.length && custom.length > 0 && { custom }) };
  }
  if (name !== 'calcext:data-bar') return undefined;
  const [min = { type: 'autoMin' as const }, max = { type: 'autoMax' as const }] = thresholds, position = attributes['calcext:axis-position'], negative = color(attributes['calcext:negative-color']), axis = color(attributes['calcext:axis-color']);
  return defined<DataBar>({
    type: 'bar', min, max, color: colorOf(attributes['calcext:positive-color']), showValue: attributes['calcext:show-value'] === 'false' ? false : undefined,
    minLength: integer(attributes['calcext:min-length']), maxLength: integer(attributes['calcext:max-length']), gradient: attributes['calcext:gradient'] === 'false' ? false : undefined,
    negative: negative && { fill: negative }, axis: { position: position === 'middle' || position === 'none' ? position : 'automatic', ...(axis && { color: axis }) },
  });
}

function writeVisual(rule: ConditionalRule, formula: (text: string) => string, rgb: (color: Color) => string): XmlElement | undefined {
  const shown = (of: Color | undefined): string | undefined => of && `#${rgb(of).toLowerCase()}`, entry = (at: Threshold, more: Record<string, string | undefined> = {}): XmlElement => xml('calcext:formatting-entry', { ...more, ...writeThreshold(at, formula) });
  if (rule.type === 'scale') {
    return xml('calcext:color-scale', null, rule.stops.map(({ at, color: own }) => xml('calcext:color-scale-entry', { ...writeThreshold(at, formula), 'calcext:color': shown(own) }, writeComplexColor(own, 'loext:color-complex-color'))));
  }
  if (rule.type === 'icons') {
    // It has no word for the order being reversed, but each icon can be named
    const count = rule.thresholds.length, custom = rule.custom ?? (rule.reverse ? rule.thresholds.map((_, i) => ({ set: rule.set, icon: count - 1 - i })) : undefined);
    return xml('calcext:icon-set', { 'calcext:icon-set-type': rule.set, 'calcext:custom-iconset': custom && 'true' }, rule.thresholds.map((at, i) => entry(at, {
      'calcext:show-value': i === 0 && rule.showValue === false ? 'false' : undefined, ...(custom?.[i] && { 'calcext:custom-iconset-name': custom[i].set, 'calcext:custom-iconset-index': String(custom[i].icon) }),
    })));
  }
  if (rule.type !== 'bar') return undefined;
  const { min, max, color: own, showValue, minLength, maxLength, gradient, negative, axis } = rule;
  return xml('calcext:data-bar', {
    'calcext:gradient': gradient === false ? 'false' : undefined, 'calcext:show-value': showValue === false ? 'false' : undefined, 'calcext:min-length': minLength, 'calcext:max-length': maxLength,
    'calcext:axis-position': axis && axis.position !== 'automatic' ? axis.position : undefined, 'calcext:negative-color': shown(negative?.fill), 'calcext:positive-color': shown(own), 'calcext:axis-color': shown(axis?.color),
  }, entry(min), entry(max));
}

// ---- reading ----

const formulaFrom = (base: Origin, first: Origin) => (text: string): string => movedFormula(readFormula(text), base, first);

// Of the conditions of one element the first that is true counts, so those before the last end the matter.
function listed(ranges: string, rules: readonly { readonly rule: ConditionalRule; readonly format?: CellFormat | undefined }[], priority: number): ConditionalFormat[] {
  return rules.map(({ rule, format }, i) => ({
    ranges, priority: priority + i, ...(!isVisual(rule) && i < rules.length - 1 && !rules.slice(i + 1).some((later) => isVisual(later.rule)) && { stop: true }), ...(format && { format }), rule,
  }));
}
const isVisual = ({ type }: ConditionalRule): boolean => type === 'scale' || type === 'bar' || type === 'icons';

export function readConditions(table: XmlElement, formats: FormatReader): ConditionalFormat[] {
  const result: ConditionalFormat[] = [];
  for (const element of elements(child(table, 'calcext:conditional-formats'), 'calcext:conditional-format')) {
    const ranges = rangesOf(element.attributes['calcext:target-range-address']);
    if (!ranges) continue;
    const first = firstCell(ranges), rules = [...elements(element)].flatMap((entry): { rule: ConditionalRule; format?: CellFormat | undefined }[] => {
      const { attributes, name } = entry;
      if (name === 'calcext:date-is') return [{ rule: { type: 'date', period: PERIODS.read(attributes['calcext:date']) ?? 'today' }, format: formats.change(attributes['calcext:style']) }];
      if (name !== 'calcext:condition') {
        const visual = readVisual(entry, readFormula);
        return visual ? [{ rule: visual }] : [];
      }
      const rule = readCondition(attributes['calcext:value'] ?? '', formulaFrom(originOf(attributes['calcext:base-cell-address']) ?? first, first));
      return rule ? [{ rule, format: formats.change(attributes['calcext:apply-style-name']) }] : [];
    });
    result.push(...listed(ranges, rules, result.length + 1));
  }
  return result;
}

// The conditions in a cell style, for the cells that have it.
export function readMaps(style: XmlElement, cells: readonly CellRange[], formats: FormatReader, priority: number): ConditionalFormat[] {
  const ranges = rangesName(cells), first = firstCell(ranges);
  return listed(ranges, [...elements(style, 'style:map')].flatMap(({ attributes }) => {
    const base = originOf(attributes['style:base-cell-address']) ?? first, rule = readCondition(attributes['style:condition'] ?? '', formulaFrom(base, first));
    return rule ? [{ rule, format: formats.change(attributes['style:apply-style-name']) }] : [];
  }), priority);
}

// ---- writing ----

export interface ConditionTarget {
  readonly sheet: string;
  readonly place: Omit<FormulaPlace, 'row' | 'column'>;
  readonly rgb: (color: Color) => string;
  readonly style: (format: CellFormat | undefined) => string; // the name of a cell style that changes a cell in this way
}

export interface ConditionMap { readonly range: CellRange; readonly map: XmlElement; readonly order: number }

// The same in the styles of the cells, for Excel, which knows no other conditions in this format. LibreOffice passes over
// them if it finds its own. Nothing there can say scales, bars and icons. What it has no word for is a formula.
export function conditionMaps(conditions: readonly ConditionalFormat[] = [], { sheet, place, style }: Omit<ConditionTarget, 'rgb'>): ConditionMap[] {
  return [...conditions].sort((a, b) => a.priority - b.priority).flatMap(({ ranges, rule, format }, order) => {
    const list = parseRanges(ranges), { row, column } = firstCell(ranges), isCell = rule.type === 'cell';
    const formulas = (isCell ? rule.formulas : ruleFormulas(rule, list))?.map((text) => toOpenFormula(text, { ...place, row, column }));
    if (!formulas?.length || !formulas.every((text) => text.startsWith('of:='))) return [];
    const [a = '0', b = '0'] = formulas.map((text) => text.slice(4)), base = `${quoteSheet(sheet)}.${cellName(row, column)}`;
    const says = !isCell ? `is-true-formula(${a})` : rule.operator === 'between' ? `cell-content-is-between(${a},${b})`
      : rule.operator === 'notBetween' ? `cell-content-is-not-between(${a},${b})` : `cell-content()${COMPARISONS.write(rule.operator)}${a}`;
    const map = xml('style:map', { 'style:condition': `of:${says}`, 'style:apply-style-name': encodeName(style(format)), 'style:base-cell-address': base });
    return list.map((range) => ({ range, map, order }));
  });
}

export function writeConditions(conditions: readonly ConditionalFormat[] = [], { sheet, place, rgb, style }: ConditionTarget): XmlElement | undefined {
  // What another condition is to come on top of ends its element, in which only the first that is true counts.
  const groups: { readonly ranges: string; readonly list: ConditionalFormat[] }[] = [], open = new Map<string, ConditionalFormat[]>();
  for (const condition of [...conditions].sort((a, b) => a.priority - b.priority)) {
    const { ranges } = condition, list = open.get(ranges) ?? [];
    if (!list.length) groups.push({ ranges, list });
    list.push(condition);
    open.set(ranges, condition.stop || isVisual(condition.rule) ? list : []);
  }
  const written = groups.flatMap(({ ranges, list }) => {
    const { row, column } = firstCell(ranges), first = cellName(row, column), base = `${quoteSheet(sheet)}.${first}`;
    const formula = (text: string): string => toOpenFormula(text, { ...place, row, column }).replace(/^(?:of|msoxl):=/, '');
    const entries = list.flatMap(({ rule, format }) => {
      if (isVisual(rule)) return writeVisual(rule, formula, rgb) ?? [];
      if (rule.type === 'date') return xml('calcext:date-is', { 'calcext:style': style(format), 'calcext:date': PERIODS.write(rule.period) });
      const value = writeCondition(rule, formula, first);
      return value === undefined ? [] : xml('calcext:condition', { 'calcext:apply-style-name': style(format), 'calcext:value': value, 'calcext:base-cell-address': base });
    });
    return entries.length ? [xml('calcext:conditional-format', { 'calcext:target-range-address': addressesOf(ranges, sheet) }, entries)] : [];
  });
  return written.length ? xml('calcext:conditional-formats', null, written) : undefined;
}
