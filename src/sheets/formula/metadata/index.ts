// What an editor tells about functions while someone types: arguments and a few words. This does not load the functions.
//
// The tables have a line for each: 'NAME(argument, [one that can be left out], …) What it gives'. The dots say that the last
// argument can be repeated, '…2' that the last two can.
import { localName } from '../locales/index.ts';
import { TABLE as MATH } from './math.ts';
import { TABLE as STATISTICS } from './statistics.ts';
import { TABLE as TABLES } from './tables.ts';
import { TABLE as VALUES } from './values.ts';

export interface FunctionInfo {
  readonly name: string;
  readonly category: string;               // 'Math', 'Text', …; 'Compatibility' has newer ones, 'LibreOffice' is unknown to Excel
  readonly args: readonly ArgumentInfo[];
  readonly repeats: number;                // so many of the last arguments can come again and again
  readonly text: string;
}
export interface ArgumentInfo {
  readonly name: string;
  readonly optional: boolean;
}

let functions: ReadonlyMap<string, FunctionInfo> | undefined;

export function allFunctions(): ReadonlyMap<string, FunctionInfo> {
  if (functions) return functions;
  const found = new Map<string, FunctionInfo>();
  let category = '';
  for (const line of [MATH, STATISTICS, TABLES, VALUES].join('').split('\n')) {
    if (line.startsWith('# ')) category = line.slice(2);
    const parts = line.match(/^([^(#]+)\((.*?)\) (.*)$/);
    if (!parts) continue;
    const [, name, list, text] = parts as unknown as readonly [string, string, string, string];
    let repeats = 0;
    const args: ArgumentInfo[] = [];
    for (const arg of list ? list.split(', ') : []) {
      if (arg.startsWith('…')) repeats = Number(arg.slice(1) || 1);
      else args.push(arg.startsWith('[') ? { name: arg.slice(1, -1), optional: true } : { name: arg, optional: false });
    }
    found.set(name, { name, category, args, repeats, text });
  }
  return (functions = found);
}

export const functionInfo = (name: string): FunctionInfo | undefined => allFunctions().get(name.toUpperCase().replace(/^(?:_XLFN\.|_XLWS\.)+/, ''));

// Which of `args` an argument is, counted from 0; undefined if there is none.
export function argumentAt({ args, repeats }: FunctionInfo, index: number): number | undefined {
  if (index < args.length) return index;
  return repeats ? args.length - repeats + ((index - args.length) % repeats) : undefined;
}

// The functions whose names, as the country has them, begin with what was typed, and behind them those that have it in
// their name.
export function functionsLike(typed: string, locale?: string): readonly FunctionInfo[] {
  const wanted = typed.toUpperCase();
  const all = [...allFunctions().values()].map((info) => ({ info, name: localName(info.name, locale) })).sort((a, b) => a.name.localeCompare(b.name, locale));
  const first = all.filter(({ name }) => name.startsWith(wanted)), others = all.filter(({ name }) => name.includes(wanted) && !name.startsWith(wanted));
  return [...first, ...others].map(({ info }) => info);
}
