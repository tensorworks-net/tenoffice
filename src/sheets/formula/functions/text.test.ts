import { expect, test } from 'vitest';
import { type Cases, results } from '../testing.ts';

const check = async (cases: Cases, cells?: Parameters<typeof results>[1]) => expect(await results(cases, cells)).toEqual(cases);

test('parts of text', () => check({
  'LEFT("Sale Price",4)': 'Sale', 'LEFT("abc")': 'a', 'LEFT("abc",-1)': '#VALUE!', 'RIGHT("Sale Price",5)': 'Price', 'MID("Fluid Flow",7,20)': 'Flow', 'MID("abc",0,1)': '#VALUE!', 'MID("abc",9,1)': '',
  'LEN("One  ")': 5, 'LENB("a日本")': 5, 'FIND("M","Miriam McGovern",3)': 8, 'FIND("x","abc")': '#VALUE!', 'SEARCH("e","Statements",6)': 7, 'SEARCH("a?c","xxabc")': 3, 'SEARCH("~*","a*b")': 2, 'SEARCH("~~","a~b")': 2, 'SEARCH("~d","My dear")': 4, 'SEARCH("~","Hello")': 1,
  'REPLACE("abcdefghijk",6,5,"*")': 'abcde*k', 'SUBSTITUTE("Quarter 1, 2011","1","2",3)': 'Quarter 1, 2012', 'SUBSTITUTE("aaa","a","b")': 'bbb', 'SUBSTITUTE("aaa","a","b",)': '#VALUE!', 'SUBSTITUTE("aaa","a","b",TRUE)': '#VALUE!', 'TRIM("  a   b ")': 'a b', 'CLEAN("a"&CHAR(7)&"b")': 'ab',
  'EXACT("Word","word")': false, 'REPT("ab",3)': 'ababab', 'REPT("a",32768)': '#VALUE!',
}));

test('Excel compatibility versions and Calc count surrogate pairs in their own text functions', async () => {
  const cells = { A1: 'A😂B', A2: '😂😂B', A3: 'a\u0301B' };
  const all = {
    'LEFT(A1,2)': 'A😂', 'RIGHT(A1,2)': '😂B', 'RIGHT(A2,2)': '😂B', 'RIGHT(A2,0)': '',
    'LEN(A3)': 3, 'LENB(A1)': 4, 'FINDB("B",A1)': 4, 'SEARCHB("B",A1)': 4, 'SEARCH("??B",A1)': 2,
  };
  const old = {
    ...all, 'LEN(A1)': 4, 'MID(A1,2,1)': '\ud83d', 'REPLACE(A1,2,1,"!")': 'A!\ude02B',
    'FIND("B",A1)': 4, 'SEARCH("b",A1)': 4, 'SEARCH("?B",A1)': 3, 'FIND("",A1)': 1,
  };
  const points = {
    ...all, 'LEN(A1)': 3, 'MID(A1,2,1)': '😂', 'REPLACE(A1,2,1,"!")': 'A!B', 'REPLACE(A1,3,0,"!")': 'A😂!B',
    'FIND("B",A1)': 3, 'SEARCH("b",A1)': 3, 'SEARCH("?B",A1)': '#VALUE!',
  };
  const modern = {
    ...points, 'FIND("",A1)': 1, 'SEARCH("",A1)': 1, 'FIND("B",A1,4)': '#VALUE!', 'SEARCH("b",A1,4)': '#VALUE!',
  };
  const calc = {
    ...points, 'FIND("",A1)': '#VALUE!', 'SEARCH("",A1)': '#VALUE!', 'FIND("B",A1,4)': 3, 'SEARCH("b",A1,4)': 3,
  };
  await check(old, cells);
  expect(await results(old, cells, { calculation: { compatibilityVersion: 1 } })).toEqual(old);
  expect(await results(modern, cells, { calculation: { compatibilityVersion: 2 } })).toEqual(modern);
  expect(await results(calc, cells, { dialect: 'opendocument' })).toEqual(calc);
});

test('PROPER capitalizes a lowercased dotted I while UPPER preserves it', () => check({
  'PROPER("İıi")': 'Iıi', 'UPPER("İ")': 'İ', 'PROPER("ẞ")': 'ẞ',
}));

test('text uses a digit less once the absolute exponent reaches 99', () => check({
  '1.23456789012347E+98&""': '1.23456789012347E+98', '1.23456789012347E-98&""': '1.23456789012347E-98',
  '1.23456789012347E+99&""': '1.2345678901235E+99', '1.23456789012347E-99&""': '1.2345678901235E-99',
  '-1.23456789012347E+300&""': '-1.2345678901235E+300',
}));

test('letters', () => check({
  'UPPER("total")': 'TOTAL', 'PROPER("2-cent\'s worth, 76BudGet")': "2-Cent'S Worth, 76Budget", 'CHAR(65)': 'A', 'CHAR(0)': '#VALUE!', 'CHAR(128)': '€', 'CODE("€")': 128, 'UNICHAR(128512)': '😀', 'UNICODE("😀")': 128512,
  'UNICHAR(0)': '#VALUE!', 'ASC("ＡＢＣ")': 'ABC', 'DBCS("abc")': 'ａｂｃ', 'ROT13("Hello")': 'Uryyb', 'ENCODEURL("a b/ü")': 'a%20b%2F%C3%BC', 'BAHTTEXT(1234)': 'หนึ่งพันสองร้อยสามสิบสี่บาทถ้วน',
}));

test('ASC and JIS keep spaces and handle the asymmetric voiced kana and punctuation mappings', async () => {
  await check({
    'ASC("―　ヴヷヸヹヺー")': '―　ｳﾞﾜﾞヰﾞヱﾞｦﾞｰ',
    'JIS(" ｱﾞｲﾞｳﾞｴﾞｵﾞﾜﾞｦﾞ")': ' ア゛イ゛ウ゛エ゛オ゛ヷヺ',
    'JIS("!""#$%&\'()*+,-./")': '！”＃＄％＆’（）＊＋，－．／', // AOO#78727 and tdf#103550
    'DBCS("ｶﾞﾊﾟﾏﾞ ﾒ")': 'ガパマ゛ メ',
  });
  const calc = { 'ASC("―　ー")': 'ｰ　ｰ' };
  expect(await results(calc, {}, { dialect: 'opendocument' })).toEqual(calc);
});

test('numbers as text and back', () => check({
  'TEXT({1,#DIV/0!},#N/A)': [['#N/A', '#DIV/0!']], 'TEXT(10,"[<10]0.00")': '10', 'TEXT(9,"[<10]0.00")': '9.00', 'TEXT(-1,"yyyy")': '#VALUE!',
  'TEXT(123,"tt.mm")': '#VALUE!', 'TEXT(123,"tt:mm")': 'tt:05', 'TEXT(123,"dd tt")': '02 tt', 'TEXT(123,"d n")': '#VALUE!', 'TEXT(123,"mm###")': '#VALUE!', 'TEXT(0.5,"ss.0000")': '#VALUE!',
  'TEXT(45292.999995370374,"d")': '2', 'TEXT(45292.99999305556,"d")': '1', 'TEXT(2958465.9999953704,"h:mm")': '#VALUE!',
  'TEXT(1234.567,"$#,##0.00")': '$1,234.57', 'TEXT(0.285,"0.0%")': '28.5%', 'TEXT(4.34,"# ?/?")': '4 1/3', 'TEXT(45000,"yyyy-mm-dd")': '2023-03-15', 'TEXT(-5,"0;(0)")': '(5)', 'TEXT("abc","0")': 'abc',
  'FIXED(1234.567,1)': '1,234.6', 'FIXED(1E+21,1)': '1,000,000,000,000,000,000,000.0', 'FIXED(-123456789012345678,-3,TRUE)': '-123456789012345000', 'PROPER("İSTANBUL 𝒳")': 'Istanbul 𝒳', 'FIXED(1234.567,-1,TRUE)': '1230', 'DOLLAR(-1234.567,2)': '($1,234.57)', 'VALUE("$1,000")': 1000, 'VALUE("12%")': 0.12, 'VALUE("x")': '#VALUE!', 'VALUE("1/2/2024")': 45293,
  'VALUE(CHAR(9)&"2")': '#VALUE!', 'VALUE("$"&CHAR(160)&"2")': '#VALUE!', 'INT("1"&CHAR(10))': '#VALUE!', 'VALUE("2"&CHAR(32))': 2,
  'NUMBERVALUE("2.500,27",",",".")': 2500.27, 'NUMBERVALUE("3.5%")': 0.035, 'NUMBERVALUE("9%%")': 0.0009, '1E+21&""': '1E+21', '0.1+0.2&""': '0.3', '1/3&""': '0.333333333333333',
  'VALUETOTEXT("a",1)': '"a"', 'ARRAYTOTEXT({1,"b";TRUE,2},1)': '{1,"b";TRUE,2}', 'ARRAYTOTEXT({1,"b"})': '1, b', 'LEN(ARRAYTOTEXT(REPT("a",16382)&{"","1"}))': 32767, 'ARRAYTOTEXT(REPT("a",16382)&{"1","1"})': '#CALC!', 'ARRAYTOTEXT(1:2)': '#CALC!', 'ARRAYTOTEXT(A:A,1)': '#CALC!',
  'LEN(VALUETOTEXT(REPT("a",32765),1))': 32767, 'VALUETOTEXT(REPT("a",32766),1)': '#CALC!', 'VALUE(REPT("0",254)&"1")': 1, 'VALUE(REPT("0",255)&"1")': '#VALUE!', '(REPT("0",255)&"1")+0': '#VALUE!', 'VALUE("1"&REPT(" ",255))': '#VALUE!',
}));

test('ARRAYTOTEXT propagates an error in a single cell but writes errors within arrays as text', () => check({
  'TYPE(ARRAYTOTEXT(A1))': 16, 'ERROR.TYPE(ARRAYTOTEXT(A1:A1,1))': 2, 'TYPE(ARRAYTOTEXT(NA()))': 16,
  'TYPE(ARRAYTOTEXT({#DIV/0!}))': 2, 'ARRAYTOTEXT({#DIV/0!},1)': '{#DIV/0!}',
  'ARRAYTOTEXT(A1:B1)': '#DIV/0!, 1', 'ARRAYTOTEXT(A1:B1,1)': '{#DIV/0!,1}', 'TYPE(VALUETOTEXT(A1))': 2,
}, { A1: '=1/0', B1: 1 }));

test('TEXT writes all the digits of a mixed fraction and rejects an overflowing numerator', () => check({
  'LEN(TEXT(1E250,"# ?/?"))': 255, 'TEXT(1E251,"# ?/?")': '#VALUE!', 'TEXT(1E300,"# ?/?")': '#VALUE!',
  'TEXT(16384,"?/2")': '#VALUE!', 'TEXT(2147483647,"?/?")': '#VALUE!', 'TEXT(12,"[<10]0")': '12',
}));

test('joining and splitting', () => check({
  'CONCAT(A1:B2,"!")': 'abc!', 'TEXTJOIN(", ",TRUE,A1:B2)': 'a, b, c', 'TEXTJOIN("",TRUE,REPT("a",32767),"b")': '#CALC!', 'LEN(ENCODEURL(REPT("a",32766)))': 32766, 'ENCODEURL(REPT("a",32767))': '#VALUE!', 'TEXTJOIN(", ",FALSE,A1:B2)': 'a, b, c, ', 'TEXTJOIN({"-","/"},TRUE,"a","b","c")': 'a-b/c',
  'TEXTSPLIT("a,b;c",",",";")': [['a', 'b'], ['c', '#N/A']], 'TEXTSPLIT("a,b;c",",",";",,,"")': [['a', 'b'], ['c', '']], 'TEXTSPLIT("a,,b",",",,TRUE)': [['a', 'b']], 'TEXTSPLIT("aXbxc","x",,,1)': [['a', 'b', 'c']],
  'TEXTBEFORE("Red riding hood\'s, red hood","hood",-1)': "Red riding hood's, red ", 'TEXTAFTER("a-b-c","-",2)': 'c', 'TEXTAFTER("a-b","x")': '#N/A', 'TEXTBEFORE("a-b","x",,,1)': 'a-b', 'TEXTAFTER("abc","x",,,,"none")': 'none',
}, { A1: 'a', B1: 'b', A2: 'c' }));

test('regular expressions', () => check({
  'REGEXTEST("alfalfa","a.f")': true, 'REGEXEXTRACT("DylanWilliams","[A-Z][a-z]+")': 'Dylan', 'REGEXEXTRACT("DylanWilliams","[A-Z][a-z]+",1)': [['Dylan', 'Williams']], 'REGEXEXTRACT("ab12","([a-z]+)(\\d+)",2)': [['ab', '12']],
  'REGEXREPLACE("555-1234","(\\d{3})-","***-")': '***-1234', 'REGEXREPLACE("aaa","a","b",2)': 'aba', 'REGEXREPLACE("ab","(a)(b)","$2$1")': 'ba', 'REGEXTEST("a","[")': '#VALUE!', 'REGEXEXTRACT("a","b")': '#N/A',
}));

test('numbers of more than 15 digits, and those that are too small to be written out, as Excel has them', () => check({
  '9999999999999999': 9_999_999_999_999_990, '0.1234567890123456&""': '0.123456789012345', '1/70000&""': '1.42857142857143E-05', '1/7000&""': '0.000142857142857143', '0.00001&""': '0.00001',
  'TEXT(1234.567,"0.0.0")': '1234.5.7', 'TEXT(-0.5,"[h]")': '-12', 'TEXT(-0.5,"[h]:mm")': '#VALUE!', 'TEXT(-0.004,"[ss]")': '-346', 'TEXT(12,"0:00")': '#VALUE!', 'TEXT(12,"0\\:00")': '0:12',
  'TEXT(-0.004,"# ?/8")': '-0    ', 'FIXED(1E+300)': '#VALUE!', 'LEFT("😀x")': '😀', 'RIGHT("x😀",1)': '😀', 'MID("😀x",3,1)': 'x', 'NUMBERVALUE("(5)")': -5,
}));

test('an empty TEXT format leaves alphanumeric identifiers intact (tdf#131536)', () => check({
  'TEXT("L0001","")': 'L0001', 'MID(TEXT(INDEX(A1:A2,2),""),2,4)': '0001',
  'TEXT("123","")': '', 'TEXT(123,"")': '', 'TEXT(FALSE,"")': '',
  'VALUE("1E-8%")': 1e-10, 'VALUE("1.23E+30%")': 1.23e28,
}, { A1: 'Code', A2: 'L0001' }));

test('CLEAN distinguishes Unicode C1 controls from Windows-1252 characters at the same byte positions', async () => {
  // Excel 16.0 build 20326, scalar, dynamic and fixed arrays.
  const codes = Array.from({ length: 255 }, (_, i) => i + 1);
  const control = new Set([129, 141, 143, 144, 157]);
  await check(Object.fromEntries(codes.flatMap((code) => [
    [`LEN(CLEAN(UNICHAR(${code})))`, code < 32 || (code >= 128 && code < 160) ? 0 : 1],
    [`LEN(CLEAN(CHAR(${code})))`, code < 32 || control.has(code) ? 0 : 1],
  ])));
  await check({
    'UNICHAR(55296)': '#N/A', 'UNICHAR(64976)': '#N/A', 'UNICHAR(65007)': '#N/A', 'UNICHAR(65534)': '#N/A',
    'UNICHAR(131070)': '#N/A', 'UNICHAR(1114111)': '#N/A', 'UNICHAR(1114112)': '#VALUE!',
    'UNICODE(UNICHAR(65008))': 65008, 'UNICODE(UNICHAR(65536))': 65536,
  });
  const calc = {
    'UNICODE(CHAR(0))': 0, 'UNICODE(UNICHAR(0))': 0, 'UNICODE(UNICHAR(65535))': 65535,
    'CLEAN(UNICHAR(127)&UNICHAR(888)&UNICHAR(64976)&UNICHAR(131070)&UNICHAR(192513))': '',
    'CLEAN(UNICHAR(160)&UNICHAR(8203)&UNICHAR(57344)&UNICHAR(128060))': '\u00a0\u200b\ue000🐼',
  };
  expect(await results(calc, {}, { dialect: 'opendocument' })).toEqual(calc);
});
