// All functions by name, loaded by category: a workbook that only adds and looks up needs no Bessel functions.
import { entryOf } from '../../../core/entries.ts';
import type { Definition, Functions, Param, Signature } from '../signature.ts';

// What each module has, including how its functions take ranges so an editor knows which formulas spill even before
// the module is loaded. After a name: v one value at a time (default), r a range, a an array, l lazy, x refuses ranges.
// Arguments after * repeat. index.test.ts checks every argument against the definitions.
const CATEGORIES = {
  logical: 'AND:*r FALSE IF:vll IFERROR:vl IFNA:vl IFS:*l NOT OR:*r SWITCH:v*l TRUE XOR:*r CHOOSE:v*l',
  information: 'CELL:vr CURRENT ERROR.TYPE ERRORTYPE FORMULA:r INFO ISBLANK:r ISERR ISERROR ISEVEN:x ISFORMULA:r ISLOGICAL ISNA '
    + 'ISNONTEXT ISNUMBER ISODD:x ISOMITTED:r ISREF:r ISTEXT N:r NA SHEET:r SHEETS:r STYLE TYPE:r HYPERLINK GETPIVOTDATA:rr '
    + 'EUROCONVERT',
  lambda: 'BYCOL:ar BYROW:ar MAKEARRAY:vvr MAP:a*r REDUCE:rar SCAN:rar',
  math: 'ABS ACOS ACOSH ACOT ACOTH AGGREGATE:vva*r ARABIC ASIN ASINH ATAN ATAN2 ATANH BASE CEILING CEILING.MATH CEILING.PRECISE '
    + 'CEILING.XCL COLOR COMBIN COMBINA COS COSH COT COTH CSC CSCH DECIMAL DEGREES EVEN EXP FACT FACTDOUBLE:x FLOOR FLOOR.MATH '
    + 'FLOOR.PRECISE FLOOR.XCL GCD:*r INT ISO.CEILING LCM:*r LN LOG LOG10 MDETERM:a MINVERSE:a MMULT:aa MOD MROUND:xx '
    + 'MULTINOMIAL:*r MUNIT ODD PERCENTOF:rr PI POWER PRODUCT:*r QUOTIENT:xx RADIANS RAND RANDARRAY RANDBETWEEN:xx RAND.NV '
    + 'RANDBETWEEN.NV RAWSUBTRACT ROMAN ROUND ROUNDDOWN ROUNDSIG ROUNDUP SEC SECH SEQUENCE SERIESSUM:xxxr SIGN SIN SINH SQRT '
    + 'SQRTPI:x SUBTOTAL:v*r SUM:*r SUMPRODUCT:*a SUMSQ:*r SUMX2MY2:aa SUMX2PY2:aa SUMXMY2:aa TAN TANH TRUNC',
  conditional: 'AVERAGEIF:rvr AVERAGEIFS:r*rv COUNTBLANK:r COUNTIF:r COUNTIFS:*rv MAXIFS:r*rv MINIFS:r*rv SUMIF:rvr SUMIFS:r*rv '
    + 'DAVERAGE:rvr DCOUNT:rvr DCOUNTA:rvr DGET:rvr DMAX:rvr DMIN:rvr DPRODUCT:rvr DSTDEV:rvr DSTDEVP:rvr DSUM:rvr DVAR:rvr '
    + 'DVARP:rvr',
  lookup: 'ADDRESS AREAS:r COLUMN:r COLUMNS:a FORMULATEXT:r HLOOKUP:vr INDEX:a INDIRECT LOOKUP:vaa MATCH:vr OFFSET:r '
    + 'MULTIPLE.OPERATIONS:r*rv ROW:r ROWS:a TRANSPOSE:a VLOOKUP:vr XLOOKUP:vrrr XMATCH:vr',
  array: 'CHOOSECOLS:*a CHOOSEROWS:*a DROP:a EXPAND:a FILTER:aaa HSTACK:*a SORT:aaa SORTBY:aa*r TAKE:a TOCOL:a TOROW:a '
    + 'TRIMRANGE:r UNIQUE:a VSTACK:*a WRAPCOLS:a WRAPROWS:a',
  grouping: 'GROUPBY:aarvvaa PIVOTBY:aaarvvavaa',
  text: 'ARRAYTOTEXT:a ASC BAHTTEXT CHAR CLEAN CODE CONCAT:*r CONCATENATE DBCS DOLLAR EXACT FIND FINDB FIXED JIS LEFT LEFTB LEN '
    + 'LENB LOWER MID MIDB NUMBERVALUE PHONETIC PROPER REGEX REGEXEXTRACT REGEXREPLACE REGEXTEST REPLACE REPLACEB REPT RIGHT '
    + 'RIGHTB ROT13 SEARCH SEARCHB SUBSTITUTE T:r TEXT TEXTAFTER:va TEXTBEFORE:va TEXTJOIN:rv*r TEXTSPLIT:vaa TRIM UNICHAR '
    + 'UNICODE UPPER USDOLLAR VALUE VALUETOTEXT ENCODEURL',
  date: 'DATE DATEDIF DATESTRING DATEVALUE DAY DAYS DAYS360 DAYSINMONTH DAYSINYEAR EASTERSUNDAY EDATE:xx EOMONTH:xx HOUR '
    + 'ISLEAPYEAR ISOWEEKNUM MINUTE MONTH MONTHS NETWORKDAYS:xxrr NETWORKDAYS.INTL:xxvr NETWORKDAYS_EXCEL2003:vvr NOW SECOND '
    + 'TIME TIMEVALUE TODAY WEEKDAY WEEKNUM:xx WEEKNUM_EXCEL2003 WEEKNUM_OOO WEEKS WEEKSINYEAR WORKDAY:xxr WORKDAY.INTL:xxvr '
    + 'YEAR YEARFRAC:xxx YEARS',
  statistics: 'AVEDEV:*r AVERAGE:*r AVERAGEA:*r CORREL:aa COUNT:*r COUNTA:*r COVAR:aa COVARIANCE.P:aa COVARIANCE.S:aa DEVSQ:*r '
    + 'FISHER FISHERINV FORECAST:vaa FORECAST.LINEAR:vaa FREQUENCY:aa GEOMEAN:*r GROWTH:aaar HARMEAN:*r INTERCEPT:aa KURT:*r '
    + 'LARGE:r LINEST:aarr LOGEST:aarr MAX:*r MAXA:*r MEDIAN:*r MIN:*r MINA:*r MODE:*a MODE.MULT:*a MODE.SNGL:*a PEARSON:aa '
    + 'PERCENTILE:r PERCENTILE.EXC:r PERCENTILE.INC:r PERCENTRANK:r PERCENTRANK.EXC:r PERCENTRANK.INC:r PERMUT PERMUTATIONA '
    + 'PROB:aa QUARTILE:r QUARTILE.EXC:r QUARTILE.INC:r RANK:vr RANK.AVG:vr RANK.EQ:vr RSQ:aa SKEW:*r SKEW.P:*r SKEWP:*r '
    + 'SLOPE:aa SMALL:r STANDARDIZE STDEV:*r STDEV.P:*r STDEV.S:*r STDEVA:*r STDEVP:*r STDEVPA:*r STEYX:aa TREND:aaar TRIMMEAN:r '
    + 'VAR:*r VAR.P:*r VAR.S:*r VARA:*r VARP:*r VARPA:*r',
  smoothing: 'FORECAST.ETS:aaa FORECAST.ETS.ADD:aaa FORECAST.ETS.CONFINT:aaa FORECAST.ETS.MULT:aaa FORECAST.ETS.PI.ADD:aaa '
    + 'FORECAST.ETS.PI.MULT:aaa FORECAST.ETS.SEASONALITY:aa FORECAST.ETS.STAT:aaa FORECAST.ETS.STAT.ADD:aaa '
    + 'FORECAST.ETS.STAT.MULT:aaa FOURIER:a',
  distributions: 'B BETA.DIST BETA.INV BETADIST BETAINV BINOM.DIST BINOM.DIST.RANGE BINOM.INV BINOMDIST CHIDIST CHIINV '
    + 'CHISQ.DIST CHISQ.DIST.RT CHISQ.INV CHISQ.INV.RT CHISQ.TEST:aa CHISQDIST CHISQINV CHITEST:aa CONFIDENCE CONFIDENCE.NORM '
    + 'CONFIDENCE.T CRITBINOM EXPON.DIST EXPONDIST F.DIST F.DIST.RT F.INV F.INV.RT F.TEST:aa FDIST FINV FTEST:aa GAMMA '
    + 'GAMMA.DIST GAMMA.INV GAMMADIST GAMMAINV GAMMALN GAMMALN.PRECISE GAUSS HYPGEOM.DIST HYPGEOMDIST LEGACY.CHIDIST '
    + 'LEGACY.CHIINV LEGACY.FDIST LEGACY.FINV LEGACY.NORMSDIST LEGACY.NORMSINV LEGACY.TDIST LOGINV LOGNORM.DIST LOGNORM.INV '
    + 'LOGNORMDIST NEGBINOM.DIST NEGBINOMDIST NORM.DIST NORM.INV NORM.S.DIST NORM.S.INV NORMDIST NORMINV NORMSDIST NORMSINV PHI '
    + 'POISSON POISSON.DIST T.DIST T.DIST.2T T.DIST.RT T.INV T.INV.2T T.TEST:aa TDIST TINV TTEST:aa WEIBULL WEIBULL.DIST '
    + 'Z.TEST:r ZTEST:r',
  financial: 'CUMIPMT:xxxxxx CUMIPMT_ADD CUMPRINC:xxxxxx CUMPRINC_ADD DB DDB DOLLARDE:xx DOLLARFR:xx EFFECT:xx EFFECT_ADD FV '
    + 'FVSCHEDULE:xa IPMT IRR:a ISPMT MIRR:a NOMINAL:xx NOMINAL_ADD NPER NPV:v*a OPT_BARRIER OPT_PROB_HIT OPT_PROB_INMONEY '
    + 'OPT_TOUCH PDURATION PMT PPMT PV RATE RRI SLN SYD VDB XIRR:aax XNPV:xaa',
  bonds: 'ACCRINT:xxxxxxxx ACCRINTM:xxxxx AMORDEGRC:xxxxxxx AMORLINC:xxxxxxx COUPDAYBS:xxxx COUPDAYS:xxxx COUPDAYSNC:xxxx '
    + 'COUPNCD:xxxx COUPNUM:xxxx COUPPCD:xxxx DISC:xxxxx DURATION:xxxxxx INTRATE:xxxxx MDURATION:xxxxxx ODDFPRICE:xxxxxxxxx '
    + 'ODDFYIELD:xxxxxxxxx ODDLPRICE:xxxxxxxx ODDLYIELD:xxxxxxxx PRICE:xxxxxxx PRICEDISC:xxxxx PRICEMAT:xxxxxx RECEIVED:xxxxx '
    + 'TBILLEQ:xxx TBILLPRICE:xxx TBILLYIELD:xxx YIELD:xxxxxxx YIELDDISC:xxxxx YIELDMAT:xxxxxx',
  engineering: 'BESSELI:xx BESSELJ:xx BESSELK:xx BESSELY:xx BIN2DEC:x BIN2HEX:xx BIN2OCT:xx BITAND BITLSHIFT BITOR BITRSHIFT '
    + 'BITXOR COMPLEX:xxx CONVERT:xxx CONVERT_OOO DEC2BIN:xx DEC2HEX:xx DEC2OCT:xx DELTA:xx ERF:xx ERF.PRECISE:x ERFC:x '
    + 'ERFC.PRECISE:x GESTEP:xx HEX2BIN:xx HEX2DEC:x HEX2OCT:xx IMABS:x IMAGINARY:x IMARGUMENT:x IMCONJUGATE:x IMCOS:x IMCOSH:x '
    + 'IMCOT:x IMCSC:x IMCSCH:x IMDIV:xx IMEXP:x IMLN:x IMLOG10:x IMLOG2:x IMPOWER:xx IMPRODUCT:*r IMREAL:x IMSEC:x IMSECH:x '
    + 'IMSIN:x IMSINH:x IMSQRT:x IMSUB:xx IMSUM:*r IMTAN:x OCT2BIN:xx OCT2DEC:x OCT2HEX:xx',
  outside: 'CUBEKPIMEMBER:*r CUBEMEMBER:*r CUBEMEMBERPROPERTY:*r CUBERANKEDMEMBER:*r CUBESET:*r CUBESETCOUNT:*r CUBEVALUE:*r '
    + 'RTD:*r DDE:*r WEBSERVICE:*r FILTERXML:*r STOCKHISTORY:*r IMAGE:*r TRANSLATE:*r DETECTLANGUAGE:*r COPILOT:*r IMPORTTEXT:*r '
    + 'IMPORTCSV:*r SQL.REQUEST:*r CALL:*r REGISTER.ID:*r',
} as const;
export type Category = keyof typeof CATEGORIES;

const LOADERS: Readonly<Record<Category, () => Promise<{ readonly functions: Functions }>>> = {
  logical: () => import('./logical.ts'),
  information: () => import('./information.ts'),
  lambda: () => import('./lambda.ts'),
  math: () => import('./math.ts'),
  conditional: () => import('./conditional.ts'),
  lookup: () => import('./lookup.ts'),
  array: () => import('./array.ts'),
  grouping: () => import('./grouping.ts'),
  text: () => import('./text.ts'),
  date: () => import('./date.ts'),
  statistics: () => import('./statistics.ts'),
  smoothing: () => import('./smoothing.ts'),
  distributions: () => import('./distributions.ts'),
  financial: () => import('./financial.ts'),
  bonds: () => import('./bonds.ts'),
  engineering: () => import('./engineering.ts'),
  outside: () => import('./outside.ts'),
};

type Input = Pick<Param<unknown>, 'takes' | 'refusesRanges'>;
const categories = new Map<string, { readonly category: Category; readonly pattern: string }>();
const loaded = new Map<Category, Functions>();

function catalog() {
  if (!categories.size) {
    for (const [category, names] of Object.entries(CATEGORIES)) for (const one of names.split(' ')) {
      const [name = '', pattern = ''] = one.split(':');
      categories.set(name, { category: category as Category, pattern });
    }
  }
  return categories;
}

const INPUTS: Readonly<Record<string, Input>> = {
  v: { takes: 'value' }, r: { takes: 'range' }, a: { takes: 'array' }, l: { takes: 'lazy' }, x: { takes: 'value', refusesRanges: true },
};
const signatures = new Map<string, Signature<Input>>();
export function inputsOf(name: string): Signature<Input> | undefined {
  const pattern = catalog().get(name.toUpperCase())?.pattern;
  if (pattern === undefined) return undefined;
  let found = signatures.get(pattern);
  if (!found) {
    const [params = '', rest = 'v'] = pattern.split('*'), input = (letter: string) => entryOf(INPUTS, letter)!;
    found = { params: Array.from(params, input), rest: Array.from(rest, input) };
    signatures.set(pattern, found);
  }
  return found;
}

export const categoryOf = (name: string): Category | undefined => catalog().get(name.toUpperCase())?.category;
export const isKnownFunction = (name: string): boolean => categoryOf(name) !== undefined;
// Whether it cannot be calculated here: written in VBA, of an add-in, or asking the outside world.
export const isForeignFunction = (name: string): boolean => [undefined, 'outside'].includes(categoryOf(name));
export const functionNames = (): string[] => Object.values(CATEGORIES).flatMap((names) => names.split(' ').map((one) => one.split(':')[0]!));

// The function, if its category has been loaded.
export function findFunction(name: string): Definition | undefined {
  const category = categoryOf(name);
  return category && entryOf(loaded.get(category), name.toUpperCase());
}

export async function loadFunctions(names: Iterable<string> = functionNames()): Promise<void> {
  const wanted = new Set([...names].map(categoryOf).filter((category) => category !== undefined && !loaded.has(category)));
  await Promise.all([...wanted].map(async (category) => void loaded.set(category!, (await LOADERS[category!]()).functions)));
}
