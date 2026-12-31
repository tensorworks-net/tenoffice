// Excel needs native expressions for Calc date add-ins. Use LET so each input, including a
// volatile one, is evaluated once. Keep the arithmetic in the 2000–2399 cycle.
import type { Node } from '../formula/ast.ts';
import { tryParse } from '../formula/parse.ts';
import { print } from '../formula/print.ts';
import { LONGEST } from '../formula/named-array.ts';
import type { Workbook } from '../model.ts';

const ADD_IN = /^(?:WEEKS|MONTHS|YEARS|DAYSINMONTH|DAYSINYEAR|WEEKSINYEAR|ISLEAPYEAR)$/;
const TWO_DATES = /^(?:WEEKS|MONTHS|YEARS)$/;
const INPUT = /\b(?:WEEKS|MONTHS|YEARS|DAYSINMONTH|DAYSINYEAR|WEEKSINYEAR|ISLEAPYEAR)\s*\(/i;
const MARKER = /^_tw([A-Z]+)(?:_([1-7]))?$/;

// Leave user-defined calls alone. A macro workbook can also supply the function through VBA.
export const hasCustomCalendar = (book: Workbook, macros: boolean): boolean =>
  (macros && book.dialect !== 'opendocument') || book.names.some(({ name }) => ADD_IN.test(name.toUpperCase()));

function expression(name: string, args: readonly string[], date1904: boolean): string {
  // An omitted argument is an error in Calc. Keep its position distinct from a literal #VALUE!.
  const omitted = args.reduce((bits, arg, i) => arg.trim() ? bits : bits | (1 << i), 0);
  const before = '_tw' + name + (omitted ? '_' + omitted : ''), three = TWO_DATES.test(name);
  const shift = date1904 ? 1462 : 0, first = -693594 - shift;
  const number = (i: number) => `TRUNC(${omitted & (1 << i) ? '#VALUE!' : args[i]})`;
  let header = `LET(${before},${number(0)},`;
  if (three) header += `_twTo,${number(1)},_twMode,${number(2)},`;
  const choose = (whole: string, crossed: string) => `IF(_twMode=0,${whole},IF(_twMode=1,${crossed},#VALUE!))`;
  if (name === 'WEEKS') {
    const week = (day: string) => `INT((${day}+${date1904 ? 4 : 5})/7)`;
    return header + choose(`TRUNC((_twTo-${before})/7)`, `${week('_twTo')}-${week(before)}`) + ')';
  }

  const epoch = 36526 - shift;
  const days = (day: string) => `${day}-${epoch}-(${day}<=${first + 1})`;
  const project = (day: string) => `MOD(${day},146097)+${epoch}`;
  header += `_twDays,${days(before)},_twDate,${project('_twDays')},`;
  if (!three) {
    const leap = '--(DAY(DATE(YEAR(_twDate),3,0))=29)';
    const result = name === 'ISLEAPYEAR' ? leap : name === 'DAYSINYEAR' ? '365+' + leap
      : name === 'DAYSINMONTH' ? 'DAY(EOMONTH(_twDate,0))' : 'ISOWEEKNUM(DATE(YEAR(_twDate),12,28))';
    return `${header}IF(${before}<${first},#VALUE!,${result}))`;
  }
  header += `_twAfter,${days('_twTo')},_twEnd,${project('_twAfter')},`
    + '_twYearsApart,YEAR(_twEnd)-YEAR(_twDate)+400*(INT(_twAfter/146097)-INT(_twDays/146097)),'
    + '_twMonthsApart,_twYearsApart*12+MONTH(_twEnd)-MONTH(_twDate),';
  const full = `_twMonthsApart-(_twTo>${before})*(DAY(_twEnd)<DAY(_twDate))+(_twTo<${before})*(DAY(_twEnd)>DAY(_twDate))`;
  const result = name === 'YEARS' ? choose(`TRUNC((${full})/12)`, '_twYearsApart') : choose(full, '_twMonthsApart');
  return `${header}IF((${before}<${first})+(_twTo<${first}),#VALUE!,${result}))`;
}

export function excelCalendar(formula: string, date1904 = false): string {
  if (!INPUT.test(formula) || /\b_tw\w+/i.test(formula) || formula.length > LONGEST) return formula;
  const tree = tryParse(formula);
  if (!tree) return formula;
  function change(node: Node): string | undefined {
    if (node.type !== 'call' || node.prefix || !node.name) return undefined;
    const name = node.name.toUpperCase();
    if ((name === 'LET' || name === 'LAMBDA') && node.args.slice(0, -1).some((arg) =>
      arg.type === 'name' && ADD_IN.test(arg.name.toUpperCase()))) return print({ ...node, before: '', after: '' });
    if (!ADD_IN.test(name) || node.args.length !== (TWO_DATES.test(name) ? 3 : 1)) return undefined;
    return expression(name, node.args.map((arg) => print(arg, change)), date1904);
  }
  const result = print(tree, change);
  return result.length <= LONGEST ? result : formula;
}

// Restore the short spelling only while all calculations still match the generated
// expression. An edit in Excel must survive even if it keeps the original LET names.
export function shortCalendar(formula: string, date1904: boolean): string {
  if (!formula.includes('LET(_tw')) return formula;
  const tree = tryParse(formula);
  if (!tree) return formula;
  function change(node: Node): string | undefined {
    if (node.type !== 'call' || node.name !== 'LET') return undefined;
    const [first] = node.args, marker = first?.type === 'name' ? MARKER.exec(first.name) : undefined;
    const name = marker?.[1], omitted = Number(marker?.[2] ?? 0);
    if (!name || !ADD_IN.test(name)) return undefined;
    const args: Node[] = [];
    for (let i = 1; i <= (TWO_DATES.test(name) ? 5 : 1); i += 2) {
      const term = node.args[i];
      if (term?.type !== 'call' || term.name !== 'TRUNC' || term.args.length !== 1) return undefined;
      args.push(term.args[0]!);
    }
    const shown = print({ ...node, before: '', after: '' });
    const raw = args.map((arg, i) => omitted & (1 << i) ? '' : print(arg));
    if (shown !== expression(name, raw, date1904)) return undefined;
    return name + '(' + args.map((arg, i) => omitted & (1 << i) ? '' : print(arg, change)).join(',') + ')';
  }
  return print(tree, change);
}
