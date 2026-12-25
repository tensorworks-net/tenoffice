// What programs say in attributes about what a cell really holds: Excel, Calc and Google Sheets.
import { fromR1C1 } from '../formula/rewrite.ts';
import type { Cell, ErrorCode } from '../model.ts';
import { numberCode } from './look.ts';

type Stated = [value?: Cell['value'], formula?: string, number?: string];

export function statedValue(said: Readonly<Record<string, string>>, text: string, row: number, column: number): Stated {
  const formula = said['x:fmla']?.replace(/^=/, '');
  if (said['x:num'] !== undefined) {
    const number = Number(said['x:num'] || text.replaceAll(',', ''));
    if (Number.isFinite(number) && (said['x:num'] || text)) return [number, formula];
  }
  if (said['x:str'] !== undefined && (text || said['x:str'])) return [said['x:str'] || text, formula];
  if (said['x:bool'] !== undefined) return [/true|1/i.test(said['x:bool'] || text), formula];
  if (said['x:err'] !== undefined) return [{ error: (said['x:err'] || text) as ErrorCode }, formula];
  if (formula) return [text && Number.isFinite(Number(text)) ? Number(text) : text || undefined, formula];

  // Calc: the value, and the format as 'language; its own language; code'
  if (said.sdval !== undefined || said.sdnum !== undefined) {
    const code = numberCode(said.sdnum?.replace(/^\d*;\d*;?/, '')), value = Number(said.sdval);
    if (said.sdval && Number.isFinite(value))
      return [
        code?.toUpperCase() === 'BOOLEAN' ? value !== 0 : value,
        undefined,
        code?.toUpperCase() === 'BOOLEAN' ? undefined : code,
      ];
    if (said.sdnum !== undefined && text) return [text];
  }

  // Google Sheets
  if (said['data-sheets-value'] !== undefined) {
    const { 1: kind, 2: string, 3: number, 4: boolean } = json(said['data-sheets-value']),
      { 2: pattern } = json(said['data-sheets-numberformat']);
    const source = said['data-sheets-formula'],
      own = source ? fromR1C1(source.replace(/^=/, ''), { row, column }) : undefined,
      code = typeof pattern === 'string' ? pattern : undefined;
    const value =
      kind === 3 && typeof number === 'number'
        ? number
        : kind === 4
          ? Boolean(boolean)
          : kind === 2 && typeof string === 'string'
            ? string
            : undefined;
    if (value !== undefined || own !== undefined) return [value, own, code];
  }
  return [];
}

function json(text: string | undefined): Readonly<Record<string, unknown>> {
  try {
    const value: unknown = JSON.parse(text ?? '{}');
    return typeof value === 'object' && value !== null ? (value as Readonly<Record<string, unknown>>) : {};
  } catch { return {}; }
}
