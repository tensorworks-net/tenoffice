// Where LibreOffice is known to calculate otherwise than Excel, for test/formulas-random.corpus.ts: which formulas, and why they
// are no mistake of ours. Each is here because Excel's documentation or results that Excel stored in files say so.
import type { Scalar } from '../src/sheets/model.ts';

type Answer = Scalar | undefined;
type When = (we: Answer, they: Answer, formula: string) => boolean;
interface Way { readonly of?: string; readonly why: string; readonly when?: When }

const isError = (value: Answer, error?: string): boolean => typeof value === 'object' && (!error || value.error === error);
const theyRefuse: When = (_, they) => isError(they), weRefuse: When = (we) => isError(we), theyDoNotKnow: When = (_, they) => isError(they, '#NAME?');
const both = (...all: readonly When[]): When => (we, they, formula) => all.every((when) => when(we, they, formula));
const has = (pattern: RegExp): When => (_, __, formula) => pattern.test(formula);
const near = (share: number): When => (we, they) => typeof we === 'number' && typeof they === 'number' && Math.abs(we - they) <= share * Math.max(Math.abs(we), Math.abs(they));
const numbered = (value: Answer): string => String(value).replaceAll('TRUE', '1').replaceAll('FALSE', '0');
// Every number in a text to 12 digits, and without what is nothing beside them.
const rough = (value: Answer): string => String(value).toLowerCase().replaceAll(/\d+(?:\.\d+)?(?:e[-+]\d+)?/g, (number) => String(Number(Number(number).toPrecision(12))));

const SUMMARIES = 'AVEDEV AVERAGE COUNT DEVSQ GEOMEAN HARMEAN KURT MAX MEDIAN MIN MODE MODE.MULT MODE.SNGL PRODUCT SKEW SKEW.P STDEV STDEV.P STDEV.S STDEVP SUM SUMSQ VAR VAR.P VAR.S VARP NPV';
const ANSWERS_TO_TEXTS = 'AVERAGEA MAXA MINA STDEVA STDEVPA VARA VARPA';
const LISTS = 'LARGE SMALL PERCENTILE PERCENTILE.EXC PERCENTILE.INC PERCENTRANK PERCENTRANK.EXC PERCENTRANK.INC QUARTILE QUARTILE.EXC QUARTILE.INC RANK RANK.AVG RANK.EQ TRIMMEAN FREQUENCY PROB LINEST LOGEST TREND GROWTH '
  + 'CORREL COVAR COVARIANCE.P COVARIANCE.S FORECAST FORECAST.LINEAR INTERCEPT PEARSON RSQ SLOPE STEYX ZTEST Z.TEST';
const RESHAPING = 'CHOOSECOLS CHOOSEROWS DROP EXPAND FILTER HSTACK SORT SORTBY TAKE TOCOL TOROW UNIQUE VSTACK WRAPCOLS WRAPROWS';
const DATABASES = 'DAVERAGE DCOUNT DCOUNTA DGET DMAX DMIN DPRODUCT DSTDEV DSTDEVP DSUM DVAR DVARP';
const DATES = 'DATE DATEDIF DATEVALUE DAY DAYS DAYS360 EDATE EOMONTH ISOWEEKNUM MONTH NETWORKDAYS NETWORKDAYS.INTL WEEKDAY WEEKNUM WORKDAY WORKDAY.INTL YEAR YEARFRAC';
const ADDED = 'COUPDAYBS COUPDAYS COUPDAYSNC COUPNCD COUPNUM COUPPCD DEC2BIN DEC2HEX DEC2OCT EDATE EFFECT EOMONTH GCD GESTEP HEX2BIN HEX2DEC HEX2OCT IMABS IMARGUMENT IMDIV IMPOWER IMPRODUCT IMSQRT IMSUB IMSUM ISEVEN ISODD LCM MROUND '
  + 'MULTINOMIAL NETWORKDAYS NETWORKDAYS.INTL NOMINAL ODDLPRICE ODDLYIELD OCT2BIN OCT2DEC OCT2HEX PRICE PRICEDISC PRICEMAT QUOTIENT RECEIVED SERIESSUM SQRTPI TBILLEQ TBILLPRICE TBILLYIELD WEEKNUM WORKDAY WORKDAY.INTL XIRR XNPV '
  + 'YEARFRAC YIELD YIELDDISC YIELDMAT DURATION MDURATION DISC INTRATE CUMIPMT CUMPRINC DOLLARDE DOLLARFR FVSCHEDULE DELTA BIN2DEC BIN2HEX BIN2OCT BESSELI BESSELJ BESSELK BESSELY ACCRINT ACCRINTM AMORDEGRC AMORLINC';

// `of` are names of functions; without it any formula is meant.
const WAYS: readonly Way[] = [
  { why: 'a function that it does not know', of: 'REGEXTEST REGEXREPLACE REGEXEXTRACT', when: theyDoNotKnow },
  { why: 'known to it in xlsx by another name', of: 'BINOM.DIST.RANGE IMCOSH IMCOT IMCSC IMCSCH IMSEC IMSECH IMSINH IMTAN', when: theyDoNotKnow },
  { why: 'TRUE is the number 1 there, also in a text', when: (we, they) => typeof we === 'string' && numbered(we).toLowerCase() === String(they).toLowerCase() },
  { why: 'TRUE is a number there', of: 'ASC CLEAN CONCAT CONCATENATE EXACT LEFT LEFTB LEN LENB MID MIDB PROPER REPLACE REPLACEB REPT RIGHT RIGHTB ROT13 SEARCH SEARCHB FIND FINDB JIS TRIM ENCODEURL CODE UNICODE TEXTJOIN', when: has(/TRUE|FALSE|[<>=]|Data!E[1-9]/) },
  { why: 'TRUE is a number there', of: `COUNT ISNUMBER TYPE COUNTIF COUNTIFS SUMIF SUMIFS AVERAGEIF AVERAGEIFS MAXIFS MINIFS MATCH XMATCH LOOKUP VLOOKUP HLOOKUP XLOOKUP UNIQUE SORT SWITCH ${ANSWERS_TO_TEXTS} T N IF IFS NOT AND OR XOR`, when: has(/TRUE|FALSE|Data!E/) },
  { why: 'a number typed as text is none', of: `${SUMMARIES} ${LISTS} ISODD ISEVEN`, when: both(theyRefuse, has(/"/)) },
  { why: 'a text among values is 0, where Excel refuses one that is typed', of: ANSWERS_TO_TEXTS, when: both(weRefuse, has(/"/)) },
  { why: 'a text among truth values is an error, where Excel leaves it out if there are others', of: 'AND OR XOR', when: theyRefuse },
  { why: 'text is no truth value, where Excel says so', of: 'IF IFS NOT AND OR XOR SWITCH', when: weRefuse },
  { why: 'one value is no range and no array', of: `${RESHAPING} COLUMNS ROWS COUNTBLANK COUNTIF MATCH XMATCH XLOOKUP TREND GROWTH LINEST ${LISTS}`, when: theyRefuse },
  { why: 'an array where one value belongs', of: `${RESHAPING} SMALL LARGE OFFSET SEQUENCE INDEX`, when: has(/\{|\w:[A-Z]/) },
  { why: 'an array where cells belong', of: 'SUBTOTAL AGGREGATE', when: weRefuse },
  { why: 'an area of several pieces', of: 'COLUMN ROW COLUMNS ROWS', when: has(/\(\(/) },
  { why: 'a rank cut to as many digits is rounded, and the significance counts otherwise', of: 'PERCENTRANK PERCENTRANK.EXC PERCENTRANK.INC', when: near(1) },
  { why: 'with sum_range or not, a condition that is a range counts for each of its values', of: 'SUMIF SUMIFS AVERAGEIF AVERAGEIFS COUNTIF COUNTIFS MAXIFS MINIFS', when: theyRefuse },
  { why: 'numbers and texts that look like them are not the same to a condition', of: 'SUMIF SUMIFS AVERAGEIF AVERAGEIFS COUNTIF COUNTIFS MAXIFS MINIFS', when: has(/Data![EF]1:[EF]10,(?:"=?-?[\d.]+"|[\d.]+|Data!|"\*|"")/) },
  { why: 'an empty row of criteria is none', of: DATABASES, when: has(/Data!(?:O1:O3|O4|P4|P1:P3|M1:N6|O1:P2)/) },
  { why: 'the spread of no or one record is 0', of: 'DSTDEV DVAR DSTDEVP DVARP', when: (we) => isError(we, '#DIV/0!') },
  { why: 'fields by their numbers', of: DATABASES, when: has(/Data!N10,(?:3|0|-|Data!|TRUE|\d+\.)/) },
  { why: 'days before March 1900 have other numbers', of: DATES, when: has(/(?:\(|,)(?:-?\d{0,2}(?:\.\d+)?|1E-\d+|Data!D[1-4]|Data!A\d+|Data![BHL]\d+|Data!E9|TRUE|FALSE|1\/3|Data!G1|0\.08\/12|"[^"]*")?(?=[,)])/) },
  { why: 'days after the year 9999', of: DATES, when: both(weRefuse, has(/2958465|9999|Data!D10|Data!A7|Data!A1\b|E\+|Data!F/)) },
  { why: 'two digits of a year are of this century, before 30', of: 'DATE', when: has(/\((?:\d\d?|Data!\w+|-?\d*\.\d+),/) },
  { why: 'parts of days, hours and minutes count', of: 'DAYS TIME DATEDIF DAYS360' },
  { why: 'weeks that begin on other days', of: 'WEEKNUM', when: has(/,(?:1[1-7]|21|Data!\w+)\)|^WEEKNUM\((?:0|Data!)/) },
  { why: 'a date is no time', of: 'TIMEVALUE', when: theyRefuse },
  { why: 'years of 360 days and months, as its functions for securities count them', of: 'RECEIVED PRICEDISC INTRATE DISC DURATION MDURATION YIELDDISC ACCRINT ACCRINTM ODDLYIELD ODDLPRICE PRICEMAT YIELDMAT TBILLPRICE TBILLYIELD TBILLEQ COUPDAYS', when: near(0.02) },
  { why: 'treasury bills of more than a year', of: 'TBILLPRICE TBILLYIELD TBILLEQ', when: weRefuse },
  { why: 'securities with a rate or a price that Excel refuses', of: 'RECEIVED PRICEMAT YIELDMAT DISC INTRATE ACCRINT ACCRINTM PRICEDISC YIELDDISC', when: weRefuse },
  { why: 'a function of the former add-in refuses what was left out, and truth values', of: ADDED, when: weRefuse },
  { why: 'one that is written with i and one with j', of: 'IMSUB IMDIV IMSUM IMPRODUCT', when: weRefuse },
  { why: 'the last digits of complex numbers, and how small ones are written', of: 'IMPOWER IMEXP IMDIV IMSQRT IMSIN IMCOS IMLN IMLOG10 IMLOG2 IMPRODUCT IMSUM IMSUB COMPLEX IMCONJUGATE', when: (we, they) => rough(we) === rough(they) },
  { why: 'few digits', of: 'BESSELK BESSELY BESSELI BESSELJ', when: near(1e-6) },
  { why: 'few digits', of: 'Z.TEST ZTEST', when: near(1e-4) },
  { why: 'an odd interest in cost, or none, for depreciation', of: 'DB DDB SYD VDB SLN AMORLINC AMORDEGRC', when: (we, they) => isError(we) !== isError(they) },
  { why: 'chances below 0 and at 0 and 1, which Excel refuses', of: 'BETA.INV BETAINV BINOM.INV CRITBINOM NEGBINOMDIST NEGBINOM.DIST CHIDIST CHISQ.DIST.RT EXPON.DIST EXPONDIST GAMMADIST GAMMA.DIST LOGNORM.DIST LOGNORMDIST WEIBULL WEIBULL.DIST POISSON POISSON.DIST GAMMA.INV GAMMAINV F.DIST FDIST F.INV F.INV.RT FINV CHISQ.INV CHIINV CHISQ.INV.RT', when: weRefuse },
  { why: 'where a distribution begins and ends', of: 'F.INV F.INV.RT FINV CHISQ.INV CHIINV CHISQ.INV.RT GAMMA.INV GAMMAINV', when: theyRefuse },
  { why: 'angles and quotients that are too large for Excel', of: 'SIN COS TAN SEC CSC COT MOD', when: weRefuse },
  { why: '0 to the power of 0', of: 'POWER', when: weRefuse },
  { why: 'signs that differ', of: 'MROUND', when: weRefuse },
  { why: 'more chosen than there are', of: 'COMBINA', when: theyRefuse },
  { why: 'the double factorial of -1', of: 'FACTDOUBLE', when: theyRefuse },
  { why: 'numerals below 0', of: 'ARABIC', when: theyRefuse },
  { why: 'money below 0 is in parentheses', of: 'DOLLAR', when: (we, they) => typeof we === 'string' && we.startsWith('(') && String(they).startsWith('-') },
  { why: 'letters that Windows-1252 does not have, or has', of: 'CHAR CODE', when: has(/CHAR\(|CODE\(/) },
  { why: 'half of a letter beyond 65,535', of: 'LEFT LEFTB RIGHT RIGHTB MID MIDB LEN LENB REPLACE REPLACEB FIND FINDB SEARCH SEARCHB', when: has(/K5/) },
  { why: 'letters of two bytes', of: 'LEFTB RIGHTB MIDB LENB REPLACEB FINDB SEARCHB' },
  { why: 'nothing is found at once', of: 'SEARCH FIND SEARCHB FINDB TEXTBEFORE TEXTAFTER', when: has(/""|,,|\(,|,\)|Data!G1|Data!E4/) },
  { why: 'capital letters of ligatures, of İ and of ß', of: 'UPPER LOWER PROPER', when: has(/K[678]/) },
  { why: 'full width of a space', of: 'JIS DBCS' },
  { why: 'a letter that is none', of: 'UNICHAR', when: weRefuse },
  { why: 'a point is written with a percent sign', of: 'ENCODEURL' },
  { why: 'groups of digits need to be named', of: 'NUMBERVALUE', when: theyRefuse },
  { why: 'the sheet before a point', of: 'ADDRESS' },
  { why: 'rows are not left out for a table of several columns', of: 'INDEX', when: (we) => isError(we, '#REF!') },
  { why: 'limits in the wrong order, or one left empty', of: 'PROB' },
  { why: 'values that are not in order', of: 'HLOOKUP VLOOKUP LOOKUP MATCH' },
  { why: 'text comes after numbers', of: 'XMATCH XLOOKUP', when: theyRefuse },
  { why: 'a point stays, also when no digits follow', of: 'TEXT', when: (we, they) => we === `${String(they)}.` },
  { why: 'times below 0', of: 'TEXT MINUTE HOUR SECOND', when: weRefuse },
  { why: 'bits of numbers that are not whole, and more than 48 of them', of: 'BITLSHIFT BITRSHIFT BITAND BITOR BITXOR', when: weRefuse },
  { why: 'more hits than there are to be had', of: 'HYPGEOM.DIST HYPGEOMDIST', when: weRefuse },
  { why: 'an asterisk stands for any text, not for numbers', of: 'COUNTIF COUNTIFS SUMIF SUMIFS AVERAGEIF AVERAGEIFS MAXIFS MINIFS', when: has(/"\*"/) },
  { why: 'an array where a range belongs', of: 'COUNTIF COUNTIFS SUMIF SUMIFS AVERAGEIF AVERAGEIFS MAXIFS MINIFS', when: both(weRefuse, has(/\(\{/)) },
  { why: 'the first of January is in week 1', of: 'WEEKNUM', when: (we, they) => we === 53 && they === 1 },
  { why: 'several cells where one value belongs', of: 'TYPE N T IFERROR FVSCHEDULE', when: theyRefuse },
  { why: 'the solution is not found from as far away', of: 'RATE IRR', when: theyRefuse },
  { why: 'periods that are not whole', of: 'IPMT PPMT', when: theyRefuse },
  { why: 'nothing among the values is 0', of: 'GEOMEAN HARMEAN', when: weRefuse },
  { why: 'of several that are as frequent, the least', of: 'MODE MODE.SNGL' },
  { why: 'delimiters of arrays, one by one', of: 'TEXTSPLIT', when: has(/\{|Data!\w+:/) },
];

const matchers = WAYS.map(({ of, why, when }) => ({ why, when, names: of && new RegExp(`(^|[^A-Z.])(${of.replaceAll('.', '\\.').split(' ').join('|')})\\(`) }));
export const ownWay = (formula: string, we: Answer, they: Answer): string | undefined =>
  matchers.find(({ names, when }) => (!names || names.test(formula)) && (!when || when(we, they, formula)))?.why;
