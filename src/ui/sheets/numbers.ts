// The formats that numbers are given most, by what they are called.
import { formatValue } from '../../sheets/number/index.ts';
import type { Option } from '../kit/control.ts';
import type { SheetsUi } from './ui.ts';

// Each with a number that shows it.
const FORMATS: readonly (readonly [label: string, code: string, example: number])[] = [
  ['General', 'General', 1234.5], ['Number', '#,##0.00', 1234.5], ['Whole number', '#,##0', 1235], ['Currency', '"$"#,##0.00', 1234.5], ['Euro', '#,##0.00 [$€-407]', 1234.5], ['Pound', '[$£-809]#,##0.00', 1234.5],
  ['Accounting', '_("$"* #,##0.00_);_("$"* (#,##0.00);_("$"* "-"??_);_(@_)', 1234.5], ['Percent', '0%', 0.25], ['Percent, 2 decimals', '0.00%', 0.256],
  ['Date', 'm/d/yyyy', 46023], ['Long date', 'dddd, mmmm d, yyyy', 46023], ['ISO date', 'yyyy-mm-dd', 46023], ['Month', 'mmm yyyy', 46023], ['Time', 'h:mm AM/PM', 0.5625], ['Date and time', 'm/d/yyyy h:mm', 46023.5625], ['Duration', '[h]:mm:ss', 1.0625],
  ['Fraction', '# ?/?', 1.25], ['Scientific', '0.00E+00', 1234.5], ['Text', '@', 0],
];
const LABELS: ReadonlyMap<string, string> = new Map(FORMATS.map(([label, code]) => [code, label]));

// What the button says of a format that has no name here: what kind of number it is for.
export function numberText(code: string | undefined): string {
  if (code === undefined || code === '') return 'General';
  const known = LABELS.get(code);
  if (known) return known;
  const plain = code.replace(/"[^"]*"|\\.|\[[^\][$][^\][]*\]/g, '');
  if (/[ymdhs]/i.test(plain.replace(/General|Red/gi, ''))) return /[yd]/i.test(plain) ? 'Date' : 'Time';
  return plain.includes('%') ? 'Percent' : /E[+-]/i.test(plain) ? 'Scientific' : /\$|€|£|¥/.test(code) ? 'Currency' : plain.includes('/') ? 'Fraction' : /[0#]/.test(plain) ? 'Number' : 'Custom';
}

export function formatOptions({ options: { locale } }: Pick<SheetsUi, 'options'>): readonly (Option & { readonly code: string })[] {
  return FORMATS.map(([label, code, example]) => ({ value: label, code, ...(label !== 'Text' && label !== 'General' && { note: formatValue(example, code, { ...(locale && { locale }) }).text.trim() }) }));
}
