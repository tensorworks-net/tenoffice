// Formulas as files have them. Functions that came after Excel 2007 have a prefix there, and some of what people type is
// written as a function: the model has XLOOKUP(…), A1#, @A1:A9 and x, a file _xlfn.XLOOKUP(…), _xlfn.ANCHORARRAY(A1),
// _xlfn.SINGLE(A1:A9) and _xlpm.x. MS-XLSX 2.2.2 has the grammar.
import { tokenize, type Token } from '../formula/tokens.ts';

const FUTURE = new Set((
  'ACOT ACOTH AGGREGATE ARABIC BASE BETA.DIST BETA.INV BINOM.DIST BINOM.DIST.RANGE BINOM.INV BITAND BITLSHIFT BITOR BITRSHIFT BITXOR BYCOL BYROW CEILING.MATH '
  + 'CEILING.PRECISE CHISQ.DIST CHISQ.DIST.RT CHISQ.INV CHISQ.INV.RT CHISQ.TEST CHOOSECOLS CHOOSEROWS COMBINA CONCAT CONFIDENCE.NORM CONFIDENCE.T COT COTH '
  + 'COVARIANCE.P COVARIANCE.S CSC CSCH DAYS DECIMAL DETECTLANGUAGE DROP ERF.PRECISE ERFC.PRECISE EXPAND EXPON.DIST F.DIST F.DIST.RT F.INV F.INV.RT F.TEST '
  + 'FIELDVALUE FILTERXML FLOOR.MATH FLOOR.PRECISE FORECAST.ETS FORECAST.ETS.CONFINT FORECAST.ETS.SEASONALITY FORECAST.ETS.STAT FORECAST.LINEAR FORMULATEXT GAMMA '
  + 'GAMMA.DIST GAMMA.INV GAMMALN.PRECISE GAUSS GROUPBY HSTACK HYPGEOM.DIST IFNA IFS IMAGE IMCOSH IMCOT IMCSC IMCSCH IMSEC IMSECH IMSINH IMTAN ISFORMULA '
  + 'ISO.CEILING ISOMITTED ISOWEEKNUM LAMBDA LET LOGNORM.DIST LOGNORM.INV MAKEARRAY MAP MAXIFS MINIFS MODE.MULT MODE.SNGL MUNIT NEGBINOM.DIST NORM.DIST NORM.INV '
  + 'NORM.S.DIST NORM.S.INV NUMBERVALUE PDURATION PERCENTILE.EXC PERCENTILE.INC PERCENTOF PERCENTRANK.EXC PERCENTRANK.INC PERMUTATIONA PHI PIVOTBY POISSON.DIST '
  + 'PQSOURCE PYTHON QUARTILE.EXC QUARTILE.INC QUERYSTRING RANDARRAY RANK.AVG RANK.EQ REDUCE REGEXEXTRACT REGEXREPLACE REGEXTEST RRI SCAN SEC SECH SEQUENCE SHEET '
  + 'SHEETS SKEW.P SORTBY STDEV.P STDEV.S SWITCH T.DIST T.DIST.2T T.DIST.RT T.INV T.INV.2T T.TEST TAKE TEXTAFTER TEXTBEFORE TEXTJOIN TEXTSPLIT TOCOL TOROW '
  + 'TRANSLATE TRIMRANGE UNICHAR UNICODE UNIQUE VALUETOTEXT ARRAYTOTEXT VAR.P VAR.S VSTACK WEBSERVICE WEIBULL.DIST WRAPCOLS WRAPROWS XLOOKUP XMATCH XOR Z.TEST'
).split(' '));
const WORKSHEET_ONLY = new Set(['FILTER', 'SORT', 'PY']); // these have two prefixes
FUTURE.delete('ISO.CEILING');              // known since 2007, though its siblings are not

const isLate = (name: string): boolean => FUTURE.has(name) || WORKSHEET_ONLY.has(name);

const PREFIX = /^(?:_xlfn\.)?(?:_xlws\.|_xlpm\.|_xleta\.|_xludf\.)?/i;

// From a file to the model.
export function readFormula(source: string): string {
  const formula = source[0] === '=' ? source.slice(1) : source;
  if (!/_xl/i.test(formula)) return formula;
  const tokens = tokenize(formula), out = tokens.map(({ type, text }) => (type === 'function' || type === 'name' ? text.replace(PREFIX, '') : text));
  tokens.forEach(({ type, text }, i) => {
    const name = type === 'function' ? text.toUpperCase() : '';
    if (name !== '_XLFN.ANCHORARRAY' && name !== '_XLFN.SINGLE') return;
    const end = closing(tokens, i + 1);
    if (end < 0) return;
    // What was the argument gets the operator, and brackets if it is more than one thing.
    const isOne = isOperand(tokens, i + 2, end), spills = name === '_XLFN.ANCHORARRAY';
    out[i] = spills ? '' : '@';
    out[i + 1] = isOne ? '' : '(';
    out[end] = (isOne ? '' : ')') + (spills ? '#' : '');
  });
  return out.join('');
}

// From the model to a file. `table` is the one the formula's cell is in, for [@Column].
export function writeFormula(formula: string, table?: string): string {
  if (!/[#@[]/.test(formula) && !(formula.match(/[A-Z][A-Z\d.]*(?=\()/gi) ?? []).some((name) => isLate(name.toUpperCase()))) return formula;
  const tokens = tokenize(formula);
  const parameters = parametersOf(tokens);
  const out = tokens.map(({ type, text }) => {
    if (type === 'function') {
      const name = text.toUpperCase();
      return parameters.has(name) ? `_xlpm.${text}` : FUTURE.has(name) ? `_xlfn.${name}` : WORKSHEET_ONLY.has(name) ? `_xlfn._xlws.${name}` : text;
    }
    if (type === 'name' && parameters.has(text.toUpperCase())) return `_xlpm.${text}`;
    return type === 'table' ? writeTableReference(text, table) : text;
  });
  tokens.forEach(({ text, type }, i) => {
    if (type !== 'operator') return;
    if (text === '#') {
      const start = operandStart(tokens, i);
      out[start] = `_xlfn.ANCHORARRAY(${out[start]}`;
      out[i] = ')';
    } else if (text === '@') {
      let next = i + 1;
      while (tokens[next]?.type === 'space') next++;
      const end = operandEnd(tokens, next);
      if (end < next) return;
      out[i] = '_xlfn.SINGLE(';
      out[end] += ')';
    }
  });
  return out.join('');
}

// The bracket that closes the one at an index, or -1.
function closing(tokens: readonly Token[], open: number): number {
  for (let i = open, depth = 0; i < tokens.length; i++) {
    if (tokens[i]!.type === '(') depth++;
    else if (tokens[i]!.type === ')' && --depth === 0) return i;
  }
  return -1;
}

// Where an operand ends that begins at an index: a place, a name, a call, something in brackets.
function operandEnd(tokens: readonly Token[], start: number): number {
  const type = tokens[start]?.type;
  if (type === 'function') return closing(tokens, start + 1);
  if (type === '(') return closing(tokens, start);
  return type === 'area' || type === 'name' || type === 'table' ? start : -1;
}
const isOperand = (tokens: readonly Token[], start: number, end: number): boolean => start < end && operandEnd(tokens, start) === end - 1;

// Where the operand begins that ends right before an index.
function operandStart(tokens: readonly Token[], end: number): number {
  let i = end - 1;
  if (tokens[i]?.type !== ')') return Math.max(i, 0);
  for (let depth = 0; i >= 0; i--) {
    if (tokens[i]!.type === ')') depth++;
    else if (tokens[i]!.type === '(' && --depth === 0) break;
  }
  return Math.max(0, tokens[i - 1]?.type === 'function' ? i - 1 : i);
}

// The names that LET and LAMBDA declare: every other argument of the one, and all but the last of the other.
function parametersOf(tokens: readonly Token[]): ReadonlySet<string> {
  const found = new Set<string>();
  const calls: { readonly name: string; argument: number }[] = [];
  tokens.forEach(({ type }, i) => {
    if (type === '(' || type === '{') calls.push({ name: tokens[i - 1]?.type === 'function' ? tokens[i - 1]!.text.toUpperCase() : '', argument: 0 });
    else if (type === ')' || type === '}') calls.pop();
    else if (type === ',' && calls.length) calls.at(-1)!.argument++;
    else if (type === 'name') {
      const call = calls.at(-1), next = tokens.slice(i + 1).find((token) => token.type !== 'space');
      if (next?.type === ',' && (call?.name === 'LAMBDA' || (call?.name === 'LET' && call.argument % 2 === 0))) found.add(tokens[i]!.text.toUpperCase());
    }
  });
  return found;
}

// '[@Price]' and 'Sales[@Price]' are how people see Sales[[#This Row],[Price]].
function writeTableReference(text: string, table: string | undefined): string {
  const open = text.indexOf('['), name = text.slice(0, open) || table || '', inner = text.slice(open + 1, -1);
  if (!inner.startsWith('@')) return text;
  const column = inner.slice(1).trim();
  if (!column) return `${name}[#This Row]`;
  return `${name}[[#This Row],${column[0] === '[' ? column : `[${column}]`}]`;
}
