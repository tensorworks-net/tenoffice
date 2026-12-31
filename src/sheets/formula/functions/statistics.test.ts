import { expect, test } from 'vitest';
import { type Cases, results } from '../testing.ts';

const check = async (cases: Cases, cells?: Parameters<typeof results>[1]) => expect(await results(cases, cells)).toEqual(cases);

const column = (letter: string, values: readonly (number | string | boolean)[]) => Object.fromEntries(values.map((value, i) => [`${letter}${i + 1}`, value]));

test('A functions count text in references, but only AVERAGEA counts text in arrays', () => check({
  'AVERAGEA({1,"hi",FALSE,TRUE,3})': 4 / 3, 'AVERAGEA({"3","7"})': 0, 'AVERAGEA(A1,4)': 2,
  'MAXA({-1,"abc"})': -1, 'MINA({2,"abc"})': 2, 'MAXA(-1,A1)': 0, 'MINA(2,A1)': 0,
  'STDEVPA(A1,{1,"one";2,"two";3,"three"})': Math.sqrt(1.25),
  'STDEVA({1,"hi",TRUE,3})': Math.sqrt(2), 'VARA({1,"hi",TRUE,3})': 2, 'VARPA({1,"hi",TRUE,3})': 1,
  'STDEVPA({"2","3"})': '#DIV/0!', 'VARPA({1,TRUE;2,FALSE;3,TRUE})': 2 / 3,
}, { A1: 'apple' }));

test('averages and spreads', () => check({
  'AVERAGE(A1:A7)': 5, 'AVERAGEA(A1:A7)': 26 / 7, 'AVERAGE(B1)': '#DIV/0!', 'COUNT(A1:A7,"3",TRUE)': 7, 'COUNTA(A1:A9)': 7, 'MAX(A1:A7)': 10, 'MIN(B1)': 0, 'MAXA(A7,-1)': 1, 'MEDIAN(1,2,3,4,5,6)': 3.5, 'MODE({5.6,4,4,3,2,4})': 4, 'MODE({1,2})': '#N/A', 'AVERAGEA({1;2;4;"Text";TRUE})': 1.75,
  'MODE(1,"1",2,3)': '#N/A', 'MODE.MULT({1;2;2;1;3})': [[1], [2]], 'GEOMEAN({4,5,8,7,11,4,3})': 5.476986969656962, 'HARMEAN({4,5,8,7,11,4,3})': 5.028375962061728, 'TRIMMEAN({4,5,6,7,2,3,4,5,1,2,3},0.2)': 34 / 9, 'AVEDEV({4,5,6,7,5,4,3})': 1.0204081632653061,
  'DEVSQ({4,5,8,7,11,4,3})': 48, 'STDEV({1345,1301,1368,1322,1310,1370,1318,1350,1303,1299})': 27.46391571984349, 'STDEVP({1345,1301,1368,1322,1310,1370,1318,1350,1303,1299})': 26.05455814248083, 'VAR({1,2,3,4})': 5 / 3, 'VAR.P({1,2,3,4})': 1.25, 'STDEV({1})': '#DIV/0!',
  'SKEW({3,4,5,2,3,4,5,6,4,7})': 0.3595430714067974, 'SKEW.P({3,4,5,2,3,4,5,6,4,7})': 0.30319333935414383, 'KURT({3,4,5,2,3,4,5,6,4,7})': -0.15179963720841627, 'STANDARDIZE(42,40,1.5)': 4 / 3, 'FISHER(0.75)': 0.9729550745276566, 'FISHERINV(0.972955)': 0.7499999673937167,
}, { ...column('A', [2, 3, 4, 6, 10, 'x', true]) }));

test('overflow of the sum of squares precedes the check for a second observation', () => check({
  'STDEV(1E300)': '#NUM!', 'VAR.S(1E300)': '#NUM!', 'STDEV.P(1E300)': '#NUM!', 'VARA(1E300)': '#NUM!',
  'STDEV(1E154)': '#DIV/0!', 'STDEV.S(1E154,1E154)': '#NUM!',
  'VAR(8E153,8E153)': '#NUM!', 'VAR(6E153,6E153)': 0, 'DEVSQ(1E300)': 0,
}));

test('Excel checks beta density singularities before scaling, while Calc uses the specified bounds', async () => {
  // Excel 16.0 build 20326, Calc 26.8.4.1 and sc/qa/unit/data/functions/statistical/fods/betadist.fods.
  const pairs: [string, number | string, number | string][] = [
    ['BETA.DIST(1.1,1,0.5,FALSE,0,1)', '#NUM!', '#VALUE!'], ['BETADIST(1.1,1,0.5)', '#NUM!', 1],
    ['BETA.DIST(-0.1,0.5,0.5,TRUE)', '#NUM!', '#VALUE!'], ['BETA.DIST(1,1,0.5,FALSE)', '#NUM!', '#VALUE!'],
    ['BETA.DIST(0,0.5,1,FALSE)', '#NUM!', '#VALUE!'], ['BETA.DIST(0,1,0.5,FALSE)', '#NUM!', 0.5],
    ['BETA.DIST(1,0.5,1,FALSE)', '#NUM!', 0.5], ['BETA.DIST(-1,1,2,FALSE,-1,3)', 0, 0.5],
    ['BETA.DIST(3,2,1,FALSE,-1,3)', 0, 0.5], ['BETA.DIST(0,1,1,FALSE,-2,2)', '#NUM!', 0.25],
    ['BETA.DIST(1,1,1,FALSE,-1,3)', '#NUM!', 0.25], ['BETA.DIST(1,1,1,TRUE,1,1)', '#NUM!', '#NUM!'],
    ['BETADIST(1,-1,2)', '#NUM!', '#VALUE!'], ['BETADIST(1,1,1,2,1)', '#NUM!', '#VALUE!'],
  ];
  await check(Object.fromEntries(pairs.map(([formula, excel]) => [formula, excel])));
  // sc/qa/unit/data/functions/statistical/fods/beta.dist.fods rows 19, 20 and 22.
  const calc = {
    ...Object.fromEntries(pairs.map(([formula, , value]) => [formula, value])),
    'BETA.DIST(12,8,10,1,1,3)': '#VALUE!', 'BETA.DIST(1,8,10,1,2,3)': '#VALUE!', 'BETA.DIST(2,8,10,1,2,2)': '#NUM!',
    'BETADIST(12,8,10,1,3,1)': 1, 'BETADIST(1,8,10,2,3,1)': 0, 'BETADIST(2,8,10,2,2,1)': '#VALUE!',
    'BETADIST(1.1,1,0.5,0,1,FALSE)': 0, 'BETADIST(-0.1,0.5,0.5,0,1,TRUE)': 0,
    'BETA.DIST(0.5,1,1,FALSE,0,)': '#VALUE!', 'BETADIST(0.5,1,1,0,,FALSE)': '#VALUE!',
  };
  expect(await results(calc, {}, { dialect: 'opendocument' })).toEqual(calc);
});

test('the first binomial quantile ends just before the probability of no success', () => check({
  'BINOM.INV(1,0.05,0.95)': 1, 'CRITBINOM(1,0.5,0.5)': 1, 'BINOM.INV(1,0.5,0.499999999999999)': 0,
  'BINOM.INV(2,0.5,0.25)': 1, 'BINOM.INV(2,0.5,0.75)': 1, 'BINOM.INV(0,0.5,0.5)': 0,
  'BINOM.INV(6,0.3,BINOM.DIST(0,6,0.3,TRUE))': 1, 'CRITBINOM(31,0.75,BINOMDIST(0,31,0.75,FALSE))': 1,
  'BINOM.DIST(0,0,1,FALSE)': 1, 'BINOM.DIST(0,1,1,TRUE)': 0, 'BINOM.DIST(0,1,1,FALSE)': '#NUM!',
}));

test('binomial quantiles keep the two sides of a symmetric distribution separate', () => check({
  'BINOM.INV(5,0.5,0.499999999999999)': 2, 'BINOM.INV(5,0.5,0.500000000000001)': 3,
  'CRITBINOM(2147483645,0.5,0.5)': 1073741822, 'BINOM.INV(2147483645,0.5,0.500000000000001)': 1073741823,
}));

test('wide binomial ranges keep small probabilities in either tail', () => check({
  'BINOM.DIST.RANGE(4000,0.5,2316,3317)': 7.802534754804036e-24,
  'BINOM.DIST.RANGE(4000,0.5,2316,4000)': 7.802534754804036e-24,
  'BINOM.DIST.RANGE(4000,0.5,0,1684)': 7.802534754804036e-24,
  'BINOM.DIST.RANGE(4000,0.25,1200,2300)': 4.615584582774301e-13,
  'BINOM.DIST.RANGE(1000000,0.5,500400,501500)': 0.210799748997365,
}));

test('the upper tail still resolves individual successes close to one', () => check({
  'BINOM.INV(2147483646,0.01,0.999999999999)': 21507279, 'BINOM.INV(2147483646,0.5,0.999999999999)': 1073904815,
  'BINOM.INV(2147483646,0.99,0.999999999999)': 2126041237,
}));

test('FISHERINV uses the rounded exponential even close to zero', () => check({
  'FISHERINV(0.01)&""': '0.00999966667999944', 'FISHERINV(1E-18)': 0,
  'FISHERINV(1E300)': 1, 'FISHERINV(-1E300)': -1,
}));

test('PERCENTRANK fails when the unit for the requested precision is too small', () => check({
  'PERCENTRANK.INC({1,2,3},2,309)': '#DIV/0!', 'PERCENTRANK.EXC({1,2,3},2,309)': '#DIV/0!',
  'PERCENTRANK({1,2,3},2,308)': 0.5,
}));

test('WEIBULL raises the scale separately only for the density', () => check({
  'WEIBULL(2,100,2000,0)': '#NUM!', 'WEIBULL(0.0001,100,0.0008,0)': '#DIV/0!',
  'WEIBULL.DIST(2000,100,1,TRUE)': '#NUM!', 'ROUND(WEIBULL.DIST(2000,100,2000,TRUE),8)': 0.63212056,
  'WEIBULL(0,1,2,FALSE)': 0,
}));

test('beta quantiles can require hundreds of decimal places at either end', () => check({
  'ROUND(BETA.INV(0.01,0.01,2)*1E200,9)': 0.369711212, 'ROUND(BETAINV(0.001,0.01,1)*1E300,9)': 1,
  'BETA.INV(0.0001,0.01,10)': '#NUM!', 'BETA.INV(0.9999,2,0.01)': '#NUM!', 'BETA.INV(0.999,2,0.01)': 1,
}));

test('ranks and percentiles', () => check({
  'LARGE({3,5,3,5,4,4,2,4,6,7},3)': 5, 'SMALL({3,4,5,2,3,4,6,4,7},4)': 4, 'SMALL({1},2)': '#NUM!', 'PERCENTILE({1,3,2,4},0.3)': 1.9, 'PERCENTILE.EXC({6,7,15,36,39,40,41,42,43,47,49},0.25)': 15, 'PERCENTILE.EXC({1,2,3},0.01)': '#NUM!',
  'QUARTILE({1,2,4,7,8,9,10,12},1)': 3.5, 'QUARTILE.EXC({6,7,15,36,39,40,41,42,43,47,49},3)': 43, 'RANK(3.5,A1:A5)': 2, 'RANK(3.5,A1:A5,1)': 3, 'RANK.AVG(3.5,A1:A5,1)': 3.5, 'RANK(5,A1:A5)': '#N/A',
  'PERCENTRANK({13,12,11,8,4,3,2,1,1,1},2)': 0.333, 'PERCENTRANK({13,12,11,8,4,3,2,1,1,1},5)': 0.583, 'PERCENTRANK.EXC({1,2,3,6,6,6,7,8,9},7)': 0.7, 'FREQUENCY({0,1,5,9},A98:A99)': [[1], [3]], 'FREQUENCY({0,1,5,9},{"F",3})': [[2], [2]], 'FREQUENCY({-1,0,1,5,9},{"F","G"})': [[2], [3]], 'FREQUENCY({-1,0,1,5,9},A6:A98)': [[2], [3]], 'FREQUENCY({-1,0,1,5,9},A5:A9)': [[3], [2]], 'FREQUENCY({79,85,78,85,50,81,95,88,97},{70;79;89})': [[1], [2], [4], [2]], 'PROB({0,1,2,3},{0.2,0.3,0.1,0.4},1,3)': 0.8,
}, column('A', [7, 3.5, 3.5, 1, 2])));

test('two series together', () => check({
  'CORREL({3,2,4,5,6},{9,7,12,15,17})': 0.9970544855015815, 'COVAR({3,2,4,5,6},{9,7,12,15,17})': 5.2, 'COVARIANCE.S({2,4,8},{5,11,12})': 9.666666666666666, 'SLOPE({2,3,9,1,8,7,5},{6,5,11,7,5,4,4})': 0.3055555555555556, 'INTERCEPT({2,3,9,1,8},{6,5,11,7,5})': 0.048387096774193505,
  'RSQ({2,3,9,1,8,7,5},{6,5,11,7,5,4,4})': 0.05795019157088122, 'STEYX({2,3,9,1,8,7,5},{6,5,11,7,5,4,4})': 3.305718950210041, 'FORECAST(30,{6,7,9,15,21},{20,28,31,38,40})': 10.607253086419753, 'CORREL({1,2},{1,2,3})': '#N/A', 'CORREL({1,1},{1,2})': '#DIV/0!',
}));

test('lines through points', () => check({
  'LINEST({1,9,5,7},{0,4,2,3})': [[2, 1]], 'LINEST({1;9;5;7},{0;4;2;3},FALSE)': [[2.310344827586207, 0]], 'TREND({1;2;3},{1;2;3},{4;5})': [[4], [5]], 'TREND({1;2;#N/A},{1;2;3},4)': '#VALUE!', 'GROWTH({2;4;8},{1;2;3},4)': [[16]], 'TREND({2;4;7},{1;2;3},4,{TRUE,"abc"})': [[28 / 3, '#VALUE!']], 'LOGEST({2;4;8},{1;2;3})': [[2, 1]],
  'ROUND(INDEX(LINEST(A1:A11,B1:E11,TRUE,TRUE),3,1),9)': 0.996747993, 'ROWS(LINEST(A1:A11,B1:E11,TRUE,TRUE))': 5, 'INDEX(LINEST(A1:A11,B1:E11,TRUE,TRUE),4,2)': 6,
}, {
  ...column('A', [142000, 144000, 151000, 150000, 139000, 169000, 126000, 142900, 163000, 169000, 149000]), ...column('B', [2310, 2333, 2356, 2379, 2402, 2425, 2448, 2471, 2494, 2517, 2540]), ...column('C', [2, 2, 3, 3, 2, 4, 2, 2, 3, 4, 2]),
  ...column('D', [2, 2, 1.5, 2, 3, 2, 1.5, 2, 3, 4, 3]), ...column('E', [20, 12, 33, 43, 53, 23, 99, 34, 23, 55, 22]),
}));

test('an option that is a range or an array', () => check({
  'TREND({2;4;7},{1;2;3},4,A1:A3)': [[8.857142857142858]], 'TREND({2;4;7},{1;2;3},4,A2:A3)': '#VALUE!', 'TREND({2;4;7},{1;2;3},{4;5},{FALSE,TRUE})': [[8.857142857142858, 9.333333333333332]],
  'LINEST({2;4;7},{1;2;3},{FALSE,TRUE},{TRUE;FALSE})': [[2.2142857142857144, 2.4999999999999996], [2.2142857142857144, 2.4999999999999996]], 'COLUMNS(LINEST({2;4;7},{1;2;3},A1:A3))': 2,
}, { A2: 'x', A3: 1 }));

test('where Excel gives up', () => check({
  'GAMMA.DIST(0,1,1,FALSE)': '#NUM!', 'EXPON.DIST(0,1,FALSE)': 1, 'BINOM.INV(2147483646,0.3,0.5)': 644245094, 'BINOM.INV(2147483647,0.3,0.5)': '#NUM!', 'BINOM.DIST(2,1E10,0.3,TRUE)': '#NUM!',
  'CHISQ.TEST(A1:A2,B1:B2)': 1, 'CHISQ.TEST({"1";"2"},{3;4})': '#DIV/0!',
}, { A1: '1', A2: 3, B1: 4, B2: '1' }));

test('distributions', () => check({
  'NORM.DIST(42,40,1.5,TRUE)': 0.9087887802741321, 'NORM.DIST(42,40,1.5,FALSE)': 0.10934004978399577, 'NORM.INV(0.908789,40,1.5)': 42.00000200956616, 'NORM.S.INV(0.9)': 1.2815515655446004, 'BINOM.DIST(6,10,0.5,FALSE)': 0.205078125, 'BINOM.INV(6,0.5,0.75)': 4,
  'POISSON.DIST(2,5,TRUE)': 0.12465201948308113, 'EXPON.DIST(0.2,10,TRUE)': 0.8646647167633873, 'CHISQ.DIST.RT(18.307,10)': 0.05000058909139812, 'CHISQ.INV.RT(0.05,10)': 18.307038053275146, 'ROUND(F.DIST.RT(15.20686486,6,4),9)': 0.01, 'ROUND(T.DIST.2T(1.959999998,60),7)': 0.0546449,
  'ROUND(T.INV.2T(0.546449,60),6)': 0.606533, 'T.INV(0.75,2)': 0.816496580927726, 'ROUND(T.INV.2T(1.1,1),12)': -0.158384440325, 'T.INV.2T(2,1)': '#NUM!', 'T.INV(0,1)': '#DIV/0!', 'T.INV(0,2)': '#NUM!', 'ROUND(GAMMA.DIST(10.00001131,9,2,TRUE),6)': 0.068094, 'BETA.DIST(2,8,10,TRUE,1,3)': 0.6854705810547, 'WEIBULL.DIST(105,20,100,TRUE)': 0.9295813900692769, 'HYPGEOM.DIST(1,4,8,20,FALSE)': 0.3632610939112487,
  'NEGBINOM.DIST(10,5,0.25,FALSE)': 0.05504866037517786, 'ROUND(LOGNORM.DIST(4,3.5,1.2,TRUE),7)': 0.0390836, 'CONFIDENCE(0.05,2.5,50)': 0.6929519121748391, 'GAMMALN(4)': 1.791759469228055, 'GAUSS(2)': 0.4772498680518208, 'ROUND(GAMMA(-3.75),6)': 0.267866, 'GAMMA(0)': '#NUM!',
}));

test('tests of hypotheses', () => check({
  'T.TEST({1;2;4;"x"},{1.1;-1;0;#VALUE!},1,2)': '#VALUE!', 'T.TEST({1;#DIV/0!;4;#VALUE!},{0;-1;3},1,3)': '#DIV/0!',
  'ROUND(CHISQ.TEST({58,35;11,25;10,23},{45.35,47.65;17.56,18.44;16.09,16.91}),9)': 0.000308192, 'ROUND(F.TEST({6,7,9,15,21},{20,28,31,38,40}),8)': 0.64831785, 'ROUND(T.TEST({3,4,5,8,9,1,2,4,5},{6,19,3,2,14,4,5,17,1},2,1),9)': 0.196015785, 'ROUND(Z.TEST({3,6,7,8,6,5,4,2,1,9},4),9)': 0.090574197,
}));

test('what is left out, or said right there, as Excel has it', () => check({
  'MODE("7",7,7)': 7, 'MODE(TRUE,1,1)': 1, 'PRODUCT(5,)': 5, 'COVAR({1,2},)': '#VALUE!', 'PROB({1;2;3},{0.2;0.3;0.5},2,)': 0.3, 'HYPGEOMDIST(3,2,2,5)': 0, 'BINOMDIST(0,1,1,FALSE)': '#NUM!', 'DEC2BIN(255,)': '11111111',
  'ERF(1,)': '#N/A', 'GCD(5,)': 5, 'WEEKNUM(45000,)': 11, 'SEQUENCE(0)': '#CALC!', 'MULTINOMIAL(171)': '#NUM!', 'YEARFRAC(DATE(2024,2,29),DATE(2024,3,31))': 31 / 360, 'DAYS360(DATE(2024,2,29),DATE(2024,3,31))': 30,
  'COUPDAYSNC(DATE(2020,6,18),DATE(2029,8,31),2,4)': 72, 'XNPV(0,{-100,60},{1,2})': '#NUM!', 'ROWS((B1:B2,C1:C2))': '#REF!', 'ADDRESS(1,1,1,1,"A1")': "'A1'!$A$1", 'DATEVALUE("12:30")': 0, 'VALUE("2024-05-06T10:30")': '#VALUE!',
}));

test('endpoints and upper limits of distributions', () => check({
  'BETA.DIST(0,1,2,FALSE)': '#NUM!', 'BETA.DIST(1,2,1,FALSE)': '#NUM!', 'BINOM.DIST.RANGE(5,0.5,3,)': 0.3125,
  'HYPGEOM.DIST(0,2,1,2147483647,TRUE)': '#NUM!', 'T.DIST.2T(1,10000000001)': '#NUM!', 'CONFIDENCE.T(0.05,1,10000000002)': '#NUM!',
}));

test('a single number ranks at 100 percent before checking significant digits', () => check({
  'PERCENTRANK.INC({1},1,0)': 1, 'PERCENTRANK.EXC({1},1)': 1, 'PERCENTRANK.EXC({1},2)': '#N/A', 'PERCENTRANK.INC({1,2},1,0)': '#NUM!',
}));

test('FREQUENCY reads disjoint areas in order, visiting rows first within each one, as measured in Excel', () => check({
  'FREQUENCY({1,2,3,4,5,6,7,8,9,9},(B2,A1:B2,A2))': [[2], [4], [1], [3], [0], [0], [0]],
  'FREQUENCY({1,2,3,4,5,6,7,8,9,9},(B2,A1,A2,B1))': [[2], [4], [3], [1], [0]],
  'FREQUENCY((A1:B2,B2),2)': [[1], [4]], 'FREQUENCY(C1:D2,2)': '#DIV/0!',
  'FREQUENCY((C2,D1),2)': '#N/A', 'FREQUENCY((D1,C2),2)': '#DIV/0!',
  'FREQUENCY({0;2;4;6},C1:D2)': [[2], [2], [0]], 'FREQUENCY(5,C2)': [[0], [1]],
  'FREQUENCY(5,#N/A)': '#N/A', 'FREQUENCY(5,{#N/A})': [[0], [1]],
  'FREQUENCY(,2)': '#VALUE!', 'FREQUENCY(0,)': '#VALUE!', 'FREQUENCY(TRUE,2)': [[0], [0]],
}, { A1: 5, A2: 8, B1: 1, B2: 9, C1: 3, C2: '=NA()', D1: '=1/0', D2: 8 }));

test('FREQUENCY skips unstored cells in ranges too large for a matrix and includes numeric tails', async () => {
  await check({
    'FREQUENCY(AA:XFD,{1,5,8})': [[1], [1], [1], [1]],
    'FREQUENCY({1,2,3,4,5,6,7,8,9,9},AA:XFD)': [[4], [1], [3], [2], [0]],
  }, { AA1: 5, XFD1: 1, AA1048576: 8, XFD1048576: 9 });
  await check({
    'FREQUENCY({-1,0,1,3,4},G1:H3+0)': [[1], [2], [1], [0], [0], [0], [1]],
    'FREQUENCY(E5:F1048576+0,{0;1})': [[2_097_144], [0], [0]],
  }, { G1: 3, G2: 1 });
});
