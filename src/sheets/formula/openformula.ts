// Formulas as OpenDocument files write them (OpenFormula): 'of:=SUM([.A1:.B2];[$Data.C3])'. Its parts are turned into those of
// Excel's grammar and back, so there is one parser and one tree.
//
// The differences: places are in brackets, with a dot before the cell; arguments are separated by ;, the values of an
// array by ; and its rows by |; both of two places is ~, what they share is !. Functions that are not in the standard have
// the name of who made them in front.
import { entryOf } from '../../core/entries.ts';
import type { DefinedName, Workbook } from '../model.ts';
import type { CellRange } from '../grid.ts';
import { areaName, parseArea, parseRange, prefixName, rangeName, sameName, type SheetPrefix } from '../refs.ts';
import type { Node, TableNode } from './ast.ts';
import { spacedTime } from './input.ts';
import { calcAddresses, indirectAddress } from './odf-address.ts';
import { calcRanges } from './odf-ranges.ts';
import { calcWidths } from './odf-widths.ts';
import { FormulaError, parseTokens, tryParse } from './parse.ts';
import { constantText, print, printChain } from './print.ts';
import { tableArea } from './table-area.ts';
import type { Token, TokenType } from './tokens.ts';

const PARTS = /(?<space>\s+)|(?<text>"(?:[^"]|"")*")|\[(?<place>(?:'[^']*'|[^\]']){0,1000})\]|(?<number>(?:\d+\.?\d*|\.\d+)(?:[Ee][+-]?\d+)?)|(?<error>#(?:NULL!|DIV\/0!|VALUE!|REF!|NAME\?|NUM!|N\/A)|Err:\d+)|(?<sheet>\$(?:'(?:[^']|''){0,255}'|[\p{L}_][\p{L}\p{N}_]{0,255})|'(?:[^']|''){0,255}')\.(?:\$\$)?(?<local>[\p{L}_][\p{L}\p{N}_.]*)|\$\$(?<quoted>'(?:[^']|'')*'|[\p{L}_][\p{L}\p{N}_.]*)|(?<label>'(?:[^']|'')*')|(?<function>[\p{L}_\\][\p{L}\p{M}\p{N}_.\\]*)\s*(?=\()|(?<name>[\p{L}_\\][\p{L}\p{M}\p{N}_.\\?]*)|(?<operator><=|>=|<>|[-+*/^&=<>%:])|(?<bracket>[(){}])|(?<separator>[;|~!])|(?<other>.)/gsu;

const PARAMETER = /^_xlpm\./i;            // what LET and LAMBDA name, as Excel and LibreOffice mark it in files
const OPTIONAL = /^_xlop\./i;             // a LAMBDA argument that can be omitted, shown as [x]

// Calc permits a completely empty argument list here. Excel requires at least
// one argument, so supply the value that gives Calc's result (tdf#170565).
const EMPTY_CALL: Readonly<Record<string, string>> = {
  SUM: '0', MIN: '#VALUE!', MAX: '#VALUE!', AVERAGE: '#DIV/0!', COUNT: '""', PRODUCT: '0',
};

// The functions that have another name in the standard, or come from an add-in of long ago.
const NAMES: Readonly<Record<string, string>> = {
  JIS: 'DBCS', 'ORG.OPENOFFICE.CONVERT': 'CONVERT_OOO',
  'COM.MICROSOFT.CEILING': 'CEILING', CEILING: 'CEILING.MATH', 'COM.MICROSOFT.FLOOR': 'FLOOR', FLOOR: 'FLOOR.MATH', 'LEGACY.CHIDIST': 'CHIDIST', 'LEGACY.CHIINV': 'CHIINV',
  'LEGACY.CHITEST': 'CHITEST', 'LEGACY.FDIST': 'FDIST', 'LEGACY.FINV': 'FINV', 'LEGACY.NORMSDIST': 'NORMSDIST', 'LEGACY.NORMSINV': 'NORMSINV', 'LEGACY.TDIST': 'TDIST',
  'COM.SUN.STAR.SHEET.ADDIN.DATEFUNCTIONS.GETDIFFWEEKS': 'WEEKS', 'COM.SUN.STAR.SHEET.ADDIN.DATEFUNCTIONS.GETDIFFMONTHS': 'MONTHS',
  'COM.SUN.STAR.SHEET.ADDIN.DATEFUNCTIONS.GETDIFFYEARS': 'YEARS', 'COM.SUN.STAR.SHEET.ADDIN.DATEFUNCTIONS.GETISLEAPYEAR': 'ISLEAPYEAR',
  'COM.SUN.STAR.SHEET.ADDIN.DATEFUNCTIONS.GETDAYSINMONTH': 'DAYSINMONTH', 'COM.SUN.STAR.SHEET.ADDIN.DATEFUNCTIONS.GETDAYSINYEAR': 'DAYSINYEAR',
  'COM.SUN.STAR.SHEET.ADDIN.DATEFUNCTIONS.GETWEEKSINYEAR': 'WEEKSINYEAR', 'COM.SUN.STAR.SHEET.ADDIN.DATEFUNCTIONS.GETROT13': 'ROT13',
  'COM.SUN.STAR.SHEET.ADDIN.PRICINGFUNCTIONS.GETOPTBARRIER': 'OPT_BARRIER', 'COM.SUN.STAR.SHEET.ADDIN.PRICINGFUNCTIONS.GETOPTTOUCH': 'OPT_TOUCH',
  'COM.SUN.STAR.SHEET.ADDIN.PRICINGFUNCTIONS.GETOPTPROBHIT': 'OPT_PROB_HIT', 'COM.SUN.STAR.SHEET.ADDIN.PRICINGFUNCTIONS.GETOPTPROBINMONEY': 'OPT_PROB_INMONEY',
};
const NAMES_BACK = new Map(Object.entries(NAMES).map(([theirs, ours]) => [ours, theirs]));
// Excel's newer names for what the standard has too. LibreOffice writes COM.MICROSOFT.STDEV.S and the like, which Excel does not know.
const NEWER: Readonly<Record<string, string>> = {
  'BETA.INV': 'BETAINV', 'BINOM.DIST': 'BINOMDIST', 'BINOM.INV': 'CRITBINOM', 'CHISQ.DIST': 'CHISQDIST', 'CHISQ.DIST.RT': 'LEGACY.CHIDIST', 'CHISQ.INV': 'CHISQINV',
  'CHISQ.INV.RT': 'LEGACY.CHIINV', 'CHISQ.TEST': 'LEGACY.CHITEST', 'CONFIDENCE.NORM': 'CONFIDENCE', 'COVARIANCE.P': 'COVAR', 'ERFC.PRECISE': 'ERFC', 'EXPON.DIST': 'EXPONDIST',
  'F.DIST': 'FDIST', 'F.DIST.RT': 'LEGACY.FDIST', 'F.INV': 'FINV', 'F.INV.RT': 'LEGACY.FINV', 'FORECAST.LINEAR': 'FORECAST', 'GAMMA.DIST': 'GAMMADIST', 'GAMMA.INV': 'GAMMAINV',
  'GAMMALN.PRECISE': 'GAMMALN', 'HYPGEOM.DIST': 'HYPGEOMDIST', 'LOGNORM.DIST': 'LOGNORMDIST', 'LOGNORM.INV': 'LOGINV', 'MODE.SNGL': 'MODE', 'NORM.DIST': 'NORMDIST',
  'NORM.INV': 'NORMINV', 'NORM.S.INV': 'LEGACY.NORMSINV', 'PERCENTILE.INC': 'PERCENTILE', 'PERCENTRANK.INC': 'PERCENTRANK', 'POISSON.DIST': 'POISSON', 'QUARTILE.INC': 'QUARTILE',
  'RANK.EQ': 'RANK', 'SKEW.P': 'SKEWP', 'STDEV.P': 'STDEVP', 'STDEV.S': 'STDEV', 'T.INV.2T': 'TINV', 'VAR.P': 'VARP', 'VAR.S': 'VAR', 'WEIBULL.DIST': 'WEIBULL', 'Z.TEST': 'ZTEST',
};
// Of those, the ones that Excel has under no older name.
const ONLY_NEWER: Readonly<Record<string, string>> = { CHISQINV: 'CHISQ.INV', FDIST: 'F.DIST', FINV: 'F.INV', SKEWP: 'SKEW.P' };
const OF_LIBREOFFICE = new Set(('CURRENT DAYSINMONTH DAYSINYEAR EASTERSUNDAY ERRORTYPE ISLEAPYEAR MONTHS ROT13 STYLE WEEKS WEEKSINYEAR YEARS DDE OPT_BARRIER OPT_TOUCH OPT_PROB_HIT '
  + 'OPT_PROB_INMONEY FOURIER RAWSUBTRACT ROUNDSIG REGEX COLOR WEEKNUM_OOO WEEKNUM_EXCEL2003 NETWORKDAYS_EXCEL2003 RAND.NV RANDBETWEEN.NV FORECAST.ETS.ADD FORECAST.ETS.MULT FORECAST.ETS.PI.ADD '
  + 'FORECAST.ETS.PI.MULT FORECAST.ETS.STAT.ADD FORECAST.ETS.STAT.MULT').split(' '));
// Those Excel got later and the standard does not have.
const OF_MICROSOFT = new Set(('AGGREGATE ANCHORARRAY ARRAYTOTEXT BYCOL BYROW CHOOSECOLS CHOOSEROWS CEILING.PRECISE CONCAT CONFIDENCE.T COVARIANCE.S DROP ENCODEURL ERF.PRECISE EXPAND F.TEST FILTER '
  + 'FILTERXML FORECAST.ETS FORECAST.ETS.CONFINT FORECAST.ETS.SEASONALITY FORECAST.ETS.STAT FLOOR.PRECISE GROUPBY HSTACK IFS IMAGE ISO.CEILING ISOMITTED LAMBDA LET MAKEARRAY MAP MAXIFS '
  + 'MINIFS MODE.MULT NEGBINOM.DIST NETWORKDAYS.INTL NORM.S.DIST PERCENTILE.EXC PERCENTOF PERCENTRANK.EXC PIVOTBY QUARTILE.EXC RANDARRAY RANK.AVG REDUCE REGEXEXTRACT '
  + 'REGEXREPLACE REGEXTEST SCAN SEQUENCE SINGLE SORT SORTBY SWITCH T.DIST T.DIST.2T T.DIST.RT T.INV T.TEST TAKE TEXTAFTER TEXTBEFORE TEXTJOIN TEXTSPLIT TOCOL TOROW '
  + 'TRIMRANGE UNIQUE VALUETOTEXT VSTACK WEBSERVICE WORKDAY.INTL WRAPCOLS WRAPROWS XLOOKUP XMATCH').split(' '));

function functionName(name: string): string {
  return entryOf(NAMES, name.toUpperCase()) ?? entryOf(ONLY_NEWER, name.toUpperCase()) ?? name.replace(/^(?:COM\.MICROSOFT|ORG\.LIBREOFFICE|ORG\.OPENOFFICE|COM\.SUN\.STAR\.SHEET\.ADDIN\.ANALYSIS\.GET|COM\.SUN\.STAR\.SHEET\.ADDIN\.\w+\.GET)\.?/i, '')
    .replace(/^(?:_XLFN\.|_XLWS\.|_XLPM\.)+/i, '');
}
function openName(name: string): string {
  const upper = name.toUpperCase(), back = NAMES_BACK.get(upper) ?? entryOf(NEWER, upper);
  if (back) return back;
  if (OF_LIBREOFFICE.has(upper)) return `ORG.LIBREOFFICE.${upper}`;
  return OF_MICROSOFT.has(upper) ? `COM.MICROSOFT.${upper}` : name;
}

export function parseOpenFormula(source: string): Node {
  return parseTokens(withArguments(withOperators(tokenizeOpenFormula(source))));
}

// The formula in Excel's grammar. What cannot be read is given back as it is.
export function fromOpenFormula(source: string, nameOf?: (name: string) => string): string {
  if (/^msoxl:/i.test(source)) return source.replace(/^msoxl:=?/i, '');
  const formula = withArguments(withOperators(tokenizeOpenFormula(source))).map(({ type, text }, i, tokens) => {
    // A bare name can look like a cell address. Preserve the distinction from
    // a bracketed cell or a range (Calc also accepts NUM1:NUM2 without brackets).
    if (type !== 'name' || !nameOf || tokens[i - 1]?.text === ':' || tokens[i + 1]?.text === ':') return text;
    return nameOf(text);
  }).join('');
  return calcWidths(calcRanges(calcAddresses(formula)));
}

// Some old functions have other arguments in the standard. Those that are not the usual ones make them Excel's newer functions.
type Tokens = readonly Token[];
const isWord = (tokens: Tokens, word: string): boolean => tokens.map(({ text }) => text.trim()).join('').toUpperCase().replace('()', '') === word;
// Calc counts a comparison as 0 or 1 even when it is a separate argument. Make that explicit for Excel.
// A single blank in a range of one is 0 there only after N. Never coerce an ordinary range of text to numbers.
function productTerm(arg: Tokens): Tokens {
  const at = arg[0]?.at ?? 0;
  if (!arg.some(({ type }) => type !== 'space')) return [{ type: 'number', text: '0', at }];
  if (!arg.some(({ type, text }) => type === 'area' || type === 'logical' || /^[<>=]|^(?:true|false)$/i.test(text))) return arg;
  let node: Node;
  try {
    node = parseTokens(arg);
  } catch (problem) {
    if (problem instanceof FormulaError) return arg;
    throw problem;
  }
  while (node.type === 'parentheses') node = node.inner;
  const comparison = node.type === 'binary' && /^[<>=]/.test(node.operator);
  const logical = node.type === 'logical' || (node.type === 'call' && /^(?:true|false)$/i.test(node.name ?? ''));
  const cell = node.type === 'area' && !node.sheet?.last && (!node.to || (node.from.row === node.to.row && node.from.column === node.to.column));
  const array = node.type === 'array' && node.rows.some((row) => row.some((value) => typeof value === 'boolean'));
  if (!comparison && !logical && !cell && !array) return arg;
  const minus: Token = { type: 'operator', text: '-', at };
  const start: Token[] = cell || array ? [{ type: 'function', text: 'N', at }] : [minus, minus];
  return [...start, { type: '(', text: '(', at }, ...arg, { type: ')', text: ')', at }];
}

// Excel's TIMEVALUE and VALUE expect a space before AM or PM. Preserve the text in unrelated arguments.
function clock(name: string, args: readonly Tokens[]): [string, Tokens[]] | undefined {
  if (args.length !== 1) return undefined;
  const arg = args[0]!, [literal, next] = arg.filter(({ type }) => type !== 'space');
  if (literal?.type !== 'text' || next) return undefined;
  const text = '"' + spacedTime(literal.text.slice(1, -1)) + '"';
  if (text === literal.text) return undefined;
  return [name, [arg.map((token) => token === literal ? { ...literal, text } : token)]];
}

// An explicit zero in Calc counts whole records, just as an omitted field does.
// A reference to a zero is still a reference to an invalid column.
function countRows(name: string, args: readonly Tokens[]): [string, Tokens[]] | undefined {
  if (args.length !== 3) return undefined;
  const field = args[1]!.filter(({ type }) => type !== 'space');
  if (field[0]?.text === '+' || field[0]?.text === '-') field.shift();
  if (field.length !== 1 || field[0]?.type !== 'number' || Number(field[0].text) !== 0) return undefined;
  return [name, [args[0]!, [], args[2]!]];
}

const REWRITTEN: Readonly<Record<string, (args: readonly Tokens[]) => readonly [name: string, args: readonly Tokens[]] | undefined>> = {
  DCOUNT: (args) => countRows('DCOUNT', args),
  DCOUNTA: (args) => countRows('DCOUNTA', args),
  TIMEVALUE: (args) => clock('TIMEVALUE', args),
  VALUE: (args) => clock('VALUE', args),
  SUMPRODUCT: (args) => {
    if (args.length === 1 && !args[0]!.some(({ type }) => type !== 'space')) return undefined;
    const terms = args.map(productTerm);
    return terms.some((term, i) => term !== args[i]) ? ['SUMPRODUCT', terms] : undefined;
  },
  INDIRECT: (args) => {
    // Both programs accept Sheet!A1, also when the cell is supplied at run time by ADDRESS (tdf#141914).
    const [first, mode] = args;
    if (!first || (mode && !isWord(mode, 'TRUE') && !isWord(mode, '1'))) return undefined;
    const [literal, next, cell] = first.filter(({ type }) => type !== 'space');
    if (literal?.type !== 'text') return undefined;
    const source = literal.text.slice(1, -1).replaceAll('""', '"');
    const prefix = next?.text === '&' && source.endsWith('.') && cell?.type === 'function' && cell.text.toUpperCase() === 'ADDRESS';
    if (next && !prefix) return undefined;
    const address = indirectAddress(prefix ? source + 'A1' : source);
    if (!address) return undefined;
    const text = '"' + (prefix ? address.slice(0, -2) : address).replaceAll('"', '""') + '"';
    return ['INDIRECT', [first.map((token) => token === literal ? { ...token, text } : token), ...args.slice(1)]];
  },
  LOGNORMDIST: (args) => (args.length !== 4 ? undefined : isWord(args[3]!, 'TRUE') ? ['LOGNORMDIST', args.slice(0, 3)] : ['LOGNORM.DIST', args]),
  HYPGEOMDIST: (args) => (args.length !== 5 ? undefined : isWord(args[4]!, 'FALSE') ? ['HYPGEOMDIST', args.slice(0, 4)] : ['HYPGEOM.DIST', args]),
  BETADIST: (args) => (args.length === 6 ? ['BETA.DIST', [0, 1, 2, 5, 3, 4].map((i) => args[i]!)] : undefined),
  CHISQDIST: (args) => (args.length === 3 ? ['CHISQ.DIST', args] : undefined),
};
// Rewrite innermost calls first, walking the input once even for a long sum of INDIRECT calls.
function withArguments(tokens: Tokens): Tokens {
  const first = tokens.findIndex(({ type, text }) => type === 'function' && entryOf(REWRITTEN, text.toUpperCase()));
  if (first < 0) return tokens;
  const out = tokens.slice(0, first), calls: { at: number; depth: number }[] = [];
  let depth = 0;
  for (let i = first; i < tokens.length; i++) {
    const token = tokens[i]!;
    if (token.type === 'function' && entryOf(REWRITTEN, token.text.toUpperCase())) calls.push({ at: out.length, depth });
    else if (token.type === '(') depth++;
    else if (token.type === ')' && --depth === calls.at(-1)?.depth) {
      const { at } = calls.pop()!, call = out[at]!;
      const changed = entryOf(REWRITTEN, call.text.toUpperCase())!(argumentsOf(out.slice(at + 2)));
      if (changed) {
        const [name, args] = changed;
        out[at] = { ...call, text: name };
        out.length = at + 2;
        for (const [index, arg] of args.entries()) {
          if (index) out.push({ type: ',', text: ',', at: call.at });
          for (const part of arg) out.push(part);
        }
      }
    }
    out.push(token);
  }
  return out;
}
function argumentsOf(tokens: Tokens): Tokens[] {
  const args: Token[][] = [[]];
  let depth = 0;
  for (const token of tokens) {
    if (token.text === '(' || token.text === '{') depth++;
    else if (token.text === ')' || token.text === '}') depth--;
    if (token.type === ',' && !depth) args.push([]);
    else args.at(-1)!.push(token);
  }
  return args;
}

// SINGLE(A1:A9) is @A1:A9, and ANCHORARRAY(A1) is A1#.
function withOperators(tokens: readonly Token[]): readonly Token[] {
  const from = tokens.findLastIndex(({ type, text }) => type === 'function' && (text === 'SINGLE' || text === 'ANCHORARRAY'));
  if (from < 0) return tokens;
  const end = closing(tokens, from + 1);
  if (end < 0) return tokens;
  const inner = tokens.slice(from + 2, end), { at } = tokens[from]!;
  const isOne = inner.length === 1 || (inner[0]?.type === '(' && closing(inner, 0) === inner.length - 1) || (inner[0]?.type === 'function' && closing(inner, 1) === inner.length - 1);
  const operand: readonly Token[] = isOne ? inner : tokens.slice(from + 1, end + 1);
  const isSingle = tokens[from]!.text === 'SINGLE', operator: Token = { type: 'operator', text: isSingle ? '@' : '#', at };
  return withOperators([...tokens.slice(0, from), ...(isSingle ? [operator, ...operand] : [...operand, operator]), ...tokens.slice(end + 1)]);
}
// Where the parenthesis that opens at `from` is closed, or -1.
function closing(tokens: readonly Token[], from: number): number {
  for (let i = from, depth = 0; i < tokens.length; i++) {
    const { type } = tokens[i]!;
    if (type === '(') depth++;
    else if (type === ')' && --depth === 0) return i;
  }
  return -1;
}

function tokenizeOpenFormula(source: string): Token[] {
  const start = source.match(/^\s*(?:(?:of|oooc|calc)\s*:)?\s*=?=?/i)![0].length;
  const tokens: Token[] = [], joining = new Set<Token>();
  const lambda: boolean[] | undefined = /_xlop\./i.test(source) ? [] : undefined;
  let braces = 0, infix = false;
  const add = (type: TokenType, text: string, at: number): void => void tokens.push({ type, text, at });
  for (const match of source.slice(start).matchAll(PARTS)) {
    const at = match.index + start, part = match.groups!;
    if (part.space !== undefined) add('space', part.space, at);
    else if (part.text !== undefined) add('text', part.text, at);
    else if (part.place !== undefined) {
      const text = placeText(part.place);
      add(text.endsWith('#REF!') ? 'error' : /[\d:]/.test(text) && parseArea(text) ? 'area' : 'name', text, at);
    } else if (part.number !== undefined) add('number', part.number, at);
    else if (part.error !== undefined) add('error', part.error.startsWith('#') ? part.error : errorOf(part.error), at);
    else if (part.local !== undefined) add('name', prefixName({ sheet: part.sheet!.replace(/^\$/, '').replace(/^'(.*)'$/s, '$1').replaceAll("''", "'") }) + part.local, at);
    else if (part.quoted !== undefined) add('name', part.quoted.startsWith("'") ? part.quoted.slice(1, -1) : part.quoted.replace(PARAMETER, ''), at);
    else if (part.label !== undefined) add('name', part.label, at);
    else if (part.function !== undefined) {
      if (/^(?:AND|OR)$/i.test(part.function) && followsOperand(tokens, source)) {
        add('operator', part.function.toUpperCase(), at);
        infix = true;
      } else add('function', functionName(part.function), at);
    } else if (part.name !== undefined) {
      if (/^(?:true|false)$/i.test(part.name)) add('logical', part.name, at);
      else if (lambda?.at(-1) && OPTIONAL.test(part.name) && /^\s*;/.test(source.slice(at + part.name.length))) add('table', `[${part.name.slice(6)}]`, at);
      else add('name', /^(?:COM\.MICROSOFT|ORG\.LIBREOFFICE)\./i.test(part.name) ? functionName(part.name) : part.name.replace(PARAMETER, ''), at);
    } else if (part.operator !== undefined) add('operator', part.operator, at);
    else if (part.bracket !== undefined) {
      if (part.bracket === '(') lambda?.push(tokens.at(-1)?.type === 'function' && tokens.at(-1)?.text.toUpperCase() === 'LAMBDA');
      else if (part.bracket === ')') {
        lambda?.pop();
        const open = tokens.length - (tokens.at(-1)?.type === 'space' ? 2 : 1);
        const call = tokens[open - 1];
        if (tokens[open]?.type === '(' && call?.type === 'function') {
          const value = entryOf(EMPTY_CALL, call.text.toUpperCase());
          if (value) add(value === '0' ? 'number' : value === '""' ? 'text' : 'error', value, at);
        }
      }
      braces += part.bracket === '{' ? 1 : part.bracket === '}' ? -1 : 0;
      add(part.bracket as TokenType, part.bracket, at);
    } else if (part.separator === ';') add(',', ',', at);
    else if (part.separator === '|') add(braces ? ';' : 'unknown', braces ? ';' : '|', at);
    else if (part.separator === '~') {
      add(',', ',', at);
      joining.add(tokens.at(-1)!);
    }
    else if (part.separator === '!') add('space', ' ', at);
    else add('unknown', match[0], at);
  }
  const arrays = source.includes('{') && /[{;|]\s*[;|}]/.test(source) ? filledArrays(tokens) : tokens;
  const places = withUnions(arrays, joining);
  return infix ? withLogic(places) : places;
}

// Calc permits missing array entries, even several at the end of a row. Keep the
// dimensions with empty text in expressions and numeric zero when the array
// itself fills cells. Search keys must skip a gap, and COUNTA must not count
// it as an explicit empty string. Commas outside the braces stay untouched.
function filledArrays(tokens: Tokens): Token[] {
  const out: Token[] = [], calls: { name: string; start: number; index: number; omitted: number }[] = [];
  const literal = tokens.find(({ type }) => type !== 'space')?.type === '{'
    && tokens.findIndex(({ type }) => type === '}') === tokens.findLastIndex(({ type }) => type !== 'space');
  let previous: Token | undefined, array = false, empty = false, direct = false, omitted = 0;
  for (const [i, token] of tokens.entries()) {
    const { type, at } = token;
    if (type === 'space') { out.push(token); continue; }
    const call = calls.at(-1);
    if (type === '{') {
      array = empty = true;
      direct = previous?.type === '(' || previous?.type === ',';
      omitted = 0;
    } else if (array) {
      if (type === ',' || type === ';' || type === '}') {
        if (empty) {
          const key = call?.index === 1 && /^(?:X?MATCH|X?LOOKUP)$/.test(call.name);
          if (key) out.push({ type: 'error', text: '#N/A', at });
          else if (!call && literal) out.push({ type: 'number', text: '0', at });
          else out.push({ type: 'text', text: '""', at });
          omitted++;
        }
        if (type === '}') {
          array = false;
          const next = tokens[i + (tokens[i + 1]?.type === 'space' ? 2 : 1)]?.type;
          if (call?.name === 'COUNTA' && direct && (next === ',' || next === ')')) call.omitted += omitted;
        }
        empty = true;
      } else empty = false;
    } else if (type === '(') {
      const name = previous?.type === 'function' ? previous.text.toUpperCase() : '';
      calls.push({ name, start: out.length - 1, index: 0, omitted: 0 });
    } else if (call && type === ',') call.index++;
    else if (call && type === ')') {
      calls.pop();
      if (call.omitted) {
        out.splice(call.start, 0, { type: '(', text: '(', at: out[call.start]!.at });
        out.push(token, { type: 'operator', text: '-', at }, { type: 'number', text: String(call.omitted), at });
      }
    }
    previous = token;
    out.push(token);
  }
  return out;
}

// Calc also writes (a)AND(b) and (a)OR(b). The right operand must open with a parenthesis.
const OPERANDS = new Set<TokenType>([')', '}', 'area', 'text', 'logical', 'error', 'name']);
function followsOperand(tokens: Tokens, source: string): boolean {
  const last = tokens.at(-1), left = last?.type === 'space' && source[last.at] !== '!' ? tokens.at(-2) : last;
  return !!left && (OPERANDS.has(left.type) || left.text === '%' || (left.type === 'number' && left !== last));
}

// Both bind below comparisons, from left to right.
// Reserve the start of each argument for its calls. A chain of the same kind needs just one.
function withLogic(tokens: Tokens): Token[] {
  let calls: Token[] = [];
  const parents: Token[][] = [], out: (Token | Token[])[] = [calls];
  const close = (at: number): void => {
    if (calls.length) out.push({ type: ')', text: ')', at });
    calls.reverse();
  };
  for (const token of tokens) {
    const { type, text, at } = token;
    if (type === 'operator' && (text === 'AND' || text === 'OR')) {
      if (calls.at(-1)?.text !== text) {
        if (calls.length) out.push({ type: ')', text: ')', at });
        calls.push({ type: '(', text: '(', at }, { type: 'function', text, at });
      }
      out.push({ type: ',', text: ',', at });
      continue;
    }
    const separator = type === ',' || type === ';';
    if (separator || type === ')' || type === '}') {
      close(at);
      if (!separator) calls = parents.pop() ?? [];
    }
    out.push(token);
    if (separator || type === '(' || type === '{') {
      if (!separator) parents.push(calls);
      calls = [];
      out.push(calls);
    }
  }
  close(tokens.at(-1)!.at);
  return out.flat();
}

// A comma that joins places has to be in parentheses in Excel's grammar, or it would begin another argument.
function withUnions(tokens: readonly Token[], joining: ReadonlySet<Token>): Token[] {
  const out: Token[] = [], calls: { start: number; joins: boolean }[] = [{ start: 0, joins: false }];
  const close = ({ start, joins }: { readonly start: number; readonly joins: boolean }, at: number): void => {
    if (!joins) return;
    out.splice(start, 0, { type: '(', text: '(', at });
    out.push({ type: ')', text: ')', at });
  };
  for (const [i, token] of tokens.entries()) {
    const call = calls.at(-1)!;
    if (joining.has(token)) call.joins = true;
    else if (token.type === ',') {
      close(call, token.at);
      call.joins = false;
    } else if (token.type === ')' && calls.length > 1) {
      // Parentheses that only group are enough as they are.
      if (out[call.start - 2]?.type === 'function') close(call, token.at);
      calls.pop();
    }
    out.push(token);
    if (token.type === '(') calls.push({ start: out.length, joins: false });
    else if (token.type === ',' && !joining.has(token)) call.start = out.length;
  }
  close(calls[0]!, 0);
  return out;
}

const errorOf = (code: string): string =>
  ({ 'Err:502': '#VALUE!', 'Err:503': '#NUM!', 'Err:504': '#REF!', 'Err:508': '#VALUE!', 'Err:511': '#VALUE!', 'Err:519': '#VALUE!', 'Err:524': '#REF!', 'Err:525': '#NAME?', 'Err:532': '#DIV/0!' })[code] ?? '#VALUE!';

// '.A1:.B2', '$Sheet1.A1', "'My sheet'.$B$2:.C3", "'file:///x.ods'#$Sheet1.A1", '.A1:$Sheet3.B2', '.A:.B', '.1:.2'
const END = /^(?:'((?:[^']|'')*)'#)?(?:\$?('(?:[^']|'')*'|[^'.]*))?\.(.*)$/s;
// A whole [.#REF!] is valid. Excel drops the formula for a deleted sheet
// or for only a column or row gone missing inside an address (fdo#31741).
export function partialReference(source: string): boolean {
  if (!/#ref!/i.test(source)) return false;
  for (const { groups } of source.matchAll(PARTS)) {
    const place = groups?.place;
    if (!place) continue;
    for (const part of splitOutside(place)) {
      const [, , sheet, cell] = part.match(END) ?? [];
      if (sheet?.toUpperCase() === '#REF!' || (cell && /^\$?(?:[a-z]{1,3}\$?#ref!|#ref!\$?\d+)$/i.test(cell))) return true;
    }
  }
  return false;
}

function placeText(place: string): string {
  if (place.includes('#REF!')) return '#REF!';
  const parts = splitOutside(place);
  const ends = parts.map((part) => {
    const [, book, sheet, cell] = part.match(END) ?? [undefined, undefined, undefined, part];
    return { book, sheet: sheet?.startsWith("'") ? sheet.slice(1, -1).replaceAll("''", "'") : sheet, cell: cell! };
  });
  const [first, second] = ends;
  const prefix: SheetPrefix | undefined = first!.sheet
    ? { ...(first!.book !== undefined && { book: first!.book }), sheet: first!.sheet, ...(second?.sheet && second.sheet !== first!.sheet && { last: second.sheet }) } : undefined;
  return (prefix ? prefixName(prefix) : '') + first!.cell + (second && !(prefix?.last !== undefined && second.cell === first!.cell) ? `:${second.cell}` : '');
}
function splitOutside(place: string): string[] {
  const parts = [''];
  let quoted = false;
  for (const char of place) {
    if (char === "'") quoted = !quoted;
    if (char === ':' && !quoted) parts.push('');
    else parts[parts.length - 1] += char;
  }
  return parts;
}

// ---- writing ----

// Where the formula is. The standard has no words for the parts of tables: they are written as the places they are now.
export interface FormulaPlace {
  readonly workbook: Pick<Workbook, 'externals' | 'sheets'> & Partial<Pick<Workbook, 'names' | 'dialect'>>;
  readonly sheet: number;
  readonly row: number;
  readonly column: number;
}

const NONE: ReadonlySet<string> = new Set();
const quoteSheet = (sheet: string): string => (/^[\p{L}_][\p{L}\p{N}_]*$/u.test(sheet) ? sheet : `'${sheet.replaceAll("'", "''")}'`);

export function toOpenFormula(formula: string | Node, place?: FormulaPlace): string {
  const node = typeof formula === 'string' ? tryParse(formula) : formula;
  return node ? `of:=${open(node, place)}` : `msoxl:=${formula as string}`;
}

function open(node: Node, place: FormulaPlace | undefined, parameters: ReadonlySet<string> = NONE): string {
  const inner = (child: Node): string => open(child, place, parameters);
  const text = ((): string => {
    switch (node.type) {
      case 'area': return openPlace(node.sheet, areaName({ from: node.from, ...(node.to && { to: node.to }), ...(node.whole && { whole: node.whole }) }), place);
      case 'table': return openTable(node, place);
      case 'name':
        if (node.sheet?.sheet !== undefined && node.sheet.book === undefined && !node.quoted) return `$${quoteSheet(node.sheet.sheet)}.${node.name}`;
        if (parameters.has(node.name.toUpperCase())) return (OPTIONAL.test(node.prefix ?? '') ? '_xlop.' : '_xlpm.') + node.name;
        // Without the signs Excel does not find a name that only a sheet has
        return !node.sheet && !node.prefix && isDefined(node.name, place) ? `$$${node.name}` : print({ ...node, before: '', after: '' });
      case 'error': return node.value === '#REF!' ? '[.#REF!]' : node.value;
      case 'array': return `{${node.rows.map((row) => row.map(constantText).join(';')).join('|')}}`;
      case 'unary': return node.operator === '@' ? `COM.MICROSOFT.SINGLE(${inner(node.operand)})` : node.operator + inner(node.operand);
      case 'postfix': return node.operator === '#' ? `COM.MICROSOFT.ANCHORARRAY(${inner(node.operand)})` : `${inner(node.operand)}%`;
      case 'binary': return printChain(node, inner, (operator) => (operator === ',' ? '~' : operator === ' ' ? '!' : operator));
      case 'parentheses': return `(${inner(node.inner)})`;
      case 'call': {
        const name = node.name?.toUpperCase();
        // Only a parameter declaration can use [x] this way. A table reference in the body still names cells.
        const inputs = name === 'LAMBDA' ? node.args.map((arg, i): Node => i < node.args.length - 1 && arg.type === 'table' && !arg.table && !arg.sheet && arg.from && !arg.to && !arg.parts.length
          ? { type: 'name', name: arg.from, prefix: '_xlop.', before: arg.before, after: arg.after } : arg) : node.args;
        const own = name === 'LET' || name === 'LAMBDA'
          ? inputs.slice(0, -1).flatMap((arg, i) => (arg.type === 'name' && (name === 'LAMBDA' || i % 2 === 0) ? [arg.name.toUpperCase()] : [])) : [];
        const known = own.length ? new Set([...parameters, ...own]) : parameters, args = inputs.map((arg) => open(arg, place, known));
        if (name === 'LOGNORMDIST' && args.length === 3) args.push('TRUE');
        else if (name === 'HYPGEOMDIST' && args.length === 4) args.push('FALSE');
        else if (name === 'BETA.DIST' && args.length >= 4) return `BETADIST(${[...args.slice(0, 3), args[4] || '0', args[5] || '1', args[3]].join(';')})`;
        return `${node.callee ? inner(node.callee) : parameters.has(name!) ? `_xlpm.${node.name}` : openName(node.name!)}(${node.inside ?? args.join(';')})`;
      }
      default: return print({ ...node, before: '', after: '' });
    }
  })();
  return (node.before ?? '') + text + (node.after ?? '');
}

// Whether it is a name of the workbook. LET and LAMBDA have others.
const KNOWN = new WeakMap<readonly DefinedName[], ReadonlySet<string>>();
function isDefined(name: string, place: FormulaPlace | undefined): boolean {
  const names = place?.workbook.names;
  if (!names) return false;
  let known = KNOWN.get(names);
  if (!known) KNOWN.set(names, (known = new Set(names.map((one) => one.name.toLowerCase()))));
  return known.has(name.toLowerCase());
}

function openTable(node: TableNode, place: FormulaPlace | undefined): string {
  for (const [index, { name, tables = [] }] of place?.workbook.sheets.entries() ?? []) {
    for (const table of tables) {
      const range = parseRange(table.range);
      if (!range || (node.table === undefined ? index !== place!.sheet || !inRange(range, place!) : !sameName(table.name, node.table))) continue;
      if (node.table && !node.from && node.parts.length === 1 && node.parts[0] === '#All'
        && place?.workbook.dialect === 'opendocument' && !isDefined(table.name, place)) return table.name;
      const area = tableArea(node, table, { sheet: index, ...range }, place!.row);
      // The row of the formula goes along with it.
      const fixed = node.parts.includes('#This Row') ? /[A-Z]+/g : /[A-Z]+|\d+/g;
      return area ? openPlace(index === place!.sheet ? undefined : { sheet: name }, rangeName(area).replace(fixed, '$$$&'), place) : '[.#REF!]';
    }
  }
  return place ? '[.#REF!]' : print({ ...node, before: '', after: '' });
}
const inRange = ({ top, left, bottom, right }: CellRange, { row, column }: FormulaPlace): boolean => row >= top && row <= bottom && column >= left && column <= right;

function openPlace(prefix: SheetPrefix | undefined, place: string, within: FormulaPlace | undefined): string {
  const book = prefix?.book === undefined ? undefined : within?.workbook.externals?.[Number(prefix.book) - 1]?.target ?? prefix.book;
  const sheet = prefix?.sheet === undefined ? '' : `$${quoteSheet(prefix.sheet)}`;
  const [from, to] = place.split(':') as [string, string?];
  const last = prefix?.last === undefined ? '' : `$${quoteSheet(prefix.last)}`;
  return `[${book === undefined ? '' : `'${book}'#`}${sheet}.${from}${to === undefined ? (last ? `:${last}.${from}` : '') : `:${last}.${to}`}]`;
}
