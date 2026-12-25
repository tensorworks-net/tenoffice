// Rules of conditional formats that say what they mean ("the ten highest", "contains this text") as formulas, for the
// programs that know comparisons and formulas only. They are written the way Excel does.
import { entryOf } from '../../core/entries.ts';
import type { ConditionalRule } from '../model.ts';
import type { CellRange } from '../grid.ts';
import { areaName, areaOf, cellName } from '../refs.ts';

const quoted = (text: string): string => `"${text.replaceAll('"', '""')}"`;

const DATES: Readonly<Record<string, (cell: string) => string>> = {
  today: (cell) => `FLOOR(${cell},1)=TODAY()`,
  yesterday: (cell) => `FLOOR(${cell},1)=TODAY()-1`,
  tomorrow: (cell) => `FLOOR(${cell},1)=TODAY()+1`,
  last7Days: (cell) => `AND(TODAY()-FLOOR(${cell},1)<=6,FLOOR(${cell},1)<=TODAY())`,
  thisWeek: (cell) => `AND(TODAY()-ROUNDDOWN(${cell},0)<=WEEKDAY(TODAY())-1,ROUNDDOWN(${cell},0)-TODAY()<=7-WEEKDAY(TODAY()))`,
  lastWeek: (cell) => `AND(TODAY()-ROUNDDOWN(${cell},0)>=(WEEKDAY(TODAY())),TODAY()-ROUNDDOWN(${cell},0)<(WEEKDAY(TODAY())+7))`,
  nextWeek: (cell) => `AND(ROUNDDOWN(${cell},0)-TODAY()>(7-WEEKDAY(TODAY())),ROUNDDOWN(${cell},0)-TODAY()<(15-WEEKDAY(TODAY())))`,
  thisMonth: (cell) => `AND(MONTH(${cell})=MONTH(TODAY()),YEAR(${cell})=YEAR(TODAY()))`,
  lastMonth: (cell) => `AND(MONTH(${cell})=MONTH(TODAY()-DAY(TODAY())),YEAR(${cell})=YEAR(TODAY()-DAY(TODAY())))`,
  nextMonth: (cell) => `AND(MONTH(${cell})=MONTH(TODAY()+0-DAY(TODAY())+32),YEAR(${cell})=YEAR(TODAY()+0-DAY(TODAY())+32))`,
};

const TEXTS = {
  contains: (cell: string, text: string) => `NOT(ISERROR(SEARCH(${text},${cell})))`,
  notContains: (cell: string, text: string) => `ISERROR(SEARCH(${text},${cell}))`,
  beginsWith: (cell: string, text: string) => `LEFT(${cell},LEN(${text}))=${text}`,
  endsWith: (cell: string, text: string) => `RIGHT(${cell},LEN(${text}))=${text}`,
} as const;

// Undefined for what no formula can do: scales, bars and icons. `cell` is the first of the ranges.
export function ruleFormulas(rule: ConditionalRule, ranges: readonly CellRange[]): readonly string[] | undefined {
  if (rule.type === 'scale' || rule.type === 'bar' || rule.type === 'icons') return undefined;
  if ('formulas' in rule && rule.formulas?.length) return rule.formulas;
  const cell = cellName(Math.min(...ranges.map(({ top }) => top)), Math.min(...ranges.map(({ left }) => left)));
  const places = ranges.map((range) => areaName(areaOf(range, true)));
  const all = places.length === 1 ? places[0]! : `(${places.join()})`;
  const values = places.map((place) => `IF(ISERROR(${place}),"",IF(ISBLANK(${place}),"",${place}))`).join();
  switch (rule.type) {
    case 'text': return [TEXTS[rule.operator](cell, quoted(rule.text))];
    case 'date': { const formula = entryOf(DATES, rule.period)?.(cell); return formula === undefined ? undefined : [formula]; }
    case 'blanks': return [`LEN(TRIM(${cell}))=0`];
    case 'noBlanks': return [`LEN(TRIM(${cell}))>0`];
    case 'errors': return [`ISERROR(${cell})`];
    case 'noErrors': return [`NOT(ISERROR(${cell}))`];
    case 'duplicates': return [`AND(${places.map((place) => `COUNTIF(${place},${cell})`).join('+')}>1,NOT(ISBLANK(${cell})))`];
    case 'unique': return [`AND(${places.map((place) => `COUNTIF(${place},${cell})`).join('+')}=1,NOT(ISBLANK(${cell})))`];
    case 'top': {
      const { rank, percent, bottom } = rule, [of, compare, edge] = bottom ? ['SMALL', '>=', 'MIN'] : ['LARGE', '<=', 'MAX'];
      if (!percent) return [`${of}(${all},MIN(${rank},COUNT(${all})))${compare}${cell}`];
      const count = `INT(COUNT(${all})*${rank}%)`;
      return [`IF(${count}>0,${of}(${all},${count}),${edge}(${all}))${compare}${cell}`];
    }
    case 'average': {
      const { below, orEqual, deviations } = rule, compare = (below ? '<' : '>') + (orEqual || deviations ? '=' : '');
      if (!deviations) return [`${cell}${compare}AVERAGE(${values})`];
      return [`(${cell}-AVERAGE(${values}))${compare}STDEVP(${values})*(${below ? -deviations : deviations})`];
    }
    default: return undefined;
  }
}
