// In a Calc database, a text condition normally applies to the entire cell. Excel
// searches by prefix. Translate single-column conditions with a clear equivalent
// in both applications. A regular expression from a document is never executed.
import { isRichText, plainText } from '../../core/text/text.ts';
import type { CallNode, Node } from '../formula/ast.ts';
import { LONGEST, MOST_TEXT } from '../formula/named-array.ts';
import { tryParse } from '../formula/parse.ts';
import { constantText, print } from '../formula/print.ts';
import type { Grid } from '../grid.ts';

export const DATABASE = /\bD(?:AVERAGE|COUNTA?|GET|MAX|MIN|PRODUCT|STDEVP?|SUM|VARP?)\s*\(/i;

// Only expand small ASCII classes. In [E,I], the comma is itself a choice.
function members(text: string): string | undefined {
  let choices = '';
  for (let i = 0; i < text.length; i++) {
    const first = text.charCodeAt(i);
    if (text[i + 1] !== '-') choices += text[i]!;
    else {
      i += 2;
      const last = text.charCodeAt(i);
      if (!Number.isFinite(last) || last < first) return undefined;
      for (let j = first; j <= last; j++) choices += String.fromCharCode(j);
    }
    if (choices.length > MOST_TEXT) return undefined;
  }
  return choices.toUpperCase();
}

function testOf(pattern: string): string | undefined {
  if (pattern.length > MOST_TEXT) return undefined;
  if (pattern === '<>') return 'LEN(_twKey)>0';
  if (pattern === '^$') return 'LEN(_twKey)=0';
  if (/^<>[A-Za-z ,]+$/.test(pattern)) return `_twKey<>${constantText(pattern.slice(2))}`;
  const ordered = /^(<=?|>=?)([+-]?\d{1,15}(?:\.\d{0,15})?)$/.exec(pattern);
  if (ordered) return `ISNUMBER(_twKey)*(_twKey${ordered[1]}${constantText(Number(ordered[2]))})`;
  const minimum = /^\^?(\.+)([+*])(\.*)\$?$/.exec(pattern);
  if (minimum) return `LEN(_twKey)>=${minimum[1]!.length + minimum[3]!.length - (minimum[2] === '*' ? 1 : 0)}`;
  const lengthOnly = /^\^?(?:(\.+)|\.\{(\d{1,5})\})\$?$/.exec(pattern);
  if (lengthOnly) return `LEN(_twKey)=${lengthOnly[1]?.length ?? Number(lengthOnly[2])}`;
  if (/^[+-]?\d{1,15}(?:\.\d{0,15})?$/.test(pattern))
    return `ISNUMBER(_twKey)*(_twKey=${constantText(Number(pattern))})+ISTEXT(_twKey)*(_twKey=_twDbPattern)`;
  // Unlike COUNTIF, the database query normalizes its pattern to uppercase
  // before matching: \\d becomes \\D and an inline (?i) becomes invalid (?I).
  if (/^\(\?-?i\)[A-Za-z ]+(?:\.\*)?$/i.test(pattern)) return 'FALSE';
  const shorthand = /^\^?(?:\\([dsw])|\[\\([dsw])\])(\.\*|\.\+)?\$?$/i.exec(pattern);
  if (shorthand) {
    const kind = (shorthand[1] ?? shorthand[2])!.toUpperCase();
    const length = shorthand[3] === '.*' ? '>=1' : shorthand[3] ? '>1' : '=1';
    const first = 'LEFT(_twKey,1)';
    const spaces = '{9,10,11,12,13,32,133,160,5760,8192,8193,8194,8195,8196,8197,8198,8199,8200,8201,8202,8232,8233,8239,8287,12288}';
    const punctuation = Array.from({ length: 95 }, (_, i) => String.fromCharCode(i + 32)).filter((c) => !/\w/.test(c)).join('');
    const match = kind === 'D' ? `ISERROR(FIND(${first},"0123456789"))`
      : kind === 'S' ? `ISERROR(MATCH(UNICODE(${first}),${spaces},0))`
      : `ISNUMBER(FIND(${first},${constantText(punctuation)}))`;
    return `(LEN(_twKey)${length})*${match}`;
  }
  const match = /^\^?(?:\[([A-Za-z0-9, -]+)\]([A-Za-z0-9 ]*)|([A-Za-z0-9 ]+))(\.\*|\.\+|[+*])?\$?$/.exec(pattern);
  if (!match) return undefined;
  const [, group, suffix, text, rest] = match;
  if (!group && /^(?:TRUE|FALSE)$/i.test(text!)) return undefined;
  const choices = group && members(group);
  if (group && !choices) return undefined;
  if (rest === '+' || rest === '*') {
    if (!choices || suffix) return undefined;
    const items = new Set(choices);
    // Stay below Excel's nesting limit. After removing the permitted characters
    // there can be no others, and + must have matched at least one character.
    if (items.size > 36) return undefined;
    let left = 'UPPER(_twKey)';
    for (const letter of items) left = `SUBSTITUTE(${left},${constantText(letter)},"")`;
    return `${rest === '+' ? '(LEN(_twKey)>0)*' : ''}(LEN(${left})=0)`;
  }
  const n = group ? 1 + suffix!.length : text!.length;
  const length = rest ? `>=${rest === '.*' ? n : n + 1}` : '=' + n;
  const conditions = `(LEN(_twKey)${length})`;
  if (!choices) return `${conditions}*(LEFT(_twKey,${n})=${constantText(text!)})`;
  const more = suffix ? `*(MID(_twKey,2,${suffix.length})=${constantText(suffix)})` : '';
  return `${conditions}*ISNUMBER(FIND(UPPER(LEFT(_twKey,1)),${constantText(choices)}))${more}`;
}

function summary(name: string, field: Node): string | undefined {
  const what = name.slice(1);
  if (field.type === 'missing') return what === 'COUNT' || what === 'COUNTA' ? 'SUMPRODUCT(_twKeep,1-ISBLANK(_twKey))' : undefined;
  if (field.type !== 'text' && field.type !== 'number') return undefined;
  if (field.type === 'number' && (!Number.isInteger(field.value) || field.value <= 0)) return undefined;
  const column = field.type === 'text' ? `MATCH(${print(field)},INDEX(_twData,1,0),0)` : print(field);
  const values = `_twValue,INDEX(_twData,0,${column}),`;
  if (what === 'COUNT') return values + 'SUMPRODUCT(_twKeep,--ISNUMBER(_twValue))';
  const selected = what === 'GET' || what === 'COUNTA' ? '(1-ISBLANK(_twValue))' : '(ISNUMBER(_twValue)+ISERROR(_twValue))';
  const selection = values + `_twFound,INDEX(_twKeep*${selected},0),`;
  if (what === 'COUNTA') return selection + 'SUM(_twFound)';
  const filtered = selection + '_twRows,FILTER(_twValue,_twFound,""),';
  if (what === 'GET') return filtered + 'IF(SUM(_twFound)=1,INDEX(_twRows,1),IF(SUM(_twFound),#NUM!,#VALUE!))';
  const answer = what + '(_twRows)';
  if (what === 'STDEV' || what === 'VAR') return filtered + `IF(COUNT(_twRows)>1,${answer},IF(COUNT(_twRows),#NUM!,0))`;
  if (what === 'STDEVP' || what === 'VARP') return filtered + `IF(COUNT(_twRows),${answer},#NUM!)`;
  return filtered + `IF(SUM(_twFound),${answer},${what === 'AVERAGE' ? '#DIV/0!' : 0})`;
}

// Keep the original database call as the fallback if the criteria are edited
// in Excel. The selected rows are still evaluated from the current data.
function expression(call: CallNode, pattern: string, column: number): string | undefined {
  const name = call.name?.toUpperCase();
  if (!name || !DATABASE.test(name + '(') || call.prefix || call.args.length !== 3) return undefined;
  const [data, field, criteria] = call.args;
  if (!data || !field || !criteria || !['area', 'name', 'table'].includes(data.type)) return undefined;
  if (data.type === 'area' && (!data.to || data.whole || data.to.row <= data.from.row)) return undefined;
  const test = testOf(pattern), answer = summary(name, field);
  if (!test || !answer) return undefined;
  const original = print({ ...call, before: '', after: '' });
  // Each INDEX(...,0) asks for the entire array, even in an older Excel formula.
  return `LET(_twDbPattern,${constantText(pattern)},_twDbColumn,${column},_twCriteria,${print(criteria)},`
    + 'IF(AND(EXACT(INDEX(_twCriteria,2,_twDbColumn),_twDbPattern),COUNTA(INDEX(_twCriteria,2,0))=1),'
    + `LET(_twData,${print(data)},_twKey,INDEX(_twData,0,MATCH(INDEX(_twCriteria,1,_twDbColumn),INDEX(_twData,1,0),0)),`
    + `_twKeep,INDEX((SEQUENCE(ROWS(_twData))>1)*ISNUMBER(1/(${test})),0),${answer}),${original}))`;
}

export function calcDatabase(formula: string, grid: Grid): string {
  if (!DATABASE.test(formula) || /\b_tw\w+/i.test(formula)) return formula;
  const tree = tryParse(formula);
  if (!tree) return formula;
  const result = print(tree, (node) => {
    if (node.type !== 'call' || !node.name || !DATABASE.test(node.name + '(')) return undefined;
    const area = node.args[2];
    if (area?.type !== 'area' || area.sheet || !area.to || area.to.row !== area.from.row + 1 || area.to.column - area.from.column >= 256) return undefined;
    let pattern: string | undefined, column = 0;
    for (let i = area.from.column; i <= area.to.column; i++) {
      const cell = grid.cell(area.to.row, i);
      if (!cell || (!cell.formula && cell.value === undefined)) continue;
      if (column || cell.formula) return undefined;
      column = i - area.from.column + 1;
      pattern = typeof cell.value === 'string' ? cell.value : isRichText(cell.value) ? plainText(cell.value) : undefined;
    }
    return pattern ? expression(node, pattern, column) : undefined;
  });
  return result.length <= LONGEST ? result : formula;
}

export function originalDatabase(formula: string): string {
  if (!formula.includes('LET(_twDbPattern,')) return formula;
  const tree = tryParse(formula);
  if (!tree) return formula;
  return print(tree, (node) => {
    if (node.type !== 'call' || node.name !== 'LET' || node.args.length !== 7) return undefined;
    const [marker, pattern, , column, , , guard] = node.args;
    if (marker?.type !== 'name' || marker.name !== '_twDbPattern' || pattern?.type !== 'text' || column?.type !== 'number') return undefined;
    const call = guard?.type === 'call' && guard.args[2];
    if (!call || call.type !== 'call') return undefined;
    return print({ ...node, before: '', after: '' }) === expression(call, pattern.value, column.value) ? print(call) : undefined;
  });
}
