// Calls of functions at random that mostly mean something: what each takes, and values of every such kind. Now and then an
// argument is of another kind, an error, empty or left out. For test/formulas-random.corpus.ts.
import { type Dice, pick } from './dice.ts';

// What the calls refer to, on a sheet named Data. Text that begins with = is a formula.
const E = (error: string) => ({ error });
export const DATA: Readonly<Record<string, readonly (number | string | boolean | null | { readonly error: string })[]>> = {
  A: [3, -1.5, 0, 42, 7.25, 1e-10, 123_456_789, 2, 2, 0.1],
  B: [1.2, 2.1, 2.9, 4.4, 5.1, 6.6, 6.9, 8.2, 9.1, 10.3],
  C: ['apple', 'Banana', 'cherry', 'apple', '="" ', 'a*b', '~x', 'été', 'ÜNÏ', '日本語'],
  D: [1, 59, 60, 61, 36_526, 38_411, 45_000.75, 45_351, 45_657, 2_958_465],
  E: [5, '5', true, null, E('#N/A'), 'x', false, E('#DIV/0!'), 0, 7],
  F: ['12', '1.5', '-3', '1e3', '12%', '$5', '2024-05-06', '10:30', ' 7 ', 'abc'],
  G: [null, null, null, null, null, null, null, null, null, null],
  H: [0.1, 0.2, 0.3, 0.4, 5, 5, 3, 1, 8, 8],
  I: [-100, 30, 40, 50, 20, -5, 10, 10, 0, 1],
  J: [44_000, 44_100, 44_300, 44_500, 44_700, 44_800, 44_900, 45_000, 45_100, 45_200],
  K: ['Привет', 'مرحبا', 'ไทย', '한국어', '😀x𝒳', 'ß', 'İıi', 'ﬁx', 'Ａ１ｱ', 'a\u0301e'],
  L: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10],
  M: ['Fruit', 'apple', 'pear', 'apple', 'fig', 'pear', null, 'plum', 'apple', 'fig'],
  N: ['Count', 4, 7, 2, 9, 3, 5, null, 8, 1],
  O: ['Fruit', 'apple', null, 'Count', '>3', '<9', null, null, null, null],
  P: ['Count', '>2', '<8', 'Fruit', 'p*', null, null, null, null, null],
};

const words = (text: string): readonly string[] => text.split(' ');
const NUMBERS = words('0 1 2 -1 3.7 -2.5 10 0.5 1E-8 1E+15 -123.456 1E+300 1E-300 99999 0.1 1/3 Data!A1 Data!A2 Data!A5 Data!E9 45000 255 -7');
const RANGE = 'Data!A1:A10 Data!B1:B10 Data!B1:B10 Data!L1:L10 Data!H1:H10 Data!A1:B5 Data!E1:E10 Data!G1:G4 {1,2,3,4} {5;3;9;1} Data!B3 Data!L2:L7';

// Values of each kind, as they would be typed. A kind of which there is nothing here is a mistake in the table below.
const KINDS: Readonly<Record<string, readonly string[]>> = {
  number: NUMBERS,
  small: words('0 1 2 3 0.5 -0.5 1.5 -1 2.25 -3 5 0.01 Data!B1 Data!B2 Data!A8'),
  positive: words('1 2 0.5 3.25 10 0.01 100 7 Data!B1 Data!B4 Data!A5'),
  unit: words('0 1 -1 0.5 -0.5 0.25 0.999 1E-9 Data!H1 1.1'),
  share: words('0.5 0.05 0.95 0.1 0.25 0.999 0.0001 0.3 Data!H2 Data!H1 0 1'),
  count: words('0 1 2 3 5 10 4.9 Data!L3 Data!L4 -1 12 20'),
  few: words('1 2 3 1 2 2.9 0 Data!L2'),
  digits: words('0 1 2 -1 -2 3 5 2.7 15'),
  date: [...words('45000 45351 36526 1 59 60 61 0 45657 44197.6 Data!D7 Data!D8 Data!J3 DATE(2024,2,29) DATE(2023,12,31) DATE(1999,1,31) 2958465'), '"2024-05-06"', 'Data!F7'],
  settlement: words('DATE(2020,2,29) DATE(2021,5,15) DATE(2023,12,31) DATE(2019,1,1) Data!J1 Data!J2 DATE(2020,8,30)'),
  maturity: words('DATE(2028,2,29) DATE(2031,11,15) DATE(2026,12,31) DATE(2029,8,31) Data!J10 DATE(2024,3,1)'),
  soon: words('DATE(2020,5,1) DATE(2021,9,15) DATE(2024,6,30)'),
  time: words('0.5 0.25 0.999 0 45000.75 0.123456 Data!D7 "10:30" 1.5'),
  year: words('2024 1900 2000 2023 99 0 1999 9999 2100'),
  month: words('1 2 12 0 13 -1 6 25 11.9'),
  day: words('1 29 31 0 32 -5 15 400'),
  basis: words('0 1 2 3 4'),
  frequency: words('1 2 4 2 2 3'),
  rate: words('0.05 0.1 0.08/12 0 0.0325 -0.02 0.5 Data!H1'),
  money: words('100 1000 -1000 0 250000 -350.75 97.5 Data!I2 101.25'),
  text: [...words('"apple" "" "Hello" Data!C1 Data!C6 Data!C8 Data!C9 Data!C10 Data!K1 Data!K2 Data!K4 Data!K5 Data!K6 Data!K7 Data!K8 Data!K9 Data!K10 "a,b;c" "12" 123.5 TRUE'), '"  two  words "', '"The quick brown fox"', '"line"&CHAR(10)&"two"', '"don\'t STOP o\'neill 2nd"'],
  part: [...words('"a" "l" "ll" "" "*" "?" "~*" "o" "," "П" "é" Data!C3 "A"'), '" "'],
  numeric: [...words('"12" "1.5" "-3" "1e3" "12%" "$5" "1,234.5" "(5)" "abc" "" 12.5 Data!F1 Data!F4 Data!F9 "2024-05-06" "10:30" "1/2"'), '"1 1/2"'],
  datetext: [...words('"2024-05-06" "1/2/2024" "2024-02-30" "12:30" "5-Mar-2020" "1900-02-28" "abc" Data!F7 "2024-05-06T10:30:00"'), '"March 5, 2020"', '"2024-05-06 10:30"', '"10:30 PM"'],
  pattern: words('"0.00" "#,##0" "0%" "yyyy-mm-dd" "hh:mm:ss" "0.00E+00" "@" "[h]:mm" "mmm" "dddd" "#.##" "000" "0.0,," "m/d/yy" "$0.00" "0;(0);zero" "AM/PM" "ss.00" "#%"').concat('"# ?/?"', '"d mmmm yyyy"', '"h:mm AM/PM"', '"General"'),
  logical: words('TRUE FALSE 0 1 Data!E3 Data!E7'),
  any: words('1 "a" TRUE "" Data!A1 Data!C1 Data!E1 Data!E2 Data!E3 Data!E4 Data!E5 Data!G1 1/0 NA() Data!A1:A3 {1,2}'),
  range: words(RANGE),
  numbers: words(`${RANGE} 5 "7" TRUE`),
  line: words('Data!B1:B10'), other: words('Data!L1:L10 Data!A1:A10 Data!H1:H10'), // two of the same size
  weights: words('Data!H1:H4 {0.1;0.2;0.3;0.4}'), scores: words('Data!L1:L4 {1;2;3;4}'),
  flows: words('Data!I1:I5 Data!I1:I10 {-100,60,60} {-70000,12000,15000,18000,21000}'), when: words('Data!J1:J5'), paid: words('Data!I1:I5'),
  square: words('Data!A1:B2 {1,2;3,4} {2,0;0,2} {1,2,3;0,1,4;5,6,0} {1,2;2,4} Data!B1:B1'),
  matrix: words('{1,2;3,4} Data!A1:B3 {1,2,3;4,5,6} Data!L1:L2 {5}'),
  mixed: words('Data!E1:E10 Data!C1:C10 Data!A1:C3 Data!M1:N6 {1,"a";TRUE,2} Data!L1:L5 Data!E1:E4'),
  criterion: words('">2" "apple" "a*" "<>apple" 5 "5" "" "=" "<>" "?????" TRUE ">=b" "<0" Data!C1 "~*" "*" "x" "=5" "p*" "*e*" 0 Data!G1 ">1E+2"'),
  tested: words('Data!A1:A10 Data!C1:C10 Data!E1:E10 Data!F1:F10 Data!M1:M10 Data!L1:L10 Data!G1:G10'),
  table: words('Data!L1:M10 Data!B1:D10 {1,"one";2,"two";3,"three"}'), wide: words('{1,2,3;"a","b","c"} Data!A1:D2'),
  sorted: words('Data!L1:L10 Data!B1:B10 {1,2,3,5,8} {"a";"b";"d"}'),
  sought: words('1 2 3 2.5 0 11 "b" "one" Data!A8 Data!L3 "zz" TRUE Data!G1'),
  database: words('Data!M1:N10'), field: words('"Count" "Fruit" 1 2 "count" 3'), criteria: words('Data!O1:O2 Data!P1:P2 Data!P1:P3 Data!O1:P2 Data!O4:O5 Data!P4:P5 Data!O4:P5 Data!O1:O3'),
  complex: words('"3+4i" "1-i" "i" "-2.5j" "0" 5 "1.5e2+3i" "-1" "4" "2+0i" "abc" "0.1-0.2i"'),
  binary: words('"101" "1111111111" "0" 11 "1000000000" "2" "11111111111"'), octal: words('"17" "7777777777" "0" 12 "4000000000" "8"'),
  hexadecimal: words('"FF" "a5" "FFFFFFFFFF" "0" 10 "8000000000" "G"'), places: words('1 4 10 0 2 11 6.9'),
  whole: words('0 1 5 255 511 -512 -1 1023 13.9 512 536870911 1E+12'), bits: words('0 1 5 13 255 1E+12 281474976710655 6'),
  unitname: words('"m" "ft" "km" "g" "lbm" "C" "F" "K" "J" "cal" "l" "gal" "mi" "hr" "sec" "in" "byte" "bit" "kg" "yd" "W" "HP" "Pa" "atm" "ha" "x"'),
  weekend: words('1 2 11 17 7 "0000011" "1000001" 3 "1111111" 0'), holidays: words('Data!J1:J3 45001 {45000,45001}'),
  roman: words('"XIV" "mcmxc" "" "IIII" "IX" "-V" "abc"'), radix: words('2 8 10 16 36 3 37 7'), digitstext: words('"101" "7F" "zz" 777 "0" "12"'),
  weekday: words('1 2 3 11 14 17 21 0 5 16'),
  reference: words('Data!B2 Data!B2:D5 A1 Data!C3 (Data!A1:A3,Data!C1:C2)'), address: words('"Data!A1" "Data!B2:B4" "Data!R2C1" "A1048577" "" "nothing" "Data!L:L"'),
  a1: words('TRUE FALSE 1 0'),
  code: words('65 97 128 200 255 0 256 32 1 10 160'), point: words('65 8364 128512 0 955 1114112 55296'),
  summary: words('1 2 3 4 5 6 7 8 9 10 11 109 101 103 12'), aggregate: words('1 2 4 9 12 14 15 16 17 19 13 20'), leave: words('0 4 6 7 5 2'),
  match: words('0 1 -1'), delimiter: [...words('"," "o" "-" {",",";"}'), '" "'], scale: words('1 2 3 0.5 10'),
  regular: words('"[a-z]+" "\\w+" "(.)(.)" "o" "^T" "\\d"'),
};

// The functions with what each takes: `?` may be left out, `*` comes several times. What is not here is not compared: chance,
// the time, the outside world, and what only one of the two knows.
const TAKES = `
ABS number|ACOS unit|ACOSH positive|ACOT number|ACOTH number|ASIN unit|ASINH number|ATAN number|ATAN2 small small|ATANH unit|AGGREGATE aggregate leave range few?
ARABIC roman|BASE count radix places?|CEILING number small|CEILING.MATH number small? logical?|CEILING.PRECISE number small?|ISO.CEILING number small?|COMBIN count count|COMBINA count count
COS number|COSH small|COT small|COTH small|CSC small|CSCH small|DECIMAL digitstext radix|DEGREES number|EVEN number|EXP small|FACT count|FACTDOUBLE count|FLOOR number small
FLOOR.MATH number small? logical?|FLOOR.PRECISE number small?|GCD whole whole?|INT number|LCM count count?|LN positive|LOG positive scale?|LOG10 positive|MDETERM square|MINVERSE square|MMULT matrix matrix
MOD number small|MROUND number small|MULTINOMIAL count* |MUNIT few|ODD number|PI|POWER small small|PRODUCT numbers*|QUOTIENT number small|RADIANS number|ROMAN whole few?|ROUND number digits|ROUNDDOWN number digits
ROUNDUP number digits|SEC small|SECH small|SERIESSUM small few few range|SIGN number|SIN number|SINH small|SQRT positive|SQRTPI positive|SUBTOTAL summary range*|SUM numbers*|SUMPRODUCT line other|SUMSQ numbers*
SUMX2MY2 line other|SUMX2PY2 line other|SUMXMY2 line other|TAN number|TANH small|TRUNC number digits?
ASC text|CHAR code|CLEAN text|CODE text|CONCAT any*|CONCATENATE any*|DOLLAR number digits?|EXACT text text|FIND part text few?|FINDB part text few?|FIXED number digits? logical?|LEFT text count?|LEFTB text count?
LEN text|LENB text|LOWER text|MID text few count|MIDB text few count|NUMBERVALUE numeric|PROPER text|REPLACE text few count text|REPLACEB text few count text|REPT text count|RIGHT text count?|RIGHTB text count?
SEARCH part text few?|SEARCHB part text few?|SUBSTITUTE text part text few?|T any|TEXT number pattern|TEXTJOIN delimiter logical mixed*|TEXTAFTER text part few?|TEXTBEFORE text part few?|TEXTSPLIT text delimiter
TRIM text|UNICHAR point|UNICODE text|UPPER text|VALUE numeric|ENCODEURL text|ROT13 text|JIS text|REGEXTEST text regular|REGEXREPLACE text regular text|REGEXEXTRACT text regular
DATE year month day|DATEDIF date date dateunit|DATEVALUE datetext|DAY date|DAYS date date|DAYS360 date date logical?|EDATE date small|EOMONTH date small|HOUR time|ISOWEEKNUM date|MINUTE time|MONTH date
NETWORKDAYS date date holidays?|NETWORKDAYS.INTL date date weekend? holidays?|SECOND time|TIME count month day|TIMEVALUE datetext|WEEKDAY date weekday?|WEEKNUM date weekday?|WORKDAY date small holidays?
WORKDAY.INTL date small weekend? holidays?|YEAR date|YEARFRAC date date basis?
AVEDEV numbers*|AVERAGE numbers*|AVERAGEA any*|CORREL line other|COUNT any*|COUNTA any*|COVAR line other|COVARIANCE.P line other|COVARIANCE.S line other|DEVSQ numbers*|FISHER unit|FISHERINV small|FORECAST number line other
FORECAST.LINEAR number line other|FREQUENCY range range|GEOMEAN numbers*|GROWTH line other? number?|HARMEAN numbers*|INTERCEPT line other|KURT numbers*|LARGE range few|LINEST line other? logical? logical?
LOGEST line other? logical? logical?|MAX numbers*|MAXA any*|MEDIAN numbers*|MIN numbers*|MINA any*|MODE numbers*|MODE.SNGL numbers*|MODE.MULT numbers*|PEARSON line other|PERCENTILE range share|PERCENTILE.EXC range share
PERCENTILE.INC range share|PERCENTRANK range small few?|PERCENTRANK.EXC range small few?|PERCENTRANK.INC range small few?|PERMUT count count|PERMUTATIONA count count|PROB scores weights few few?|QUARTILE range basis
QUARTILE.EXC range basis|QUARTILE.INC range basis|RANK small Rrange logical?|RANK.AVG small Rrange logical?|RANK.EQ small Rrange logical?|RSQ line other|SKEW numbers*|SKEW.P numbers*|SLOPE line other|SMALL range few
STANDARDIZE number number positive|STDEV numbers*|STDEV.P numbers*|STDEV.S numbers*|STDEVA any*|STDEVP numbers*|STDEVPA any*|STEYX line other|TREND line other? number? logical?|TRIMMEAN range share|VAR numbers*
VAR.P numbers*|VAR.S numbers*|VARA any*|VARP numbers*|VARPA any*
BETA.DIST share positive positive logical|BETA.INV share positive positive|BETADIST share positive positive|BETAINV share positive positive|BINOM.DIST count count share logical|BINOM.DIST.RANGE count share count count?
BINOM.INV count share share|BINOMDIST count count share logical|CHIDIST small count|CHIINV share count|CHISQ.DIST small count logical|CHISQ.DIST.RT small count|CHISQ.INV share count|CHISQ.INV.RT share count
CHISQ.TEST scores scores|CONFIDENCE share positive count|CONFIDENCE.NORM share positive count|CONFIDENCE.T share positive count|CRITBINOM count share share|EXPON.DIST small positive logical|EXPONDIST small positive logical
F.DIST small count count logical|F.DIST.RT small count count|F.INV share count count|F.INV.RT share count count|F.TEST line other|FDIST small count count|FINV share count count|FTEST line other|GAMMA small
GAMMA.DIST small positive positive logical|GAMMA.INV share positive positive|GAMMADIST small positive positive logical|GAMMAINV share positive positive|GAMMALN positive|GAMMALN.PRECISE positive|GAUSS small
HYPGEOM.DIST few few count count logical|HYPGEOMDIST few few count count|LOGINV share small positive|LOGNORM.DIST positive small positive logical|LOGNORM.INV share small positive|LOGNORMDIST positive small positive
NEGBINOM.DIST count count share logical|NEGBINOMDIST count count share|NORM.DIST small small positive logical|NORM.INV share small positive|NORM.S.DIST small logical|NORM.S.INV share|NORMDIST small small positive logical
NORMINV share small positive|NORMSDIST small|NORMSINV share|PHI small|POISSON count positive logical|POISSON.DIST count positive logical|T.DIST small count logical|T.DIST.2T small count|T.DIST.RT small count
T.INV share count|T.INV.2T share count|T.TEST line other few few|TDIST small count few|TINV share count|TTEST line other few few|WEIBULL positive positive positive logical|WEIBULL.DIST positive positive positive logical
Z.TEST line small positive?|ZTEST line small positive?
CUMIPMT rate count money few count basis|CUMPRINC rate count money few count basis|DB money money count few month?|DDB money money count few scale?|DOLLARDE small count|DOLLARFR small count|EFFECT rate count
FV rate count money money? logical?|FVSCHEDULE money weights|IPMT rate few count money money? logical?|IRR flows rate?|ISPMT rate few count money|MIRR flows rate rate|NOMINAL rate count|NPER rate money money money? logical?
NPV rate flows*|PDURATION rate positive positive|PMT rate count money money? logical?|PPMT rate few count money money? logical?|PV rate count money money? logical?|RATE count money money money? logical?|RRI count money money
SLN money money count|SYD money money count few|VDB money money count few count scale? logical?|XIRR paid when rate?|XNPV rate paid when
ACCRINT settlement soon maturity rate money frequency basis?|ACCRINTM settlement maturity rate money basis?|AMORDEGRC money settlement soon money few rate basis?|AMORLINC money settlement soon money few rate basis?
COUPDAYBS settlement maturity frequency basis?|COUPDAYS settlement maturity frequency basis?|COUPDAYSNC settlement maturity frequency basis?|COUPNCD settlement maturity frequency basis?|COUPNUM settlement maturity frequency basis?
COUPPCD settlement maturity frequency basis?|DISC settlement maturity money money basis?|DURATION settlement maturity rate rate frequency basis?|INTRATE settlement maturity money money basis?
MDURATION settlement maturity rate rate frequency basis?|PRICE settlement maturity rate rate money frequency basis?|PRICEDISC settlement maturity rate money basis?|PRICEMAT settlement maturity settlement rate rate basis?
RECEIVED settlement maturity money rate basis?|TBILLEQ settlement soon rate|TBILLPRICE settlement soon rate|TBILLYIELD settlement soon money|YIELD settlement maturity rate money money frequency basis?
YIELDDISC settlement maturity money money basis?|YIELDMAT settlement maturity settlement rate money basis?|ODDLPRICE maturity maturity settlement rate rate money frequency basis?|ODDLYIELD maturity maturity settlement rate money money frequency basis?
BESSELI small few|BESSELJ small few|BESSELK positive few|BESSELY positive few|BIN2DEC binary|BIN2HEX binary places?|BIN2OCT binary places?|BITAND bits bits|BITLSHIFT bits few|BITOR bits bits|BITRSHIFT bits few
BITXOR bits bits|COMPLEX small small|CONVERT number unitname unitname|DEC2BIN whole places?|DEC2HEX whole places?|DEC2OCT whole places?|DELTA small small?|ERF small small?|ERF.PRECISE small|ERFC small|ERFC.PRECISE small
GESTEP number number?|HEX2BIN hexadecimal places?|HEX2DEC hexadecimal|HEX2OCT hexadecimal places?|IMABS complex|IMAGINARY complex|IMARGUMENT complex|IMCONJUGATE complex|IMCOS complex|IMCOSH complex|IMCOT complex
IMCSC complex|IMCSCH complex|IMDIV complex complex|IMEXP complex|IMLN complex|IMLOG10 complex|IMLOG2 complex|IMPOWER complex small|IMPRODUCT complex*|IMREAL complex|IMSEC complex|IMSECH complex|IMSIN complex
IMSINH complex|IMSQRT complex|IMSUB complex complex|IMSUM complex*|IMTAN complex|OCT2BIN octal places?|OCT2DEC octal|OCT2HEX octal places?
ADDRESS few few few? a1? text?|AREAS reference|COLUMN reference|COLUMNS reference|HLOOKUP sought wide few logical?|INDEX matrix few few?|INDIRECT address a1?|LOOKUP sought sorted|MATCH sought sorted match?
OFFSET reference few few few? few?|ROW reference|ROWS reference|TRANSPOSE matrix|VLOOKUP sought table few logical?|XLOOKUP sought line other text? match?|XMATCH sought sorted match?|CHOOSE few any any any?
FILTER line filtered text?|SORT range few? match?|SORTBY line other match?|UNIQUE mixed logical? logical?|TAKE matrix small small?|DROP matrix match match?|TOCOL mixed few? logical?|TOROW mixed few? logical?|EXPAND matrix count count any?
CHOOSECOLS matrix few*|CHOOSEROWS matrix few*|HSTACK matrix*|VSTACK matrix*|WRAPCOLS line few any?|WRAPROWS line few any?|SEQUENCE few few? small? small?
ERROR.TYPE any|ISBLANK any|ISERR any|ISERROR any|ISEVEN number|ISLOGICAL any|ISNA any|ISNONTEXT any|ISNUMBER any|ISODD number|ISREF any|ISTEXT any|N any|TYPE any
AND any*|OR any*|XOR any*|NOT any|IF any any? any?|IFERROR any any|IFNA any any|IFS any any|SWITCH any any any
AVERAGEIF tested criterion Dline?|AVERAGEIFS line tested criterion|COUNTBLANK mixed|COUNTIF tested criterion|COUNTIFS tested criterion|MAXIFS line tested criterion|MINIFS line tested criterion|SUMIF tested criterion Dline?
SUMIFS line tested criterion|DAVERAGE database field criteria|DCOUNT database field criteria|DCOUNTA database field criteria|DGET database field criteria|DMAX database field criteria|DMIN database field criteria
DPRODUCT database field criteria|DSTDEV database field criteria|DSTDEVP database field criteria|DSUM database field criteria|DVAR database field criteria|DVARP database field criteria
`;
const MORE: Readonly<Record<string, readonly string[]>> = {
  dateunit: words('"y" "m" "d" "md" "ym" "yd" "x"'), Rrange: words('Data!L1:L10 Data!A1:A10 Data!B1:B10 Data!H1:H10'), Dline: words('Data!B1:B10 Data!A1:A10 Data!B1'),
  filtered: words('Data!L1:L10>4 Data!A1:A10=2 Data!L1:L10>99 Data!E1:E10'),
};
const valuesOf = (kind: string): readonly string[] => { const values = MORE[kind] ?? KINDS[kind]; if (!values) throw new Error(`What is a ${kind}?`); return values; };

export const FUNCTIONS: ReadonlyMap<string, readonly string[]> = new Map(TAKES.split(/[|\n]/).map((one) => one.trim()).filter(Boolean).map((one) => { const [name = '', ...kinds] = one.split(' '); return [name, kinds]; }));

// Every value of any kind.
const ALL = Object.keys(KINDS).flatMap((kind) => KINDS[kind]!);

// One call. `odd`: of how many arguments one is not what the function takes.
export function callOf(name: string, roll: Dice, odd = 9): string {
  const args: string[] = [];
  for (const kind of FUNCTIONS.get(name)!) {
    const plain = kind.replace(/[?*]$/, '');
    if (kind.endsWith('?') && roll(5) < 2) break;
    const count = kind.endsWith('*') ? 1 + roll(3) : 1;
    for (let i = 0; i < count; i++) args.push(roll(odd) ? pick(roll, valuesOf(plain)) : roll(6) ? pick(roll, ALL) : '');
  }
  return `${name}(${args.join(',')})`;
}

// Calls within calls, with operators between them.
export function formulaOf(roll: Dice, depth = 2): string {
  const names = [...FUNCTIONS.keys()], call = callOf(pick(roll, names), roll, 20);
  if (!depth || roll(4) === 0) return call;
  const inner = formulaOf(roll, depth - 1);
  switch (roll(5)) {
    case 0: return `${call}${pick(roll, words('+ - * / ^ & = < >= <>'))}${inner}`;
    case 1: return `IFERROR(${inner},${call})`;
    case 2: return `SUM(${inner},${call})`;
    case 3: return `IF(${inner}>${pick(roll, NUMBERS)},${call},${pick(roll, NUMBERS)})`;
    default: return call.includes('(') && call.includes(',') ? call.replace(/\(([^(),{]*),/, () => `(${inner},`) : `${call}&${inner}`;
  }
}
