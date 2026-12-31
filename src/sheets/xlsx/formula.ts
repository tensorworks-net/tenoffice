// Formulas as files have them. Functions that came after Excel 2007 have a prefix there, and some of what people type is
// written as a function: the model has XLOOKUP(…), A1#, @A1:A9 and x, a file _xlfn.XLOOKUP(…), _xlfn.ANCHORARRAY(A1),
// _xlfn.SINGLE(A1:A9) and _xlpm.x. MS-XLSX 2.2.2 has the grammar.
import { entryOf } from '../../core/entries.ts';
import { FIRST_OF_2007, FIRST_TOOLPAK, functionByName } from '../biff/functions.ts';
import { isKnownFunction } from '../formula/functions/index.ts';
import { calcAddresses } from '../formula/odf-address.ts';
import { calcBeta } from '../formula/odf-beta.ts';
import { calcDates } from '../formula/odf-dates.ts';
import { calcWidths } from '../formula/odf-widths.ts';
import { original, readable } from '../formula/readable.ts';
import { tokenize, type Token } from '../formula/tokens.ts';
import type { Workbook } from '../model.ts';
import { parseArea } from '../refs.ts';
import { fullReference } from '../tables.ts';
import { excelCalendar, shortCalendar } from './calendar.ts';

const FUTURE = new Set(
  (
    'ACOT ACOTH AGGREGATE ARABIC BASE BETA.DIST BETA.INV BINOM.DIST BINOM.DIST.RANGE BINOM.INV BITAND BITLSHIFT BITOR BITRSHIFT BITXOR BYCOL BYROW CEILING.MATH ' +
    'CEILING.PRECISE CHISQ.DIST CHISQ.DIST.RT CHISQ.INV CHISQ.INV.RT CHISQ.TEST CHOOSECOLS CHOOSEROWS COMBINA CONCAT CONFIDENCE.NORM CONFIDENCE.T COPILOT COT COTH ' +
    'COVARIANCE.P COVARIANCE.S CSC CSCH DAYS DECIMAL DETECTLANGUAGE DROP ENCODEURL ERF.PRECISE ERFC.PRECISE EXPAND EXPON.DIST F.DIST F.DIST.RT F.INV F.INV.RT F.TEST ' +
    'FIELDVALUE FILTERXML FLOOR.MATH FLOOR.PRECISE FORECAST.ETS FORECAST.ETS.CONFINT FORECAST.ETS.SEASONALITY FORECAST.ETS.STAT FORECAST.LINEAR FORMULATEXT GAMMA ' +
    'GAMMA.DIST GAMMA.INV GAMMALN.PRECISE GAUSS GROUPBY HSTACK HYPGEOM.DIST IFNA IFS IMAGE IMCOSH IMCOT IMCSC IMCSCH IMSEC IMSECH IMSINH IMTAN ISFORMULA ' +
    'ISO.CEILING ISOMITTED ISOWEEKNUM LAMBDA LET LOGNORM.DIST LOGNORM.INV LONGTEXT MAKEARRAY MAP MAXIFS MINIFS MODE.MULT MODE.SNGL MUNIT NEGBINOM.DIST NORM.DIST NORM.INV ' +
    'NORM.S.DIST NORM.S.INV NUMBERVALUE PDURATION PERCENTILE.EXC PERCENTILE.INC PERCENTOF PERCENTRANK.EXC PERCENTRANK.INC PERMUTATIONA PHI PIVOTBY POISSON.DIST ' +
    'PQSOURCE PYTHON_STR PYTHON_TYPE PYTHON_TYPENAME QUARTILE.EXC QUARTILE.INC QUERYSTRING RANDARRAY RANK.AVG RANK.EQ REDUCE REGEXEXTRACT REGEXREPLACE REGEXTEST RRI SCAN SEC SECH SEQUENCE SHEET ' +
    'SHEETS SKEW.P SORTBY STDEV.P STDEV.S STOCKHISTORY SWITCH T.DIST T.DIST.2T T.DIST.RT T.INV T.INV.2T T.TEST TAKE TEXTAFTER TEXTBEFORE TEXTJOIN TEXTSPLIT TOCOL TOROW ' +
    'TRANSLATE TRIMRANGE UNICHAR UNICODE UNIQUE VALUETOTEXT ARRAYTOTEXT VAR.P VAR.S VSTACK WEBSERVICE WEIBULL.DIST WRAPCOLS WRAPROWS XLOOKUP XMATCH XOR Z.TEST'
  ).split(' '),
);
const WORKSHEET_ONLY = new Set(['FILTER', 'SORT', 'PY']); // these have two prefixes
FUTURE.delete('ISO.CEILING');              // known since 2007, though its siblings are not

const isLate = (name: string): boolean => FUTURE.has(name) || WORKSHEET_ONLY.has(name);
const LATE_CALL = new RegExp('\\b(?:' + [...FUTURE, ...WORKSHEET_ONLY].join('|').replaceAll('.', '\\.') + ')\\(', 'i');
const mayHaveLateCall = (formula: string): boolean => formula.includes('(') && LATE_CALL.test(formula);

const PREFIX = /^(?:_xlfn\.)?(?:_xlws\.|_xlpm\.|_xleta\.)?/i;
const OPTIONAL = /^\[([^[\]@#]+)\]$/;    // a parameter that can be left out: _xlop.y in files is seen as [y]
// A1:.A9, a range without what is empty at one of its ends or both, has these names, and TRIMRANGE for the same.
const TRIMS: Readonly<Record<string, string>> = {
  '_XLFN._TRO_LEADING': ',1,1)',
  '_XLFN._TRO_TRAILING': ',2,2)',
  '_XLFN._TRO_ALL': ',3,3)',
};

// A function that nobody here knows keeps its prefix, or it would be gone from the file for good.
function withoutPrefix({ type, text }: Token): string {
  if (type !== 'function' && type !== 'name') return text;
  if (type === 'name' && /^_xlop\./i.test(text)) return `[${text.slice(6)}]`;
  const name = text.replace(PREFIX, '');
  // Some XLSX files from Calc contain an Analysis service method in place of a
  // ToolPak function. Restrict the repair to calls with a known Excel equivalent.
  if (type === 'function' && name.toUpperCase() === 'ORG.OPENOFFICE.CONVERT') return 'CONVERT_OOO';
  const method = type === 'function' && /^com\.sun\.star\.sheet\.addin\.analysis\.get([a-z0-9]+)$/i.exec(name);
  if (method) {
    const info = functionByName(method[1]!.toUpperCase());
    if (info && info.number >= FIRST_TOOLPAK && info.number < FIRST_OF_2007) return info.name;
  }
  return /^_xlfn\.(?!_xl)/i.test(text) && !(type === 'function' && (isLate(name.toUpperCase()) || isKnownFunction(name)))
    ? text
    : name;
}

// From a file to the model.
export function readFormula(source: string, date1904 = false, fromExcel = false): string {
  const formula = source[0] === '=' ? source.slice(1) : source;
  if (!/_xl|ORG\.OPENOFFICE\.CONVERT|\.analysis\.get|^(?:IFERROR\()?DUMMYFUNCTION\(/i.test(formula)
      && !(fromExcel && mayHaveLateCall(formula))) return formula;
  const own = original(formula);
  if (own !== formula) return own;
  const tokens = tokenize(formula), out = tokens.map(withoutPrefix);
  tokens.forEach(({ type, text }, i) => {
    const name = type === 'function' ? text.toUpperCase() : '';
    // Excel always prefixes its new functions. In older workbooks Concat may be a
    // user's own function, which must not silently turn into Excel's CONCAT.
    if (fromExcel && name && isLate(name)) {
      out[i] = '_xludf.' + text;
      return;
    }
    if (name !== '_XLFN.ANCHORARRAY' && name !== '_XLFN.SINGLE' && !(Object.hasOwn(TRIMS, name))) return;
    const end = closing(tokens, i + 1);
    if (end < 0) return;
    if (Object.hasOwn(TRIMS, name)) {
      out[i] = 'TRIMRANGE';
      out[end] = entryOf(TRIMS, name)!;
      return;
    }
    // @ includes ranges and intersections, # applies only to the preceding operand.
    const spills = name === '_XLFN.ANCHORARRAY', last = (spills ? operandEnd : singledEnd)(tokens, i + 2);
    const isOne = last === end - 1 || (last >= 0 && last === end - 2 && tokens[last + 1]?.type === 'space');
    // A following range operator or spill would otherwise become part of the argument. An enclosing
    // ANCHORARRAY has already put its # where its closing parenthesis was.
    const space = tokens[end + 1]?.type === 'space', next = end + (space ? 2 : 1);
    const group = !spills && (out[next] === '#' || out[next] === ':' || (space && operandEnd(tokens, next) >= 0));
    out[i] = spills ? '' : group ? '(@' : '@';
    out[i + 1] = isOne ? '' : '(';
    out[end] = (isOne ? '' : ')') + (spills ? '#' : group ? ')' : '');
  });
  return shortCalendar(out.join(''), date1904);
}

// The same for one that Excel may not be able to read, which would keep it from opening the file: `onUnreadable` hears of it.
export const writeReadable = (
  formula: string, { onUnreadable, macros = false, ...place }: FormulaPlace & {
    readonly onUnreadable?: (formula: string) => void;
    readonly macros?: boolean | undefined; // whether it may have functions of macro sheets
  } = {},
): string => {
  const source = place.fromOdf ? calcBeta(calcDates(calcWidths(calcAddresses(formula)), place.date1904)) : formula;
  const converted = macros || place.customCalendar || place.binary || (place.date1904 === undefined && !place.fromOdf)
    ? source : excelCalendar(source, place.date1904);
  return writeFormula(readable(converted, onUnreadable, macros), place);
};

export interface FormulaPlace {
  readonly fromOdf?: boolean;
  readonly customCalendar?: boolean;
  readonly date1904?: boolean;
  readonly table?: string | undefined;     // the one that the formula's cell is in, for [@Column]
  readonly tables?: ReadonlySet<string> | undefined; // see `tableNames`
  readonly binary?: boolean;               // BIFF can retain the address after a deleted sheet
}

// The names of all tables, in capitals.
export const tableNames = ({ sheets }: Pick<Workbook, 'sheets'>): ReadonlySet<string> =>
  new Set(sheets.flatMap(({ tables = [] }) => tables.map(({ name }) => name.toUpperCase())));

// Words that may be the name of a table with nothing behind it.
const ALONE = /[\p{L}_\\][\p{L}\p{N}_.\\]*(?![\p{L}\p{N}_.\\[(!'])/gu;

// From the model to a file.
export function writeFormula(formula: string, { table, tables, binary }: FormulaPlace = {}): string {
  const isTable = (name: string): boolean => tables !== undefined && tables.has(name.toUpperCase());
  if (!/[#@[]/.test(formula) && !(tables?.size && formula.match(ALONE)?.some(isTable)) && !mayHaveLateCall(formula))
    return formula;
  const tokens = tokenize(formula);
  const parameters = parametersOf(tokens), passed = passedFunctions(tokens);
  const out = tokens.map(({ type, text }, i) => {
    if (type === 'function') {
      const name = text.toUpperCase();
      return parameters.has(name)
        ? `_xlpm.${text}`
        : FUTURE.has(name)
          ? `_xlfn.${name}`
          : WORKSHEET_ONLY.has(name)
            ? `_xlfn._xlws.${name}`
            : text;
    }
    // A table's name alone is said with brackets: Excel shows #NAME? for ROWS(Sales) in a file.
    if (type === 'name')
      return parameters.has(text.toUpperCase()) ? `_xlpm.${text}` : passed.has(i) ? `_xleta.${text.toUpperCase()}`
        : isTable(text) ? `${text}[]` : text;
    // Excel stores a deleted sheet's former address in BIFF's 3D tokens.
    // In SpreadsheetML it writes only #REF!, even for a range.
    if (type === 'error') return !binary && /^#REF!/i.test(text) ? '#REF!' : text;
    if (type !== 'table') return text;
    if (parseArea(text.slice(0, text.indexOf('[')))) return '#REF!'; // no table can have the name of a cell, and Excel does not open a file with this
    const optional = OPTIONAL.exec(text)?.[1];
    return optional !== undefined && parameters.has(optional.toUpperCase()) ? `_xlop.${optional}` : fullReference(text, table);
  });
  tokens.forEach(({ text, type }, i) => {
    if (type !== 'operator') return;
    if (text === '#') {
      const start = operandStart(tokens, i);
      out[start] = `_xlfn.ANCHORARRAY(${out[start]}`;
      out[i] = `)${out[i]!.slice(1)}`;     // behind it there may be the end of an @ already
    } else if (text === '@') {
      let next = i + 1;
      while (tokens[next]?.type === 'space') next++;
      const end = singledEnd(tokens, next);
      if (end < next) return;
      out[i] = '_xlfn.SINGLE(';
      out[end] += ')';
    }
  });
  return out.join('');
}

// Excel intersects a range inside these calls with the formula's row or column
// unless the enclosing expression is entered as an array. Calc uses the whole
// range, even when the single result has no matrix span in the ODS.
export function needsArrayEntry(formula: string): boolean {
  // The text and blank checks in a translated GCD/LCM visit every cell.
  if (formula.includes('LET(_twFactor,')) return true;
  if (!/^\s*(SUMPRODUCT|TEXTJOIN|CONCAT)\s*\(/i.test(formula) || !/\b(IF(ERROR|NA)?|TRANSPOSE)\s*\(/i.test(formula)) return false;
  const tokens = tokenize(formula.trim());
  if (closing(tokens, 1) !== tokens.length - 1) return false;
  const product = tokens[0]!.text.toUpperCase() === 'SUMPRODUCT';
  for (let i = 2; i < tokens.length - 1; i++) {
    if (tokens[i]!.type !== '(') continue;
    const end = closing(tokens, i), call = tokens[i - 1]!.text.toUpperCase();
    if (end < 0) return false;
    if (call === 'TRANSPOSE' || (product && ['IF', 'IFERROR', 'IFNA'].includes(call))) {
      for (let j = i + 1; j < end; j++) {
        const { type, text } = tokens[j]!;
        if (type === 'name' || (type === 'area' && text.includes(':'))) return true;
      }
    }
    i = end;
  }
  return false;
}

// The bracket that closes the one at an index, or -1.
function closing(tokens: readonly Token[], open: number): number {
  for (let i = open, depth = 0; i < tokens.length; i++) {
    const { type } = tokens[i]!;
    if (type === '(' || type === '{') depth++;
    else if ((type === ')' || type === '}') && --depth === 0) return i;
  }
  return -1;
}

// Where an operand ends that begins at an index: a place, a name, a call, something in brackets.
function operandEnd(tokens: readonly Token[], start: number): number {
  const type = tokens[start]?.type;
  if (type === 'function') return closing(tokens, start + 1);
  if (type === '(') return closing(tokens, start);
  return type === 'area' || type === 'name' || type === 'table' || type === 'error' ? start : -1;
}
// And where all of it ends that an @ before it is for: @A1:INDEX(…), @A1#, @A1:B9 B2:C3, @-A1.
function singledEnd(tokens: readonly Token[], start: number): number {
  const behindSpace = (at: number): number => (tokens[at]?.type === 'space' ? at + 1 : at);
  while (tokens[start]?.type === 'operator' && /^[-+@]$/.test(tokens[start]!.text)) start = behindSpace(start + 1);
  const type = tokens[start]?.type;
  if (type === '{') return closing(tokens, start);
  if (type === 'number' || type === 'text' || type === 'logical') return start;
  let end = operandEnd(tokens, start);
  while (end >= 0) {
    const next = behindSpace(end + 1), operator = tokens[next]?.type === 'operator' ? tokens[next]!.text : '';
    const further = operator === '#' ? next : operandEnd(tokens, operator === ':' ? behindSpace(next + 1) : next);
    if (further < 0) break;
    end = further;
  }
  return end;
}

// Where the operand begins that ends right before an index.
function operandStart(tokens: readonly Token[], end: number): number {
  let i = tokens[end - 1]?.type === 'space' ? end - 2 : end - 1;
  if (tokens[i]?.type !== ')') return Math.max(i, 0);
  for (let depth = 0; i >= 0; i--) {
    if (tokens[i]!.type === ')') depth++;
    else if (tokens[i]!.type === '(' && --depth === 0) break;
  }
  return Math.max(0, tokens[i - 1]?.type === 'function' ? i - 1 : i);
}

interface Call {
  readonly name: string;                   // in capitals; empty for mere brackets
  readonly from: Call | undefined;         // the call that it is an argument of
  readonly place: number;                  // which one
  argument: number;                        // the one that is being read
}

// The names in a formula: where they are, in which call, and the type of what follows.
function* namesIn(
  tokens: readonly Token[],
): Generator<{
  readonly at: number;
  readonly name: string;
  readonly call: Call | undefined;
  readonly next: Token['type'] | undefined;
}> {
  let call: Call | undefined;
  for (const [at, { type, text }] of tokens.entries()) {
    if (type === '(' || type === '{')
      call = {
        name: tokens[at - 1]?.type === 'function' ? tokens[at - 1]!.text.toUpperCase() : '',
        from: call,
        place: call?.argument ?? 0,
        argument: 0,
      };
    else if (type === ')' || type === '}') call = call?.from;
    else if (type === ',' && call) call.argument++;
    else if (type === 'name' || (type === 'table' && call?.name === 'LAMBDA' && OPTIONAL.test(text))) {
      yield {
        at,
        name: text.replace(OPTIONAL, '$1').toUpperCase(),
        call,
        next: tokens.slice(at + 1).find((token) => token.type !== 'space')?.type,
      };
    }
  }
}

// What LET and LAMBDA declare: every other argument of the one, and all but the last of the other.
function parametersOf(tokens: readonly Token[]): ReadonlySet<string> {
  const found = new Set<string>();
  for (const { name, call, next } of namesIn(tokens))
    if (next === ',' && (call?.name === 'LAMBDA' || (call?.name === 'LET' && call.argument % 2 === 0))) found.add(name);
  return found;
}

// Functions that are handed to others by their name, as in BYROW(A1:C9,SUM). Only where a function is wanted, for a name
// such as Rate may well be that of a range: the last argument of some, and a certain one of others, which take several in
// an HSTACK.
const TAKE_LAST = new Set(['BYROW', 'BYCOL', 'MAP', 'REDUCE', 'SCAN', 'MAKEARRAY']);
const TAKE_AT: Readonly<Record<string, number>> = { GROUPBY: 2, PIVOTBY: 3 };

function passedFunctions(tokens: readonly Token[]): ReadonlySet<number> {
  const found = new Set<number>();
  for (const { at, name, call, next } of namesIn(tokens)) {
    if (!call || !isKnownFunction(name)) continue;
    const isStacked = call.from !== undefined && /^[HV]STACK$/.test(call.name) && entryOf(TAKE_AT, call.from.name) === call.place;
    if (
      isStacked ||
      entryOf(TAKE_AT, call.name) === call.argument ||
      (TAKE_LAST.has(call.name) && call.argument > 0 && next === ')')
    )
      found.add(at);
  }
  return found;
}
