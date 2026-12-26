// What may be typed into cells: table:content-validations (§9.4.4), which cells name.
import { quoteSheet } from '../../core/odf/addresses.ts';
import { boolean, defined, words } from '../../core/odf/values.ts';
import { child, elements, textContent, xml, type XmlElement } from '../../core/package/xml.ts';
import type { Validation } from '../model.ts';
import type { CellRange } from '../grid.ts';
import { cellName, rangesName } from '../refs.ts';
import { COMPARISONS, firstCell, originOf, splitArguments } from './conditions.ts';
import { movedFormula, readFormula, toOpenFormula, type FormulaPlace } from './formulas.ts';

type Alert = NonNullable<Validation['error']>;
const TYPES = words<Validation['type']>({ 'cell-content-is-whole-number()': 'whole', 'cell-content-is-decimal-number()': 'decimal', 'cell-content-is-date()': 'date', 'cell-content-is-time()': 'time' });
const ALERTS = words<NonNullable<Alert['style']>>({ stop: 'stop', warning: 'warning', information: 'information', macro: 'stop' });

type Condition = Pick<Validation, 'type' | 'operator' | 'formulas'>;

export function readValidationCondition(source: string | undefined): Condition {
  let text = (source ?? '').trim().replace(/^(?:of|oooc):\s*/, ''), type: Validation['type'] = 'any';
  const typed = /^(cell-content-is-(?:whole-number|decimal-number|date|time)\(\))\s*(?:and\s+)?/.exec(text);
  if (typed) [type, text] = [TYPES.read(typed[1])!, text.slice(typed[0].length)];
  const call = /^([a-z-]+)\(([^]*)\)$/.exec(text), inner = call?.[2] ?? '';
  switch (call?.[1]) {
    case 'cell-content-is-in-list': return { type: 'list', formulas: [listOf(inner)] };
    case 'is-true-formula': return { type: 'custom', formulas: [readFormula(inner)] };
    case 'cell-content-is-between': case 'cell-content-is-not-between':
      return { type: type === 'any' ? 'decimal' : type, operator: call![1]!.includes('not') ? 'notBetween' : 'between', formulas: splitArguments(inner).map(readFormula) };
    case 'cell-content-text-length-is-between': case 'cell-content-text-length-is-not-between':
      return { type: 'textLength', operator: call![1]!.includes('not') ? 'notBetween' : 'between', formulas: splitArguments(inner).map(readFormula) };
  }
  const [, what = '', sign, rest = ''] = /^(cell-content(?:-text-length)?)\(\)\s*(<=|>=|!=|<>|=|<|>)\s*([^]*)$/.exec(text) ?? [], operator = COMPARISONS.read(sign);
  if (!operator) return { type, formulas: [] };
  return { type: what.includes('length') ? 'textLength' : type === 'any' ? 'decimal' : type, operator, formulas: [readFormula(rest)] };
}

// '"a";"b"' is one text with commas for Excel; anything else is a formula
function listOf(inner: string): string {
  const isList = !inner.replace(/"(?:[^"]|"")*"/g, '').replace(/[;\s]/g, '');
  // Excel does not double all quotes in an item, and then takes the file for damaged
  const items = isList ? inner.match(/"(?:[^"]|"")*"/g) : /^"[^&(]*"$/.test(inner) ? inner.split(';').map((item) => item.trim()) : undefined;
  if (!items) return readFormula(inner);
  return `"${items.map((item) => item.slice(1, -1).replace(/"+/g, (quotes) => quotes + (quotes.length % 2 ? '"' : ''))).join(',')}"`;
}

const message = (element: XmlElement | undefined): string | undefined => { const lines = [...elements(element, 'text:p')].map(textContent); return lines.length ? lines.join('\n') : undefined; };

export function readValidation(element: XmlElement, cells: readonly CellRange[]): Validation {
  const { attributes } = element, ranges = rangesName(cells), first = firstCell(ranges), base = originOf(attributes['table:base-cell-address']) ?? first;
  const { formulas, ...condition } = readValidationCondition(attributes['table:condition']), error = child(element, 'table:error-message'), prompt = child(element, 'table:help-message');
  const boxOf = (of: XmlElement): Alert => defined<Alert>({ title: of.attributes['table:title'] || undefined, message: message(of), show: boolean(of.attributes['table:display']) || undefined });
  const style = ALERTS.read(error?.attributes['table:message-type']), alert = error && { ...boxOf(error), ...(style && style !== 'stop' && { style }) }, help = prompt && boxOf(prompt);
  return {
    ranges, ...condition, formulas: formulas.map((formula) => movedFormula(formula, base, first)), ...(attributes['table:allow-empty-cell'] !== 'false' && { allowBlank: true }),
    ...(attributes['table:display-list'] === 'none' && { dropdown: false }), ...(alert && Object.keys(alert).length > 0 && { error: alert }), ...(help && Object.keys(help).length > 0 && { prompt: help }),
  };
}

export function writeValidation({ ranges, type, operator = 'between', formulas, allowBlank, dropdown, error, prompt }: Validation, name: string, sheet: string, place: Omit<FormulaPlace, 'row' | 'column'>): XmlElement {
  const first = firstCell(ranges), [a = '', b = '0'] = formulas.map((formula) => toOpenFormula(formula, { ...place, ...first }).replace(/^(?:of|msoxl):=/, ''));
  const isBetween = operator === 'between' || operator === 'notBetween', what = type === 'textLength' ? 'cell-content-text-length' : 'cell-content';
  const compared = !a ? '' : isBetween ? `${what}-is-${operator === 'between' ? '' : 'not-'}between(${a},${b})` : `${what}()${COMPARISONS.write(operator)}${a}`;
  const condition = type === 'any' ? undefined : type === 'custom' ? `is-true-formula(${a})` : type === 'list' ? `cell-content-is-in-list(${itemsOf(formulas[0] ?? '') ?? a})`
    : [TYPES.write(type), compared].filter(Boolean).join(' and ');
  const box = (element: string, of: Alert, more: Record<string, string | undefined> = {}): XmlElement =>
    xml(element, { ...more, 'table:title': of.title, 'table:display': of.show ? 'true' : 'false' }, of.message?.split('\n').map((line) => xml('text:p', null, line)));
  return xml('table:content-validation', {
    'table:name': name, 'table:condition': condition === undefined ? undefined : `of:${condition}`, 'table:allow-empty-cell': allowBlank ? 'true' : 'false',
    'table:display-list': type === 'list' ? (dropdown === false ? 'none' : 'unsorted') : undefined, 'table:base-cell-address': `${quoteSheet(sheet)}.${cellName(first.row, first.column)}`,
  }, prompt && box('table:help-message', prompt), error && box('table:error-message', error, { 'table:message-type': error.style ?? 'stop' }));
}

// The items of a list that is typed in: '"a,b"' as '"a";"b"'
function itemsOf(formula: string): string | undefined {
  const text = /^"((?:[^"]|"")*)"$/.exec(formula.trim())?.[1];
  return text === undefined ? undefined : text.split(',').map((item) => `"${item.trim()}"`).join(';');
}
