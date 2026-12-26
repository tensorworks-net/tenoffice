// The functions of Numbers by the numbers that its files have for them. Nobody has published these: they were read off formulas in files
// that say beside them what they are, and the first 167 being in alphabetical order gave the few that were missing.
const FROM: readonly (readonly [first: number, names: string])[] = [
  [1, 'ABS ACCRINT ACCRINTM ACOS ACOSH ADDRESS AND AREAS ASIN ASINH ATAN ATAN2 ATANH AVEDEV AVERAGE AVERAGEA CEILING CHAR CHOOSE CLEAN CODE COLUMN COLUMNS COMBIN '
    + 'CONCATENATE CONFIDENCE CORREL COS COSH COUNT COUNTA COUNTBLANK COUNTIF COUPDAYBS COUPDAYS COUPDAYSNC COUPNUM COVAR DATE DATEDIF DAY DB DDB DEGREES DISC DOLLAR '
    + 'EDATE EVEN EXACT EXP FACT FALSE FIND FIXED FLOOR FORECAST FV GCD HLOOKUP HOUR HYPERLINK IF INDEX INDIRECT INT INTERCEPT IPMT IRR ISBLANK ISERROR ISEVEN ISODD '
    + 'ISPMT LARGE LCM LEFT LEN LN LOG LOG10 LOOKUP LOWER MATCH MAX MAXA MEDIAN MID MIN MINA MINUTE MIRR MOD MODE MONTH MROUND NOT NOW NPER NPV ODD OFFSET OR '
    + 'PERCENTILE PI PMT POISSON POWER PPMT PRICE PRICEDISC PRICEMAT PROB PRODUCT PROPER PV QUOTIENT RADIANS RAND RANDBETWEEN RANK RATE REPLACE REPT RIGHT ROMAN ROUND '
    + 'ROUNDDOWN ROUNDUP ROW ROWS SEARCH SECOND SIGN SIN SINH SLN SLOPE SMALL SQRT STDEV STDEVA STDEVP STDEVPA SUBSTITUTE SUMIF SUMPRODUCT SUMSQ SYD T TAN TANH TIME '
    + 'TIMEVALUE TODAY TRIM TRUE TRUNC UPPER VALUE VAR VARA VARP VARPA VDB VLOOKUP WEEKDAY YEAR SUM'],
  [185, 'EFFECT NOMINAL NORMDIST NORMSDIST NORMINV NORMSINV YIELD YIELDDISC YIELDMAT BONDDURATION BONDMDURATION ERF ERFC STANDARDIZE INTRATE RECEIVED CUMIPMT CUMPRINC '
    + 'EOMONTH WORKDAY MONTHNAME WEEKNUM DUR2HOURS DUR2MINUTES DUR2SECONDS DUR2DAYS DUR2WEEKS DURATION EXPONDIST YEARFRAC ZTEST SUMX2MY2 SUMX2PY2 SUMXMY2 SQRTPI '
    + 'TRANSPOSE DEVSQ FREQUENCY DELTA FACTDOUBLE GESTEP PERCENTRANK GAMMALN DATEVALUE GAMMADIST GAMMAINV SUMIFS AVERAGEIFS COUNTIFS AVERAGEIF IFERROR DAYNAME BESSELJ '
    + 'BESSELY LOGNORMDIST LOGINV TDIST BINOMDIST NEGBINOMDIST FDIST PERMUT CHIDIST CHITEST TTEST QUARTILE MULTINOMIAL CRITBINOM BASETONUM NUMTOBASE TINV CONVERT CHIINV '
    + 'FINV BETADIST BETAINV NETWORKDAYS DAYS360 HARMEAN GEOMEAN DEC2HEX DEC2BIN DEC2OCT BIN2HEX BIN2DEC BIN2OCT OCT2BIN OCT2DEC OCT2HEX HEX2BIN HEX2DEC HEX2OCT LINEST '
    + 'DUR2MILLISECONDS STRIPDURATION'],
  [280, 'INTERSECT.RANGES'], [285, 'UNION.RANGES SERIESSUM POLYNOMIAL WEIBULL'],
  [298, 'STOCK STOCKH CURRENCY CURRENCYH CURRENCYCONVERT CURRENCYCODE ISNUMBER ISTEXT ISDATE'], [309, 'MAXIFS MINIFS XIRR XNPV IFS XLOOKUP'],
  [316, 'SUBTOTAL COUNTMATCHES TEXTBEFORE TEXTBETWEEN TEXTAFTER REGEX'], [323, 'FORMULATEXT'], [328, 'TEXTJOIN'],
];
const ONLY_IN_CHARTS = 175;                // around the places of a chart's values
const NAMES: ReadonlyMap<number, string> = new Map(FROM.flatMap(([first, names]) => names.split(' ').map((name, i) => [first + i, name] as const)));

export const isNamed = (id: number): boolean => NAMES.has(id) || id === ONLY_IN_CHARTS;
export const functionName = (id: number): string => NAMES.get(id) ?? 'CHART';

// Excel has some of them under another name, or none but a way to say the same: there a duration is a number of days.
const days = (parts: readonly string[], sizes: readonly string[]): string => parts.map((part, i) => (part && part !== '0' ? `${part}${sizes[i] ?? ''}` : '')).filter(Boolean).join('+') || '0';
const IN_EXCEL = new Map<string, string | ((parts: readonly string[]) => string)>(Object.entries({
  BONDDURATION: 'DURATION', BONDMDURATION: 'MDURATION', BASETONUM: 'DECIMAL', NUMTOBASE: 'BASE',
  DURATION: (parts: readonly string[]) => `(${days(parts, ['*7', '', '/24', '/1440', '/86400', '/86400000'])})`,
  STRIPDURATION: ([value = '0']: readonly string[]) => value,
  DUR2WEEKS: ([value = '0']: readonly string[]) => `(${value})/7`, DUR2DAYS: ([value = '0']: readonly string[]) => `(${value})*1`, DUR2HOURS: ([value = '0']: readonly string[]) => `(${value})*24`, DUR2MINUTES: ([value = '0']: readonly string[]) => `(${value})*1440`,
  DUR2SECONDS: ([value = '0']: readonly string[]) => `(${value})*86400`, DUR2MILLISECONDS: ([value = '0']: readonly string[]) => `(${value})*86400000`,
  DAYNAME: ([value = '1']: readonly string[]) => `TEXT(${value},"dddd")`, MONTHNAME: ([value = '1']: readonly string[]) => `TEXT(DATE(2000,${value},1),"mmmm")`,
}));

export function callOf(id: number, parts: readonly string[], ownNames = false): string {
  const name = functionName(id), other = ownNames ? undefined : IN_EXCEL.get(name);
  return typeof other === 'function' ? other(parts) : `${other ?? name}(${parts.join(',')})`;
}
