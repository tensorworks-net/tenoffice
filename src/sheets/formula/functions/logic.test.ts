import { expect, test } from 'vitest';
import { type Cases, results } from '../testing.ts';

const check = async (cases: Cases, cells?: Parameters<typeof results>[1]) => expect(await results(cases, cells)).toEqual(cases);

test('choices', () => check({
  'IF(A1>1,"yes","no")': 'yes', 'IF(0,1)': false, 'IF(1,)*1': 0, 'IF(1,)&"a"': 'a', 'CONCATENATE(IF(1,,"b"),"a")': 'a', 'IFERROR(1/0,)+1': 1, 'IF("x",1,2)': '#VALUE!', 'IF({1,0},{1,2},9)': [[1, 9]], 'IFS(FALSE,1,TRUE,2)': 2, 'IFS(FALSE,1)': '#N/A', 'SWITCH(2,1,"a",2,"b","c")': 'b', 'SWITCH(9,1,"a","c")': 'c',
  'SWITCH(9,1,"a")': '#N/A', 'CHOOSE(2,"a","b")': 'b', 'CHOOSE(3,"a","b")': '#VALUE!', 'SUM(CHOOSE(2,A1,A1:A2))': 5, 'ISBLANK(VLOOKUP(2,A1:B2,2,FALSE))': true, 'IFERROR(1/0,"none")': 'none', 'IFNA(NA(),1)': 1, 'IFNA(1/0,1)': '#DIV/0!',
  'AND(A1:A4)': true, 'AND(1,"x")': true, 'OR("",FALSE)': false, 'AND(FALSE,"x",1/0)': '#DIV/0!', 'AND(1,"true")': true, 'AND("x")': '#VALUE!', 'AND(A3)': '#VALUE!', 'OR(FALSE,0,1)': true, 'XOR(TRUE,TRUE,TRUE)': true, 'NOT(0)': true, 'TRUE()': true,
}, { A1: 2, A2: 3, A3: 'x', A4: true }));

test('SWITCH treats empty cells as zero on either side', () => check({
  'SWITCH(A1,"",1,0,2,3)': 2, 'SWITCH(FALSE,A1,1)': '#N/A', 'SWITCH("",A1,1)': '#N/A',
  'SWITCH(A1,B1,1)': 1, 'SWITCH(0,A1,1)': 1,
}));

test('only the part that is chosen is calculated', () => check({ 'IF(TRUE,1,1/0)': 1, 'CHOOSE(1,1,1/0)': 1, 'IFERROR(1,1/0)': 1, 'SWITCH(1,1,2,1/0,3)': 2, 'IFS(TRUE,1,1/0,2)': 1 }));

test('what a value is', () => check({
  'ISBLANK(A9)': true, 'ISBLANK("")': false, 'ISNUMBER(A1)': true, 'ISTEXT(A3)': true, 'ISNONTEXT(A9)': true, 'ISLOGICAL(A4)': true, 'ISERR(NA())': false, 'ISERROR(NA())': true, 'ISNA(NA())': true, 'ISREF(A1)': true, 'ISREF(1)': false,
  'ISEVEN(-2.9)': true, 'ISODD("x")': '#VALUE!', 'ISFORMULA(A5)': true, 'TYPE(1)': 1, 'TYPE("a")': 2, 'TYPE(TRUE)': 4, 'TYPE(NA())': 16, 'TYPE({1,2})': 64, 'ERROR.TYPE(#DIV/0!)': 2, 'ERROR.TYPE(1)': '#N/A', 'N(A4)': 1, 'N(A3)': 0, 'T(1)': '',
  'SHEET()': 1, 'SHEETS()': 1, 'SHEET("Sheet1")': 1, 'CELL("address",B3)': '$B$3', 'CELL("contents",A1)': 2, 'CELL("type",A3)': 'l',
}, { A1: 2, A3: 'x', A4: true, A5: '=1' }));

test('what would need the outside world says so', () => check({ 'WEBSERVICE("http://example.com")': '#BLOCKED!', 'CUBEVALUE("x")': '#N/A', 'HYPERLINK("http://example.com","here")': 'here', 'EUROCONVERT(1.2,"DEM","EUR")': 0.61, 'EUROCONVERT(1,"FRF","DEM",TRUE,3)': 0.29728616 }));

test('LET and LAMBDA', () => check({
  'LET(x,2,y,x*3,x+y)': 8, 'LET(x,1,x,x+1,x)': 2, 'LAMBDA(x,y,x*y)(2,3)': 6, 'LAMBDA(x,y,x*y)(2)': '#VALUE!', 'LAMBDA(x,[y],IF(ISOMITTED(y),x,x+y))(5)': 5, 'LET(f,LAMBDA(n,n*n),f(f(3)))': 81, 'LET(k,10,add,LAMBDA(x,x+k),add(1))': 11,
  'LAMBDA(x,x)': '#CALC!', 'LET(sum,2,SUM(sum,1))': 3,
}));

test('functions that call a lambda', () => check({
  'MAP({1,2;3,4},LAMBDA(x,x*x))': [[1, 4], [9, 16]], 'MAP({1,2},{10,20},LAMBDA(a,b,a+b))': [[11, 22]], 'REDUCE(0,{1,2,3},LAMBDA(sum,x,sum+x*x))': 14, 'REDUCE("",{"a","b"},CONCAT)': 'ab', 'SCAN(0,{1,2,3},LAMBDA(sum,x,sum+x))': [[1, 3, 6]],
  'BYROW({1,2;3,4},SUM)': [[3], [7]], 'BYCOL({1,2;3,4},LAMBDA(c,MAX(c)))': [[3, 4]], 'MAKEARRAY(2,2,LAMBDA(r,c,r*10+c))': [[11, 12], [21, 22]], 'BYROW({1,2},LAMBDA(r,r))': [['#CALC!']], 'MAP({1,2},LAMBDA(a,b,1))': '#VALUE!',
}));

test('names can be functions, also of themselves', async () => {
  const cases: Cases = { 'FACTORIAL(5)': 120, 'Double(FACTORIAL(3))': 12, 'MAP({1,2},Double)': [[2, 4]] };
  const names = [{ name: 'Factorial', formula: 'LAMBDA(n,IF(n<2,1,n*Factorial(n-1)))' }, { name: 'Double', formula: 'LAMBDA(x,2*x)' }];
  expect(await results(cases, {}, { names })).toEqual(cases);
});

test('old Calc currency conversion requires exactly one EUR and treats the currency codes as case sensitive', async () => {
  await check({
    'CONVERT_OOO(100,"ATS","EUR")': 100 / 13.7603, 'CONVERT_OOO(100,"EUR","DEM")': 195.583,
    'CONVERT_OOO(100,"EUR","BGN")': 195.583, 'CONVERT_OOO(100,"EUR","HRK")': 753.45,
    'CONVERT_OOO(100,"EUR","skK")': '#N/A', 'CONVERT_OOO(1,"EUR","EUR")': '#N/A',
    'CONVERT_OOO(1,"DEM","ATS")': '#N/A', 'CONVERT_OOO(1,"kg","g")': '#N/A', 'CONVERT(1,"kg","g")': 1000,
    'EUROCONVERT(100,"EUR","PTE")': 20048, 'EUROCONVERT(1,"EUR","GRD")': 341,
    'EUROCONVERT(1,"EUR","PTE",TRUE)': 200.482, 'EUROCONVERT(100,"EUR","PTE","x")': '#VALUE!',
  });
  const calc: Cases = {
    'EUROCONVERT(100,"EUR","PTE")': 20048.2, 'EUROCONVERT(1,"EUR","GRD")': 340.75,
    'EUROCONVERT(1234.987,"DEM","EUR",TRUE,3)': 631.439, 'EUROCONVERT(1234.987,"FRF","DEM",TRUE,3)': 368.22998159,
    'EUROCONVERT(1234.987,"EUR","FRF",TRUE,3)': 8100.98367559, 'EUROCONVERT(0.5,"EUR","EUR",0,2)': '#VALUE!',
    'EUROCONVERT(1,"EUR","skK")': 30.13, 'EUROCONVERT(1.23456,"EUR","EUR")': 1.23456,
  };
  expect(await results(calc, {}, { dialect: 'opendocument' })).toEqual(calc);
});
