import { expect, test } from 'vitest';
import { type Cases, results } from '../testing.ts';

const check = async (cases: Cases, cells?: Parameters<typeof results>[1]) => expect(await results(cases, cells)).toEqual(cases);

test('PDURATION uses the rounded growth factor and separate logs for the two amounts', () => check({
  'PDURATION(1E-17,1,2)': '#DIV/0!', 'PDURATION(1E-9,7.25,0.5)': -2674148429.50357,
  'PDURATION(0.05,1E-200,1E200)': 18877.45312762574, 'PDURATION(0.05,1E200,1E-200)': -18877.45312762574,
}));

test('loans and savings', () => check({
  'ROUND(PMT(0.08/12,10,10000),2)': -1037.03, 'ROUND(PMT(0.08/12,10,10000,0,1),2)': -1030.16, 'PMT(0,10,1000)': -100, 'ROUND(PV(0.08/12,240,500),2)': -59777.15, 'ROUND(FV(0.06/12,10,-200,-500,1),2)': 2581.4, 'ROUND(NPER(0.01,-100,-1000,10000,1),4)': 59.6739,
  'ROUND(RATE(48,-200,8000),6)': 0.007701, 'ROUND(IPMT(0.1/12,1,36,8000),2)': -66.67, 'ROUND(PPMT(0.1/12,1,24,2000),2)': -75.62, 'IPMT(0.1,9,3,8000)': '#NUM!', 'ROUND(CUMIPMT(0.09/12,360,125000,13,24,0),2)': -11135.23, 'ROUND(CUMPRINC(0.09/12,360,125000,13,24,0),4)': -934.1071,
  'ISPMT(0.1/12,1,36,8000000)': -64814.81481481482, 'ROUND(EFFECT(0.0525,4),7)': 0.0535427, 'ROUND(NOMINAL(0.053543,4),8)': 0.05250032, 'ROUND(PDURATION(0.025,2000,2200),2)': 3.86, 'ROUND(RRI(96,10000,11000),7)': 0.0009933, 'FVSCHEDULE(1,{0.09,0.11,0.1})': 1.33089,
}));

test('EFFECT compounds the rounded period factor even if it is one', () => check({
  'EFFECT(0.1,3)&""': '0.103370370370371', 'EFFECT(1E-20,3)': 0, 'EFFECT(0.01,1E17)': 0,
  'EFFECT(0.01,1000000)': 0.01005016692787053, 'EFFECT(0.01,1E12)': 0.010042094009299563,
}));

test('NOMINAL takes the period rate from the rounded root', () => check({
  'NOMINAL(0.1,1E300)': 0, 'NOMINAL(0.1,1E14)': 0.08881784197001252,
}));

test('payments stay finite when the growth over the life of a loan would overflow', () => check({
  'PMT(0.05,40000,100)': -5, 'PPMT(0.05,2,40000,100,500,1)': 0, 'IPMT(0.05,30000,40000,100)': -5,
  'ROUND(PPMT(0.05,40000,40000,100,500,1),8)': -27.21088435, 'ROUND(IPMT(0.05,40000,40000,100),8)': -0.23809524,
  'ROUND(PPMT(0.05,2.9,5,100,500,1),8)': -113.45920088, 'NPER(0,0,10)': '#DIV/0!',
}));

test('with negative interest the discount factor itself can overflow', () => check({
  'PMT(-0.5,1500,1,0)': '#NUM!', 'PPMT(-0.5,1,1500,1,0)': '#NUM!', 'IPMT(-0.5,1,1500,1,0)': '#NUM!',
  'IPMT(-0.5,1,1500,1,0,1)': 0, 'PPMT(-0.02,2.9,45351,-350.75,101.25,TRUE)': '#NUM!',
  'PMT(-0.75,512,1,1)': -0.75, 'PMT(-0.75,512.1,1,1)': '#NUM!',
}));

test('a negative fraction is invalid even when it would truncate to zero', () => check({
  'DOLLARDE(1.5,-0.5)': '#NUM!', 'DOLLARFR(1.5,-0.5)': '#NUM!',
  'DOLLARDE(1.5,0.5)': '#DIV/0!', 'DOLLARFR(1.5,0.5)': '#DIV/0!',
}));

test('RATE follows the guess even when a different starting point would converge', () => check({
  'RATE(2,-500,100)': '#NUM!', 'ROUND(RATE(3,-500,100),7)': 4.9765786,
  'RATE(48,-200,8000,0,0,-0.5)': '#NUM!', 'ROUND(RATE(48,-200,8000,0,0,0.7),7)': 0.0077015,
  'ROUND(RATE(3,0,100),9)': -0.999999745, 'RATE(12,0,100)': '#NUM!', 'ROUND(RATE(20,0,100),9)': -0.999113072,
  'RATE(0,1,1,-1)': '#NUM!', 'RATE(2,0,100,-25,0,-1)': '#VALUE!',
  'RATE(12,101.25,1000)': '#NUM!', 'RATE(10,-350.75,0,,1)': '#NUM!',
  'ROUND(RATE(3,1000,-350.75),7)': 2.799036,
}));

test('RATE refines long loans even when two trial rates are already close', () => check({
  'RATE(360,-1499.12,250000)': 0.005001263395988958,
  'RATE(480,-656.12,250000,0,0,0.05)': 0.0010004784601960785,
  'RATE(360,-1,100)': 0.009689245822584888,
  'RATE(240,-100,5000,0,1,0.1)': 0.02023829325896992,
  'RATE(360,-1548.65,250000,50000,0,0.05)': 0.0049999913174369566,
  'RATE(360,-4905.11,250000,-50000,1,0.05)': 0.020000013813594498,
}));

test('IRR ignores text but requires its first argument', () => check({
  'IRR("bad")': '#NUM!', 'IRR(,0)': '#VALUE!', 'ROUND(IRR({-100;"skip";110}),6)': 0.1,
}));

test('XIRR and XNPV check the lengths before reading entries in an array', () => check({
  'XIRR({"a";2},{1;366;731})': '#NUM!', 'XNPV(0.1,{-1;#DIV/0!},{1;366;731})': '#NUM!',
  'XIRR("bad",{1;366})': '#VALUE!', 'XIRR("7",{1;366})': '#NUM!', 'ROUND(XIRR({-100;"110"},{1;366}),6)': 0.1,
  'XNPV(0.1,{"1";2},{1;366})': '#VALUE!', 'XNPV(0.1,{1;2},{1;"366"})': '#NUM!', 'XNPV(0.1,"12",1)': 12,
  'XIRR({-100;110},{1;366},-0.02)': '#NUM!', 'ROUND(XIRR({-100;90},{1;366},-0.02),6)': -0.1,
}));

test('what an investment yields', () => check({
  'ROUND(NPV(0.1,-10000,3000,4200,6800),2)': 1188.44, 'ROUND(IRR(A1:A6),6)': 0.086631, 'ROUND(IRR(A1:A5),6)': -0.021245, 'IRR({1,2})': '#NUM!', 'ROUND(MIRR({-120000,39000,30000,21000,37000,46000},0.1,0.12),6)': 0.126094,
  'ROUND(XNPV(0.09,B1:B5,C1:C5),2)': 2086.65, 'ROUND(XIRR(B1:B5,C1:C5,0.1),6)': 0.373363, 'XIRR({1,2},{1,2})': '#NUM!', 'XNPV(0.1,{-20,#DIV/0!},{1,2})': '#DIV/0!', 'XIRR({-100,110,5},{1000,1365,9})': '#NUM!', 'ROUND(XIRR({-100,110,0},{1000,1365,9}),9)': 0.1,
}, { A1: -70000, A2: 12000, A3: 15000, A4: 18000, A5: 21000, A6: 26000, B1: -10000, B2: 2750, B3: 4250, B4: 3250, B5: 2750, C1: 39448, C2: 39508, C3: 39751, C4: 39859, C5: 39904 }));

test('what things are worth after years', () => check({
  'SLN(30000,7500,10)': 2250, 'ROUND(SYD(30000,7500,10,1),2)': 4090.91, 'ROUND(DB(1000000,100000,6,1,7),2)': 186083.33, 'ROUND(DB(1000000,100000,6,7,7),2)': 15845.1, 'ROUND(DDB(2400,300,10,1,1.5),2)': 360, 'ROUND(DDB(2400,300,10,10),2)': 22.12,
  'ROUND(VDB(2400,300,10,0,0.875,1.5),2)': 315, 'ROUND(VDB(2400,300,120,6,18),2)': 396.31, 'AMORDEGRC(2400,39679,39813,300,1,0.15,1)': 776, 'AMORLINC(2400,39679,39813,300,1,0.15,1)': 360, 'DOLLARDE(1.02,16)': 1.125, 'DOLLARFR(1.125,16)': 1.02,
}));

test('VDB writes an excess salvage value off in the first period when switching is allowed', () => check({
  'VDB(100,500,10,0,2)': -400, 'VDB(100,500,10,0.5,1.3)': -320, 'VDB(100,500,10,1,2)': 0,
  'VDB(100,500,10,0,1,2,TRUE)': 0,
}));

test('bonds', () => check({
  'ROUND(PRICE(DATE(2008,2,15),DATE(2017,11,15),0.0575,0.065,100,2,0),5)': 94.63436, 'ROUND(YIELD(DATE(2008,2,15),DATE(2016,11,15),0.0575,95.04287,100,2,0),6)': 0.065, 'ROUND(PRICEDISC(DATE(2008,2,16),DATE(2008,3,1),0.0525,100,2),2)': 99.8,
  'ROUND(PRICEMAT(DATE(2008,2,15),DATE(2008,4,13),DATE(2007,11,11),0.061,0.061,0),6)': 99.984499, 'ROUND(YIELDDISC(DATE(2008,2,16),DATE(2008,3,1),99.795,100,2),6)': 0.052823, 'ROUND(YIELDMAT(DATE(2008,3,15),DATE(2008,11,3),DATE(2007,11,8),0.0625,100.0123,0),6)': 0.060954,
  'ROUND(DISC(DATE(2018,7,1),DATE(2048,1,1),97.975,100,1),6)': 0.000686, 'ROUND(INTRATE(DATE(2008,2,15),DATE(2008,5,15),1000000,1014420,2),5)': 0.05768, 'ROUND(RECEIVED(DATE(2008,2,15),DATE(2008,5,15),1000000,0.0575,2),2)': 1014584.65,
  'ROUND(ACCRINT(DATE(2008,3,1),DATE(2008,8,31),DATE(2008,5,1),0.1,1000,2,0),6)': 16.666667, 'ROUND(ACCRINT(44348,44531,44531,0.025,5000,2,2),6)': 63.541667, 'ROUND(ACCRINT(44348,44531,44621,0.025,5000,2,1),6)': 93.237705, 'ROUND(ACCRINTM(DATE(2008,4,1),DATE(2008,6,15),0.1,1000,3),5)': 20.54795, 'ROUND(DURATION(DATE(2018,7,1),DATE(2048,1,1),0.08,0.09,2,1),6)': 10.919145,
  'ROUND(MDURATION(DATE(2008,1,1),DATE(2016,1,1),0.08,0.09,2,1),5)': 5.73567, 'ROUND(TBILLEQ(DATE(2008,3,31),DATE(2008,6,1),0.0914),6)': 0.094151, 'ROUND(TBILLPRICE(DATE(2008,3,31),DATE(2008,6,1),0.09),2)': 98.45, 'ROUND(TBILLYIELD(DATE(2008,3,31),DATE(2008,6,1),98.45),6)': 0.091417,
}));

test('interest that has come up on dates after 9999 is none, as in Excel', () => check({
  'ACCRINT(1,99999999,12,0.1,1000,1)': '#NUM!', 'ACCRINT(1,2958466,12,0.1,1000,1)': '#NUM!', 'ACCRINT(1,100,2958466,0.1,1000,1)': '#NUM!', 'ACCRINT(2958466,2958470,2958480,0.1,1000,1)': '#NUM!',
  'ACCRINT(40000,40100,2958465,0.1,1000,4)': '#NUM!', 'ROUND(ACCRINT(40000,40100,2958465,0.1,1000,4,0,FALSE),6)': 799048.611111, 'ROUND(ACCRINT(40000,2958465,2958400,0.1,1000,4),6)': 799030.833333, // the next coupon may not be after it either
  'ACCRINTM(1,2958465,0.1,1000)': 810000, 'ACCRINTM(1,2958466,0.1,1000)': '#NUM!',
}));

test('ACCRINT steps through short months in both directions, keeping a payment at month end there', () => check({
  // From 29 August it goes on to 28 February and back to 28 August. From 28 February it goes back to 31 August.
  'ACCRINT(DATE(2020,2,28),DATE(2020,8,29),DATE(2021,3,1),1,2,2,1)': 2.00549450549451,
  'ACCRINT(DATE(2020,2,28),DATE(2020,8,29),DATE(2021,2,28),1,2,2,2)': 2.02219152854512,
  'ACCRINT(DATE(2020,3,1),DATE(2021,2,28),DATE(2020,12,31),1,2,2,4)': 1.65561694290976,
  'ACCRINT(DATE(2020,3,1),DATE(2021,2,28),DATE(2021,5,15),1,2,2,4,FALSE)': 2.40561694290976,
}));

test('ACCRINT can start on a coupon schedule that predates the issue', () => check({
  'ACCRINT(DATE(2020,8,30),DATE(2020,5,1),DATE(2020,12,31),1,2,2,1)': 0.672061634018156,
  'ACCRINT(DATE(2020,8,30),DATE(2020,5,1),DATE(2020,12,31),1,1,1,0)': 1 / 3,
  'ACCRINT(10,10,31,0.05,1000,1,0,TRUE)': 2.91666666666667,
  'ACCRINT(10,10,31,0.05,1000,1,0,FALSE)': '#NUM!',
  'ACCRINT(5,DATE(2024,6,30),DATE(2029,8,31),0.1,1000,2,3)': 0,
  'ACCRINT(0,400,500,1,1,1)': '#NUM!',
}));

test('YIELD reports no solution when the price is still too high at the last trial yield', () => check({
  'YIELD(DATE(2020,8,30),DATE(2028,2,29),103,97.5,1000,4,2)': '#NUM!',
}));

test('with one coupon left YIELD uses the days until maturity and can fall below minus one', () => check({
  'ROUND(YIELD(45291,45352,0.5,250000,97.5,2,1),9)': -5.964289375,
  'ROUND(YIELD(45291,45352,0.5,250000,97.5,2,0),9)': -5.898747734,
  'ROUND(YIELD(45123,45153,0.05,500,100,4,2),9)': -9.786844628,
  'ROUND(YIELD(45123,45153,0.05,500,100,4,3),9)': -9.786844628,
  'YIELD(DATE(2023,12,30),DATE(2023,12,31),0.05,500,100,4,0)': 0,
}));

test('an overflowing discount factor invalidates the duration even if earlier coupons have value', () => check({
  'MDURATION(43466,47361,0.05,8000000000,4,2)': '#NUM!', 'DURATION(43466,47361,0.05,80000000,4,2)': '#NUM!',
  'ROUND(DURATION(43466,47361,0.05,8000000,4,2),9)': 0.161111236,
}));

test('depreciation checks the terms before the basis', () => check({
  'AMORLINC(0,10,20,0,1,0.1,"x")': '#NUM!', 'AMORDEGRC(0,10,20,0,1,0.1,"x")': '#NUM!',
  'AMORLINC(100,10,20,50,1,0.1,"x")': '#VALUE!',
}));

test('bonds with an odd first or last period', () => check({
  'ROUND(ODDFPRICE(DATE(2008,11,11),DATE(2021,3,1),DATE(2008,10,15),DATE(2009,3,1),0.0785,0.0625,100,2,1),2)': 113.6, 'ROUND(ODDFYIELD(DATE(2008,11,11),DATE(2021,3,1),DATE(2008,10,15),DATE(2009,3,1),0.0575,84.5,100,2,0),6)': 0.077246,
  'ROUND(ODDLPRICE(DATE(2008,2,7),DATE(2008,6,15),DATE(2007,10,15),0.0375,0.0405,100,2,0),2)': 99.88, 'ROUND(ODDLYIELD(DATE(2008,4,20),DATE(2008,6,15),DATE(2007,12,24),0.0375,99.875,100,2,0),6)': 0.045192,
}));

test('coupons', () => check({
  'COUPDAYBS(DATE(2011,1,25),DATE(2011,11,15),2,1)': 71, 'COUPDAYS(DATE(2011,1,25),DATE(2011,11,15),2,1)': 181, 'COUPDAYSNC(DATE(2011,1,25),DATE(2011,11,15),2,1)': 110, 'COUPNCD(DATE(2011,1,25),DATE(2011,11,15),2,1)': 40678, 'COUPNUM(DATE(2007,1,25),DATE(2008,11,15),2,1)': 4,
  'COUPPCD(DATE(2011,1,25),DATE(2011,11,15),2,1)': 40497, 'COUPNUM(DATE(2008,1,25),DATE(2007,11,15),2)': '#NUM!', 'COUPNUM(DATE(2007,1,25),DATE(2008,11,15),3)': '#NUM!',
}));

test('coupon dates are checked before the frequency, and the frequency before the basis', () => check({
  'COUPDAYBS(10,9,"x")': '#NUM!', 'COUPPCD(10,9,)': '#NUM!', 'COUPPCD(10,20,)': '#N/A',
  'COUPNUM(10,20,3,"x")': '#NUM!', 'COUPDAYBS(10,20,"x",9)': '#VALUE!',
  'DURATION(10,20,1,1,3,"x")': '#NUM!', 'ODDLPRICE(10,20,1,1,1,1,3,"x")': '#NUM!',
  'ACCRINT(40000,40100,41000,0.05,1000,3,FALSE)': '#NUM!',
}));

test('discount and price functions check the basis before the terms', () => check({
  'DISC(,20,1,5,"x")': '#VALUE!', 'DISC("x",20,1,5,8)': '#NUM!', 'PRICEMAT("x",20,1,1,1,9)': '#NUM!',
  'PRICE(10,20,"x",1,100,2,9)': '#NUM!', 'PRICE(10,20,"x",1,100,3,0)': '#VALUE!',
  'RECEIVED(,20,1,5,1)': '#N/A', 'YIELDDISC("x",20,1,5,9)': '#NUM!',
}));

test('the last days of February 1900 count differently for the calendar and for coupons', () => check({
  'COUPDAYS(1,59,4,1)': 92, 'COUPDAYS(1,60,4,1)': 90, 'COUPDAYS(31,121,4,1)': 90, 'COUPDAYS(30,121,4,1)': 31,
  'COUPNCD(1,60,4,0)': 60, 'COUPDAYSNC(7.25,DATE(2029,8,31),4,0)': 53, 'COUPDAYS(0,91,4,1)': 92,
}));

test('bond dates and bases round down and the face value must be a number', () => check({
  'COUPDAYBS(-0.2,45000,1)': '#NUM!', 'ACCRINTM(-0.2,45000,0.05,100)': '#NUM!',
  'YEARFRAC(44331,45000,-0.1)': '#NUM!', 'ODDLYIELD(44331,45000,44073,0.05,101.25,100,2,-0.1)': '#NUM!',
  'ACCRINTM(40000,45000,0.05,TRUE)': '#VALUE!', 'ACCRINT(40000,40900,45000,0.05,FALSE,1)': '#VALUE!',
}));

test('a last odd period needs a regular coupon on or before the last payment', () => check({
  'ODDLPRICE(45000,46000,343,0.05,0.1,100,1)': '#NUM!', 'ISNUMBER(ODDLPRICE(45000,46000,344,0.05,0.1,100,1))': true,
  'ODDLYIELD(45000,46000,160,0.05,99.2,100,2)': '#NUM!', 'ISNUMBER(ODDLYIELD(45000,46000,161,0.05,99.2,100,2))': true,
}));

test('no days left after the last odd coupon period gives zero yield', () => check({
  // The period from 29 February ends on 29 August even though maturity is 31 August.
  'ROUND(ODDLPRICE(44072,44074,43890,0.05,0.1,107,2),8)': 107.01396648,
  'ODDLPRICE(44073,44074,43890,0.05,0.1,107,2)': 107, 'ODDLPRICE(44073,44074,43890,0.05,0.1,107,2,1)': 107,
  'ODDLYIELD(44072,44074,43890,0.05,98,107,2)': 0, 'ODDLYIELD(44073,44074,43890,0.05,98,107,2,1)': 0,
  'ODDLYIELD(44073,44074,43890,0.05,0,107,2)': '#NUM!', 'ODDLYIELD(44073,44074,43921,0.05,98,107,2)': 0,
}));

test('days at the end of a month count for bonds as Excel 2021 counts them', () => check({
  // The days from one coupon to the next lose the end of a month on the way back from maturity, except before one at the end of a month
  'COUPDAYS(DATE(2021,5,15),DATE(2029,8,31),2,1)': 181, 'COUPDAYS(DATE(2021,8,30),DATE(2029,8,31),2,1)': 184, 'COUPDAYS(DATE(2021,8,31),DATE(2029,8,31),2,1)': 181, 'COUPDAYS(DATE(2021,9,15),DATE(2029,8,31),4,1)': 92,
  'COUPDAYS(DATE(2021,11,28),DATE(2029,8,31),4,1)': 91, 'COUPDAYS(DATE(2021,11,30),DATE(2029,8,31),4,1)': 90, 'COUPDAYS(DATE(2021,5,30),DATE(2029,5,31),2,1)': 182, 'COUPDAYSNC(DATE(2021,3,8),DATE(2030,8,29),2,0)': 171,
  // At maturity: what is left is the whole less what has passed, in years of one length
  'ROUND(PRICEMAT(DATE(2023,12,31),DATE(2031,11,15),DATE(2019,1,1),0.05,0.04),8)': 100, 'ROUND(PRICEMAT(DATE(2023,12,31),DATE(2031,11,15),DATE(2019,1,1),0.05,0.04,1),8)': 100.00327967, 'ROUND(YIELDMAT(DATE(2023,12,31),DATE(2031,11,15),DATE(2019,1,1),0.05,97.5),8)': 0.04340875,
  // After the last coupon: maturity at the end of a month, a coupon at the end of February, a maturity one day later in the month than the last coupon
  'ROUND(ODDLPRICE(DATE(2023,12,31),DATE(2031,11,15),DATE(2019,1,1),0.05,0.1,100,2),8)': 66.95027195, 'ROUND(ODDLPRICE(DATE(2023,12,31),DATE(2029,8,31),DATE(2019,2,28),0.05,0.1,100,2),8)': 73.3214268, 'ROUND(ODDLPRICE(DATE(2020,2,29),DATE(2029,8,31),DATE(2018,8,31),0.05,0.1,100,2),8)': 72.16755956,
  // The first coupon is one of those before maturity
  'ODDFPRICE(DATE(2019,3,31),DATE(2023,4,17),DATE(2016,5,2),DATE(2020,7,29),0.05,0.1,100,2,1)': '#NUM!', 'ISNUMBER(ODDFPRICE(DATE(2028,8,1),DATE(2030,8,31),DATE(2028,6,1),DATE(2029,2,28),0.05,0.1,100,2))': true, 'ODDFPRICE(DATE(2028,8,1),DATE(2030,8,31),DATE(2028,6,1),DATE(2029,2,27),0.05,0.1,100,2)': '#NUM!',
  // From the issue to the first payment, and from there in whole periods
  'ROUND(ACCRINT(DATE(2018,10,24),DATE(2018,12,1),DATE(2020,7,15),0.05,1000,2,2),6)': 86.388889, 'ROUND(ACCRINT(DATE(2018,11,1),DATE(2018,11,30),DATE(2021,4,15),0.05,1000,4,3),6)': 122.773973,
}));

test('what is written off is rounded only in the first period, and no more than there is', () => check({
  ...Object.fromEntries([30, 26, 16, 10, 6, 5, 5, 0].map((amount, period) => [`AMORDEGRC(100,DATE(2023,3,15),DATE(2023,12,31),0,${period},0.15,1)`, amount])),
  ...Object.fromEntries([48, 26, 26, 0].map((amount, period) => [`AMORDEGRC(100,DATE(2023,3,15),DATE(2023,12,31),0,${period},0.4,1)`, amount])),
  ...Object.fromEntries([10, 41, 0].map((amount, period) => [`AMORDEGRC(100,DATE(2023,3,15),DATE(2023,12,31),90,${period},0.3,1)`, amount])),
  'AMORDEGRC(100,DATE(2023,3,15),DATE(2023,12,31),97.5,0,0.15,1)': 3, 'AMORDEGRC(100,DATE(2023,3,15),DATE(2023,12,31),97.5,1,0.15,1)': 0, 'AMORDEGRC(100,DATE(2023,3,15),DATE(2023,12,31),0,0,0.5,1)': '#NUM!',
  'AMORLINC(100,DATE(2023,3,15),DATE(2023,12,31),90,0,0.4)': 10, 'AMORLINC(100,DATE(2023,3,15),DATE(2023,12,31),90,1,0.4)': 0,
}));

test('FVSCHEDULE reads text as a number only in a single cell', () => check({
  'FVSCHEDULE(2,A1)': 4, 'FVSCHEDULE(2,A1:A2)': '#VALUE!', 'FVSCHEDULE(2,{1;"1"})': '#VALUE!', 'FVSCHEDULE(2,A2:A4)': 16,
}, { A1: '1', A2: 1, A4: 3 }));

test('MIRR discounting at minus one and DB with a life out of range', () => check({
  'MIRR({-1,1},0,-1)': '#DIV/0!', 'MIRR({1,-1},-1,0)': '#DIV/0!', 'MIRR({-1,1},-1,0)': 0,
  'DB(100,10,2147483647,1)': 0, 'DB(100,10,2147483648,1)': '#NUM!',
}));
