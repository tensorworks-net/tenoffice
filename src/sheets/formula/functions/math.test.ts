import { expect, test } from 'vitest';
import { type Cases, results } from '../testing.ts';

const check = async (cases: Cases, cells?: Parameters<typeof results>[1]) => expect(await results(cases, cells)).toEqual(cases);

test('GCD, LCM and MULTINOMIAL convert the arguments before checking their bounds', () => check({
  'LCM(4.9,A1:A2)': '#VALUE!', 'LCM(-1,A3)': '#DIV/0!', 'LCM(-0.1,0)': '#NUM!', 'LCM(2^54,"text")': '#VALUE!',
  'GCD(-1,TRUE)': '#VALUE!', 'GCD(-3,NA())': '#N/A', 'GCD(2^53+2)': '#NUM!', 'GCD(-0.23)': '#NUM!',
  'MULTINOMIAL(-1,A2)': '#VALUE!', 'MULTINOMIAL(-1,A3)': '#DIV/0!', 'MULTINOMIAL(-1,2)': '#NUM!',
}, { A1: '-3', A2: 'abc', A3: '=1/0' }));

test('SERIESSUM checks zero raised to each power present', () => check({
  'SERIESSUM(0,0,3,G1:G4)': 0, 'SERIESSUM(0,0,1,G1)': '#NUM!', 'SERIESSUM(0,-1,1,G1:G4)': 0,
  'SERIESSUM(0,2,-1,{2,4})': 0, 'SERIESSUM(0,2,-1,{2,4,0})': '#NUM!', 'SERIESSUM(0,1,-1,{2,4})': '#NUM!',
}));

test('rounding', () => check({
  'ROUND(2.5,0)': 3, 'ROUND(-2.5,0)': -3, 'ROUND(1.005,2)': 1.01, 'ROUND(1234.5,-2)': 1200, 'ROUNDUP(3.2,0)': 4, 'ROUNDUP(-3.14159,1)': -3.2, 'ROUNDUP(7.1,-400)': '#NUM!', 'ROUNDDOWN(7.1,-400)': 0, 'ROUNDDOWN(-3.9,0)': -3,
  'INT(-2.1)': -3, 'TRUNC(-2.1)': -2, 'TRUNC(8.987,2)': 8.98, 'MROUND(10,3)': 9, 'MROUND(-10,-3)': -9, 'MROUND(5,-2)': '#NUM!', 'EVEN(-1)': -2, 'EVEN(1.5)': 2, 'ODD(1.5)': 3, 'ODD(0)': 1,
  'CEILING(2.5,1)': 3, 'CEILING(-2.5,-2)': -4, 'CEILING(-2.5,2)': -2, 'CEILING(2.5,-2)': '#NUM!', 'FLOOR(3.7,2)': 2, 'FLOOR(-2.5,-2)': -2, 'FLOOR(-2.5,2)': -4,
  'CEILING.MATH(-5.5,2)': -4, 'CEILING.MATH(-5.5,2,-1)': -6, 'FLOOR.MATH(-8.1,2)': -10, 'FLOOR.MATH(-5.5,2,-1)': -4, 'FLOOR.PRECISE(-3.2,-1)': -4, 'ISO.CEILING(-4.3)': -4,
}));

test('INT ignores a fractional shortfall beyond 15 significant digits', () => check({
  'INT(((6*15.54)-77.7)/15.54)': 1, 'INT(1-2^-50)': 0, 'INT(1-2^-51)': 1,
  'INT(-1-2^-47)': -2, 'INT(-1-2^-48)': -1, 'INT(-1E-100)': -1,
  'INT(123456789012345+0.9)': 123456789012346, 'INT(10^15+1)-10^15': 1,
}));

test('division and powers', () => check({
  'MOD(3,-2)': -1, 'MOD(-3,2)': 1, 'MOD(1,0)': '#DIV/0!', 'MOD(0.3,0.1)': 0.09999999999999998, 'MOD(5,1E-10)': 9.999981783901343e-11, 'MOD(-5.3,2)': 0.7000000000000002, 'MOD(1E300,3)': '#NUM!', 'QUOTIENT(-10,3)': -3, 'POWER(0,0)': '#NUM!', '0^-1': '#DIV/0!', '(-8)^(1/3)': -2,
  'GCD(24,36)': 12, 'LCM(24,36)': 72, 'GCD(-1)': '#NUM!', 'SQRT(-1)': '#NUM!', 'SQRTPI(2)': 2.5066282746310002, 'LOG(8,2)': 3, 'LOG(0)': '#NUM!', 'LOG10(1000)': 3, 'EXP(1)': Math.E,
}));

test('positive integer powers round at each squaring', () => check({
  '(1+0.01/1000000)^1000000-1': 0.01005016692787053,
  'POWER(1+0.01/2147483648,2147483648)-1': 0.010050398200950772,
  '(1+0.01/4294967295)^4294967295-1': 0.010050398263967697,
}));

test('negative integer powers take the reciprocal after rounding and underflow', () => check({
  'POWER(-1.0000000001,-4294967294)': 0.65083653710943368,
  'POWER(-1,4294967294)': 1, '(-1)^4294967295': '#NUM!', 'POWER(-1,-4294967295)': '#NUM!',
  'POWER(0.5,-1022)': 2 ** 1022, 'POWER(-0.5,-1023)': '#DIV/0!', '0.1^-308': '#DIV/0!',
  'POWER(0.5,1023)=0': true, 'POWER(2,-1023)=0': true, 'POWER(-2,1024)': '#NUM!',
}));

test('the last digit of LOG matters as an exponent of a negative number', () => check({
  '(-2)^LOG(0.01)': 0.25, '(-2)^LOG10(0.01)': 0.25, '(-2)^LOG(0.01,10)': '#NUM!',
  '(-2)^LOG(1000,10)': '#NUM!', '(-2)^LOG(100,10)': 4, 'LOG(1,1)': '#DIV/0!',
}));

test('an opposite-sign remainder that rounds to the divisor is zero', () => check({
  'MOD(1E-300,-3)': 0, 'MOD(-1,1E30)': 0, 'MOD(1E-300,3)': 1e-300, 'MOD(1E-15,-3)': -2.999999999999999,
}));

test('AGGREGATE checks the rank before looking for errors inside an array', () => check({
  'AGGREGATE(14,7,,1)': '#VALUE!', 'AGGREGATE(14,7,A1,1)': '#NUM!', 'AGGREGATE(14,7,5,1)': 5,
  'AGGREGATE(14,6,NA(),1)': '#N/A', 'AGGREGATE(14,6,{#N/A,2},1)': 2,
  'AGGREGATE(17,0,{#N/A,2},"x")': '#VALUE!', 'AGGREGATE(14,0,{#N/A,2},1/0)': '#DIV/0!',
  'AGGREGATE(14,0,{#N/A,2},0)': '#N/A',
}));

test('counting', () => check({
  'FACT(5)': 120, 'FACT(1.9)': 1, 'FACT(-1)': '#NUM!', 'FACT(171)': '#NUM!', 'FACTDOUBLE(7)': 105, 'FACTDOUBLE(-1)': 1, 'COMBIN(8,2)': 28, 'COMBIN(2,3)': '#NUM!', 'COMBIN(1446,1165)>4.6E307': true, 'FACT(170.9)=FACT(170)': true, 'FACT(-0.04)': '#NUM!', 'COSH(709.7827)>8E307': true, 'COSH(709.782713)': '#NUM!', 'SINH(-709.782713)': '#NUM!', 'COMBINA(4,3)': 20,
  'MULTINOMIAL(2,3,4)': 1260, 'PERMUT(100,3)': 970200, 'PERMUTATIONA(3,2)': 9,
}));

test('numbers as text', () => check({
  'ROMAN(499)': 'CDXCIX', 'ROMAN(499,1)': 'LDVLIV', 'ROMAN(499,2)': 'XDIX', 'ROMAN(499,3)': 'VDIV', 'ROMAN(499,4)': 'ID', 'ROMAN(0)': '', 'ROMAN(4000)': '#VALUE!', 'ARABIC("mcmxii")': 1912, 'ARABIC("-XL")': -40,
  'BASE(7,2)': '111', 'BASE(15,2,10)': '0000001111', 'DECIMAL("FF",16)': 255, 'DECIMAL("zap",36)': 45745, 'DECIMAL("12",2)': '#NUM!',
}));

test('angles', () => check({
  'ACOT(1E300)': 1e-300, 'ACOT(-2)': 2.677945044588987, 'ACOT(0)': Math.PI / 2,
  'ACOT(45000)&""': '2.22222222185642E-05', 'ACOT(10)&""': '0.099668652491162',
  'SIN(RADIANS(30))': 0.5, 'DEGREES(PI())': 180, 'ATAN2(1,1)': Math.PI / 4, 'ATAN2(0,0)': '#DIV/0!', 'ACOT(2)': 0.4636476090008061, 'ACOTH(6)': 0.16823611831060645, 'COT(30)': -0.15611995216165922,
  'CSC(15)': 1.5377805615408537, 'SEC(45)': 1.9035944074044246, 'COTH(2)': 1.0373147207275480959, 'ACOS(2)': '#NUM!', 'COT(0)': '#DIV/0!',
}));

test('sums', () => check({
  'SUMX2MY2({"a"},{1})': '#DIV/0!',
  'SUM(A1:A5)': 6, 'SUM("3",TRUE,2)': 6, 'SUM(A4)': 0, 'SUM("x")': '#VALUE!', 'SUM(0.1,0.2,-0.3)': 0, 'SUM(0.1,0.2,-0.3,0)': 5.551115123125783e-17, '0.1+0.2-0.3': 0,
  // 50 and 49 powers of two apart
  'E1-E2': 0, 'SUM(E3,-E4)': 0, 'SUBTOTAL(9,C1:C2)': 0,
  'E5-E6': -5.684341886080802e-14, 'SUM(E7,-E8)': -3.637978807091713e-12,
  'SUMSQ(3,4)': 25, 'PRODUCT(A1:A5)': 6, 'PRODUCT(B1:B3)': 0,
  'SUMPRODUCT({1,2;3,4},{5,6;7,8})': 70, 'SUMPRODUCT({1,2},{1;2})': '#VALUE!', 'SUMPRODUCT({"4",3},{2,2})': 6, 'SUMPRODUCT("4",2)': 0, 'SUMPRODUCT(A1:A5,A1:A5)': 14, 'SUMX2MY2({2,3},{6,5})': -48, 'SUMX2PY2({2,3},{6,5})': 74, 'SUMXMY2({2,3},{6,5})': 20,
  'SERIESSUM(2,0,1,{1,1,1})': 7, 'SUBTOTAL(9,A1:A5)': 6, 'SUBTOTAL(102,A1:A5)': 3, 'SUBTOTAL(12,A1:A5)': '#VALUE!', 'AGGREGATE(14,6,A1:A6,1)': 3, 'AGGREGATE(9,6,A1:A6)': 6, 'AGGREGATE(9,4,A1:A6)': '#DIV/0!', 'AGGREGATE(9,6,5)': '#VALUE!', 'AGGREGATE(14,6,A1:A5*2,1)': 8,
  'PERCENTOF(A1:A2,A1:A3)': 0.5,
}, {
  // More digits than a formula can have, as cells that have been calculated do.
  E1: 4698096.353581112, E2: 4698096.353581105, E3: 2634279.911360456, E4: 2634279.9113604533, E5: 58.036633999999935, E6: 58.03663399999999, E7: 3472.9749999999967, E8: 3472.9750000000004, A1: 1, A2: 2, A3: 3, A4: '4', A5: true, A6: '=1/0', C1: 2634279.911360456, C2: -2634279.9113604533 }));

test('matrices', () => check({
  'MDETERM({3,6,1;1,1,0;3,10,2})': 1, 'MDETERM({1,2})': '#VALUE!', 'MINVERSE({4,-1;2,0})': [[0, 0.5], [-1, 2]], 'MINVERSE({1,2;2,4})': '#NUM!', 'MMULT({1,3;7,2},{2,0;0,2})': [[2, 6], [14, 4]],
  'MMULT({1,2},{1,2})': '#VALUE!', 'MUNIT(2)': [[1, 0], [0, 1]], 'SEQUENCE(2,3,10,-2)': [[10, 8, 6], [4, 2, 0]], 'SEQUENCE(0)': '#CALC!',
}));

test('counts near zero and at the limit of COMBIN', () => check({
  'COMBIN(-0.2,0)': '#NUM!', 'COMBIN(2147483646,1)': 2147483646, 'COMBINA(2147483646,2)': '#NUM!',
  'PERMUT(2,-0.1)': '#NUM!', 'PERMUTATIONA(-0.1,2)': '#NUM!', 'QUARTILE({1,2},-0.5)': '#NUM!',
}));

test('a missing first argument and a blank cell', () => check({
  'GCD(,2)': '#N/A', 'LCM(,3)': '#N/A', 'MULTINOMIAL(,2)': '#N/A', 'MULTINOMIAL(Z1)': '#VALUE!', 'SUMPRODUCT(1,)': '#VALUE!', 'SUMPRODUCT(Z1)': '#VALUE!',
}));

test('SERIESSUM leaves out fractional powers of a negative base', () => check({
  'SERIESSUM(-2,0,0.5,{1,2,3})': -5, 'SERIESSUM(-2,0.5,1,{1,2,3})': 0, 'SERIESSUM(2,0,1,Z1)': 0,
}));

test('SERIESSUM reads a single text cell and skips blanks among coefficients', () => check({
  'SERIESSUM(2,0,1,A1)': 2, 'SERIESSUM(2,0,1,A1:A2)': '#VALUE!', 'SERIESSUM(2,0,1,A2:A4)': 7,
}, { A1: '2', A2: 1, A4: 3 }));
