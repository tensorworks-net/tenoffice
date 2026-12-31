// Whether Excel can read a formula. It refuses the whole file for one that it cannot: a function with too few arguments, a value where
// it wants cells, a text of more than 255 characters. Asked of Excel itself (tools/office/signatures.ps1), for its documents do not say.
import { functionByName, isNewer } from '../biff/functions.ts';
import { parse, tryParse } from './parse.ts';
import { chain, type Node } from './ast.ts';
import { tokenize } from './tokens.ts';

// How many arguments each function takes: `2-3`, `1+` any number from 1 on, `3+2` 3 and then two at a time. Either will do if there are two.
const COUNTS = `
0: FALSE TRUE NA PI RAND NOW TODAY
0-1: SHEET SHEETS COLUMN ROW
0-5: RANDARRAY
1: NOT ERROR.TYPE INFO ISBLANK ISERR ISERROR ISEVEN ISFORMULA ISLOGICAL ISNA ISNONTEXT ISNUMBER ISODD ISREF ISTEXT N TYPE ABS ACOS ACOSH ACOT ACOTH
  ARABIC ASIN ASINH ATAN ATANH COS COSH COT COTH CSC CSCH DEGREES EVEN EXP FACT FACTDOUBLE INT LN LOG10 MDETERM MINVERSE MUNIT ODD RADIANS SEC SECH
  SIGN SIN SINH SQRT SQRTPI TAN TANH COUNTBLANK AREAS COLUMNS FORMULATEXT ROWS TRANSPOSE ASC BAHTTEXT CHAR CLEAN CODE DBCS LEN LENB LOWER PHONETIC
  PROPER T TRIM UNICHAR UNICODE UPPER VALUE ENCODEURL DATESTRING DATEVALUE DAY HOUR ISOWEEKNUM MINUTE MONTH SECOND TIMEVALUE YEAR FISHER FISHERINV
  GAMMA GAMMALN GAMMALN.PRECISE GAUSS NORM.S.INV NORMSDIST NORMSINV PHI BIN2DEC ERF.PRECISE ERFC ERFC.PRECISE HEX2DEC IMABS IMAGINARY IMARGUMENT
  IMCONJUGATE IMCOS IMCOSH IMCOT IMCSC IMCSCH IMEXP IMLN IMLOG10 IMLOG2 IMREAL IMSEC IMSECH IMSIN IMSINH IMSQRT IMTAN OCT2DEC CUBESETCOUNT WEBSERVICE
1+: AND OR XOR GCD LCM MULTINOMIAL PRODUCT SUM SUMPRODUCT SUMSQ CONCAT CONCATENATE AVEDEV AVERAGE AVERAGEA COUNT COUNTA DEVSQ GEOMEAN HARMEAN KURT MAX
  MAXA MEDIAN MIN MINA MODE MODE.MULT MODE.SNGL SKEW SKEW.P STDEV STDEV.P STDEV.S STDEVA STDEVP STDEVPA VAR VAR.P VAR.S VARA VARP VARPA IMPRODUCT
  IMSUM CUBEVALUE
1-2: CELL HYPERLINK CEILING.PRECISE FLOOR.PRECISE ISO.CEILING LOG ROMAN TRUNC INDIRECT ARRAYTOTEXT DOLLAR LEFT LEFTB RIGHT RIGHTB USDOLLAR VALUETOTEXT
  WEEKDAY WEEKNUM IRR BIN2HEX BIN2OCT DEC2BIN DEC2HEX DEC2OCT DELTA ERF GESTEP HEX2BIN HEX2OCT OCT2BIN OCT2HEX
1-3: CEILING.MATH FLOOR.MATH UNIQUE FIXED NUMBERVALUE
1-4: SEQUENCE SORT GROWTH LINEST LOGEST TREND
2: LET NUMBERSTRING IFERROR IFNA ATAN2 CEILING COMBIN COMBINA DECIMAL FLOOR MMULT MOD MROUND POWER QUOTIENT RANDBETWEEN ROUND ROUNDDOWN ROUNDUP SUMX2MY2 SUMX2PY2
  SUMXMY2 COUNTIF EXACT REPT TEXT DAYS EDATE EOMONTH CORREL COVAR COVARIANCE.P COVARIANCE.S FREQUENCY INTERCEPT LARGE PEARSON PERCENTILE
  PERCENTILE.EXC PERCENTILE.INC PERMUT PERMUTATIONA QUARTILE QUARTILE.EXC QUARTILE.INC RSQ SLOPE SMALL STEYX TRIMMEAN CHIDIST CHIINV CHISQ.DIST.RT
  CHISQ.INV CHISQ.INV.RT CHISQ.TEST CHITEST F.TEST FTEST NORM.S.DIST T.DIST.2T T.DIST.RT T.INV T.INV.2T TINV DOLLARDE DOLLARFR EFFECT FVSCHEDULE
  NOMINAL BESSELI BESSELJ BESSELK BESSELY BITAND BITLSHIFT BITOR BITRSHIFT BITXOR IMDIV IMPOWER IMSUB FILTERXML
2+: CHOOSE SUBTOTAL NPV STOCKHISTORY
2+2: IFS COUNTIFS GETPIVOTDATA
2-3: IF BASE AVERAGEIF SUMIF LOOKUP MATCH FILTER FIND FINDB SEARCH SEARCHB DAYS360 NETWORKDAYS WORKDAY YEARFRAC PERCENTRANK PERCENTRANK.EXC
  PERCENTRANK.INC RANK RANK.AVG RANK.EQ Z.TEST ZTEST XIRR COMPLEX CUBEMEMBER
2-4: INDEX XMATCH NETWORKDAYS.INTL WORKDAY.INTL FORECAST.ETS.SEASONALITY
2-3: SORTBY
2-5: ADDRESS CUBESET
3: DAVERAGE DCOUNT DCOUNTA DGET DMAX DMIN DPRODUCT DSTDEV DSTDEVP DSUM DVAR DVARP MID MIDB DATE DATEDIF TIME FORECAST FORECAST.LINEAR STANDARDIZE
  BINOM.INV CHISQ.DIST CONFIDENCE CONFIDENCE.NORM CONFIDENCE.T CRITBINOM EXPON.DIST EXPONDIST F.DIST.RT F.INV F.INV.RT FDIST FINV GAMMA.INV GAMMAINV
  LOGINV LOGNORM.INV LOGNORMDIST NEGBINOMDIST NORM.INV NORMINV POISSON POISSON.DIST T.DIST TDIST MIRR PDURATION RRI SLN XNPV TBILLEQ TBILLPRICE
  TBILLYIELD CONVERT CUBEMEMBERPROPERTY
3+: SWITCH AGGREGATE TEXTJOIN RTD
3+2: AVERAGEIFS MAXIFS MINIFS SUMIFS SORTBY LET
3-4: HLOOKUP VLOOKUP SUBSTITUTE PROB BINOM.DIST.RANGE COUPDAYBS COUPDAYS COUPDAYSNC COUPNCD COUPNUM COUPPCD CUBEKPIMEMBER CUBERANKEDMEMBER
3-5: OFFSET BETA.INV BETADIST BETAINV FV NPER PMT PV
3-6: XLOOKUP FORECAST.ETS FORECAST.ETS.STAT RATE
3-7: FORECAST.ETS.CONFINT
4: SERIESSUM REPLACE REPLACEB BINOM.DIST BINOMDIST F.DIST GAMMA.DIST GAMMADIST HYPGEOMDIST LOGNORM.DIST NEGBINOM.DIST NORM.DIST NORMDIST T.TEST TTEST
  WEIBULL WEIBULL.DIST ISPMT SYD
4-5: DB DDB ACCRINTM DISC INTRATE PRICEDISC RECEIVED YIELDDISC
4-6: BETA.DIST IPMT PPMT
5: HYPGEOM.DIST
5-6: DURATION MDURATION PRICEMAT YIELDMAT
5-7: VDB
6: CUMIPMT CUMPRINC
6-7: AMORDEGRC AMORLINC PRICE YIELD
6-8: ACCRINT
7-8: ODDLPRICE ODDLYIELD
8-9: ODDFPRICE ODDFYIELD
`;
// Which of them have to be cells, and not values: `+`, all from there on; `+2`, every other.
const CELLS = 'SUBTOTAL 2+|AGGREGATE 5+|COUNTIFS 1+2|AVERAGEIF 1 3|SUMIF 1 3|AVERAGEIFS 1 2+2|SUMIFS 1 2+2|MAXIFS 1 2+2|MINIFS 1 2+2|RANK 2|RANK.AVG 2|RANK.EQ 2|'
  + 'CELL 2|ISFORMULA 1|COUNTBLANK 1|COUNTIF 1|DAVERAGE 1|DCOUNT 1|DCOUNTA 1|DGET 1|DMAX 1|DMIN 1|DPRODUCT 1|DSTDEV 1|DSTDEVP 1|DSUM 1|DVAR 1|DVARP 1|'
  + 'AREAS 1|COLUMN 1|FORMULATEXT 1|OFFSET 1|ROW 1|PHONETIC 1';
// What gives cells, as far as Excel looks.
const GIVE_CELLS = new Set('IF IFS SWITCH CHOOSE INDEX INDIRECT OFFSET XLOOKUP'.split(' '));

const JOINS: ReadonlySet<string> = new Set([':', ' ', ',']); // of cells with cells

type Fits = (count: number) => boolean;
const stretch = (said: string): Fits => {
  const sign = /[-+]/.exec(said)?.[0], [from, to] = said.split(/[-+]/), least = Number(from), more = Number(to);
  if (sign === '-') return (count) => count >= least && count <= more;
  if (sign === '+') return (count) => count >= least && (!to || (count - least) % more === 0);
  return (count) => count === least;
};
let counts: ReadonlyMap<string, Fits> | undefined, cells: ReadonlyMap<string, readonly Fits[]> | undefined;
const countsOf = (): ReadonlyMap<string, Fits> => (counts ??= COUNTS.trim().split(/\n(?! )/).reduce((all, line) => {
  const [said, names] = line.split(':') as [string, string], fits = stretch(said);
  for (const name of names.trim().split(/\s+/)) {
    const other = all.get(name);
    all.set(name, other ? (count) => other(count) || fits(count) : fits);
  }
  return all;
}, new Map<string, Fits>()));

// Functions and commands of macro sheets. A cell can have none of them, nor a function of the user's that is named like one, such as
// LibreOffice's STYLE. The name of a formula can, but only in a workbook with macros.
const FOR_ALL = /^(?:ISTHAIDIGIT|ROUNDBAHT|THAI)/;
const isMacro = (name: string): boolean => functionByName(name) !== undefined && !countsOf().has(name) && !isNewer(name) && !FOR_ALL.test(name);

// LET(x,1,y,2,x+y): each name is one, and there once.
function hasNames(args: readonly Node[]): boolean {
  const names = args.filter((_, i) => i % 2 === 0 && i < args.length - 1).map((arg) => (arg.type === 'name' && !arg.sheet ? arg.name.toLowerCase() : undefined));
  return !names.includes(undefined) && new Set(names).size === names.length;
}
const cellsOf = (): ReadonlyMap<string, readonly Fits[]> => (cells ??= new Map(CELLS.split('|').map((one) => {
  const [name, ...places] = one.split(' ') as [string, ...string[]];
  return [name, places.map(stretch)];
})));

const MOST_TEXT = 255, MOST_ARGUMENTS = 255, DEEPEST = 65, LONGEST = 8192, SMALLEST = 2.2250738585072014e-308;

export function isReadable(formula: string, macros = false): boolean {
  if (formula.length > LONGEST) return false;
  try { return fits(parse(formula), 0, macros); } catch { return false; }
}

// Calc evaluates a missing item in a defined array as zero, but writes #N/A because
// Excel rejects holes. Leave other malformed formulas to readable().
export function namedArray(formula: string, missing: '0' | '#N/A'): string {
  if (!/^\s*\{/.test(formula) || !/[{,;]\s*[,;]|[,;]\s*\}/.test(formula)) return formula;
  const tokens = tokenize(formula), end = tokens.findIndex(({ type }) => type === '}');
  if (end < 0 || tokens.slice(end + 1).some(({ type }) => type !== 'space')) return formula;
  let empty = false, result = '';
  for (const { type, text } of tokens) {
    if (type !== 'space') {
      if (empty && (type === ',' || type === ';' || type === '}')) result += missing;
      empty = type === '{' || type === ',' || type === ';';
    }
    result += text;
  }
  return result !== formula && isReadable(result) ? result : formula;
}

// An incomplete expression or literal in a required range position prevents
// Excel from importing a SpreadsheetML formula. Be conservative with syntax
// that our parser does not know, since dropping the formula loses user data.
export function malformed(formula: string): boolean {
  if (!/[()]|[-+*/^&=<>:,]\s*$/.test(formula)) return false;
  const tokens = tokenize(formula);
  let depth = 0;
  for (const { type } of tokens) {
    if (type === '(') depth++;
    if (type === ')' && --depth < 0) return true;
  }
  const last = tokens.findLast(({ type }) => type !== 'space');
  if (depth || last?.type === ',' || (last?.type === 'operator' && !['%', '#'].includes(last.text))) return true;
  const first = tokens.find(({ type }) => type !== 'space');
  const places = first?.type === 'function' && cellsOf().get(first.text.toUpperCase());
  if (!places) return false;
  const call = tryParse(formula);
  return call?.type === 'call' && call.args.some(({ type }, i) =>
    (type === 'number' || type === 'text' || type === 'logical') && places.some((wantsRange) => wantsRange(i + 1)));
}

function fits(node: Node, depth: number, macros: boolean): boolean {
  switch (node.type) {
    case 'number': return Number.isFinite(node.value) && (node.value === 0 || Math.abs(node.value) >= SMALLEST);
    case 'text': return node.value.length <= MOST_TEXT;
    case 'array': return node.rows.every((row) => row.length === node.rows[0]!.length && row.every((item) => typeof item !== 'string' || item.length <= MOST_TEXT));
    case 'parentheses': return fits(node.inner, depth, macros);
    case 'unary': case 'postfix': return fits(node.operand, depth, macros);
    case 'binary': {
      const { first, operations } = chain(node);
      return fits(first, depth, macros) && operations.every(({ operator, left, right }) => fits(right, depth, macros) && (!JOINS.has(operator) || (givesCells(left) && givesCells(right))));
    }
    case 'call': {
      const { args, callee, prefix } = node, name = prefix === undefined || /^_xl/i.test(prefix) ? node.name?.toUpperCase() : undefined;
      if (depth >= DEEPEST || args.length > MOST_ARGUMENTS || (callee && !fits(callee, depth, macros))) return false;
      if (name !== undefined) {
        const places = cellsOf().get(name);
        if (countsOf().get(name)?.(args.length) === false || (!macros && prefix === undefined && isMacro(name)) || (name === 'LET' && !hasNames(args))) return false;
        if (places && args.some((arg, i) => places.some((isPlace) => isPlace(i + 1)) && !givesCells(arg))) return false;
      }
      return args.every((arg) => fits(arg, depth + 1, macros));
    }
    default: return true;
  }
}

function givesCells(node: Node): boolean {
  switch (node.type) {
    case 'area': case 'name': case 'table': return true;
    case 'error': return node.value === '#REF!';
    case 'parentheses': return givesCells(node.inner);
    case 'unary': return node.operator === '@' && givesCells(node.operand);
    case 'postfix': return node.operator === '#';
    case 'binary': return JOINS.has(node.operator);
    case 'call': return !node.name || GIVE_CELLS.has(node.name.toUpperCase()) || !countsOf().has(node.name.toUpperCase());
    default: return false;
  }
}

// ---- in its place ----

// What stands for a formula that Excel cannot read: a function that nobody has, with the formula as a text. Excel shows the value that
// it had, and we find the formula again. Google's spreadsheets do the same.
export const DUMMY = '_xludf.DUMMYFUNCTION';
const seen = new Map<string, boolean>();
export function readable(formula: string, onReplaced?: (formula: string) => void, macros = false): string {
  if (formula.length > LONGEST) {
    onReplaced?.(formula);
    return DUMMY + '()';
  }
  if (/"(?:[^"]|""){256}/.test(formula)) formula = inPieces(formula);
  // Formulas of a column only differ in their digits; what depends on those is a number with an exponent, and the names in LET.
  const shape = macros || /\dE[-+]?\d{3}|\bLET\(/i.test(formula) ? undefined : formula.replace(/\d/g, '0');
  let isGood = shape === undefined ? undefined : seen.get(shape);
  if (isGood === undefined) {
    isGood = isReadable(formula, macros);
    if (seen.size > 5000) seen.clear();
    if (shape !== undefined) seen.set(shape, isGood);
  }
  if (isGood) return formula;
  onReplaced?.(formula);
  const text = asText(formula);
  return DUMMY + '(' + (text.length < LONGEST - 100 ? text : '') + ')';
}
const asText = (text: string): string => (text.match(/[^]{1,120}/gu) ?? ['']).map((part) => `"${part.replaceAll('"', '""')}"`).join('&');

// A text that is too long, as several that are joined. In an array there can be none of those.
function inPieces(formula: string): string {
  let depth = 0;
  return tokenize(formula).map(({ type, text }) => {
    if (type === '{') depth++;
    if (type === '}') depth--;
    const own = type === 'text' && !depth ? text.slice(1, -1).replaceAll('""', '"') : '';
    return own.length > MOST_TEXT ? `(${asText(own)})` : text;
  }).join('');
}

export function dummyArgument(formula: string): string | undefined {
  // Excel drops the _xludf prefix. Only recognize a bare call or an IFERROR
  // with a literal fallback. Preserve edits such as a reference or a +1.
  const match = /^(IFERROR\()?(?:_xludf\.)?DUMMYFUNCTION\(("(?:[^"]|"")*"(?:&"(?:[^"]|"")*")*)?\)(.*)$/is.exec(formula);
  if (!match) return;
  const [, wrapped, encoded = '', tail = ''] = match;
  if (wrapped ? !/^,(?:TRUE|FALSE|-?\d+(?:\.\d+)?(?:E[+-]?\d+)?|"(?:[^"]|"")*")\)$/i.test(tail) : tail) return;
  return encoded;
}

export function original(formula: string): string {
  const encoded = dummyArgument(formula);
  if (!encoded) return formula;
  const source = [...encoded.matchAll(/"((?:[^"]|"")*)"/g)].map(([, part]) => part!.replaceAll('""', '"')).join('');
  if (!/^_xludf\./i.test(formula) && readable(source) !== DUMMY + '(' + encoded + ')') return formula;
  return source;
}
