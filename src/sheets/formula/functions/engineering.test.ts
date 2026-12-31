import { expect, test } from 'vitest';
import { type Cases, results } from '../testing.ts';

const check = async (cases: Cases, cells?: Parameters<typeof results>[1]) => expect(await results(cases, cells)).toEqual(cases);

test('complex components have an extra decimal place and keep 15 significant digits with large exponents', () => check({
  '1e-19&""': '1E-19', '1e20&""': '1E+20',
  'COMPLEX(1e-19,1e20)': '0.0000000000000000001+100000000000000000000i',
  'COMPLEX(1e-20,-1e21,"j")': '1E-20-1E+21j',
  'COMPLEX(1.23456789012345e-5,1.23456789012345e-6)': '0.0000123456789012345+1.23456789012345E-06i',
  'COMPLEX(1.23456789012345e99,-1.23456789012345e-100)': '1.23456789012345E+99-1.23456789012345E-100i',
  'IMCSC("-5+12i")': '0.0000117836687482814-3.48576140783804E-06i',
  'IMSEC("-5+12i")': '3.48576140854289E-06+0.0000117836687488848i',
}));

test('IMDIV follows Excel for either larger component, exact cancellation and extreme magnitudes', () => check({
  'IMDIV("-1.75i","7+3i")': '-0.0905172413793104-0.211206896551724i',
  'IMDIV("-5+12i","-8+19i")': '0.630588235294118-0.00235294117647058i',
  'IMDIV("3+4i","-4+3i")': '-i', 'IMDIV("6-10i","3-5i")': '2',
  'IMDIV("8e307+8e307i","8e307+8e307i")': '1',
  'IMDIV("1e308+1e308i","1e308+1e308i")': '#NUM!',
  'IMDIV("1e-300+1e-300i","5e-301+5e-301i")': '2',
  'IMDIV("2e-200+3e-200i","2e-200-3e-200i")': '-0.384615384615385+0.923076923076923i',
}));

test('IMPOWER reads the complex number before the exponent', () => check({
  'IMPOWER("abc",)': '#NUM!', 'IMPOWER("abc",1/0)': '#NUM!', 'IMPOWER("2+i",)': '#N/A', 'IMPOWER(1,1/0)': '#DIV/0!',
}));

test('numbers in other bases', () => check({
  'BIN2DEC(1111111111)': -1, 'BIN2HEX(11111011,4)': '00FB', 'BIN2DEC(12)': '#NUM!', 'DEC2BIN(9,4)': '1001', 'DEC2BIN(-100)': '1110011100', 'DEC2BIN(512)': '#NUM!', 'DEC2HEX(-54)': 'FFFFFFFFCA', 'HEX2DEC("FFFFFFFF5B")': -165, 'HEX2BIN("B7")': '10110111',
  'HEX2OCT("F",3)': '017', 'OCT2DEC(7777777533)': -165, 'OCT2HEX(100,4)': '0040', 'DEC2OCT(58,3)': '072', 'DEC2HEX(100,1)': '#NUM!', 'BITAND(13,25)': 9, 'BITOR(23,10)': 31, 'BITXOR(5,3)': 6, 'BITLSHIFT(4,2)': 16, 'BITRSHIFT(13,2)': 3, 'BITAND(-1,1)': '#NUM!', 'BITLSHIFT(1,48)': '#NUM!',
}));

test('Bessel orders round down, and very high orders can give zero without iterating', () => check({
  'BESSELJ(1,-0.5)': '#NUM!', 'BESSELI(1,-0.5)': '#NUM!', 'BESSELK(1,-0.5)': '#NUM!', 'BESSELY(1,-0.5)': '#NUM!',
  'BESSELI(1,128512)': 0, 'BESSELJ(-1,10001)': 0, 'BESSELI(0,45000)': 0,
  'BESSELJ(1,10000000)': 0, 'BESSELI(1,10000001)': '#NUM!',
}));

test('units', () => check({
  'CONVERT(1,"lbm","kg")': 0.45359237, 'CONVERT(68,"F","C")': 20, 'CONVERT(2.5,"ft","sec")': '#N/A', 'CONVERT(CONVERT(100,"ft","m"),"ft","m")': 9.290304, 'CONVERT(1,"kibyte","bit")': 8192, 'CONVERT(1,"mi","m")': 1609.344, 'CONVERT(1,"km","cm")': 100000, 'CONVERT(1,"x","m")': '#N/A',
}));

test('complex numbers', () => check({
  'COMPLEX(3,4)': '3+4i', 'COMPLEX(0,1,"j")': 'j', 'COMPLEX(1,0)': '1', 'COMPLEX(1,1,"k")': '#VALUE!', 'IMABS("5+12i")': 13, 'IMREAL("6-9i")': 6, 'IMAGINARY("-j")': -1, 'IMSUM(" - 1,000 + 14 i ",0)': '-1000+14i', 'IMREAL("1.5e+2-i")': 150, 'IMAGINARY("1 -i")': -1, 'IMREAL("1 - i")': '#NUM!', 'IMREAL("1 1")': '#NUM!', 'IMREAL("1,1")': '#NUM!', 'IMREAL("")': '#NUM!', 'IMREAL("3I")': '#NUM!', 'IMREAL("1i2")': '#NUM!', 'IMARGUMENT("3+4i")': 0.9272952180016122, 'IMSUM("3+4i","5-3i")': '8+i',
  'IMSUB("13+4i","5+3i")': '8+i', 'IMPRODUCT("3+4i","5-3i")': '27+11i', 'IMDIV("-238+240i","10+24i")': '5+12i', 'IMCONJUGATE("3+4i")': '3-4i', 'IMABS("x")': '#NUM!', 'IMPOWER("2+3i",3)': '-46+9.00000000000001i', 'IMSQRT("-4")': '1.22464679914735E-16+2i', 'IMDIV("1","0")': '#NUM!',
  'IMTAN("5+12j")': '-4.10750577733132E-11+1.00000000006335j', 'IMCOT("0")': '#NUM!',
}));

test('Bessel and error functions', () => check({
  'BESSELJ(1.9,2)': 0.329925727692387, 'BESSELI(1.5,1)': 0.981666428577908, 'BESSELK(1.5,1)': 0.277387800456844, 'BESSELY(2.5,1)': 0.145918137966786, 'BESSELJ(1,-1)': '#NUM!', 'ERF(0.745)': 0.707928920095949, 'ERF(0,1)': 0.842700792949715, 'ERFC(1)': 0.157299207050285,
  'DELTA(5,4)': 0, 'GESTEP(5,4)': 1,
}));

test('complex division when squaring would overflow or give zero', () => check({
  'IMDIV(1,1e-250)': '1E+250', 'IMDIV(1,"1e250+2e250i")': '2E-251-4E-251i', 'IMDIV(1e250,1e250)': '1',
  'IMCSCH(1000)': '0', 'IMSECH(1000)': '0', 'IMSEC("1000i")': '0', 'IMTAN("1+500i")': 'i', 'IMCOT("1+500i")': '-i',
  'IMCOSH(710)': '#NUM!', 'IMSIN(134217728)': '#NUM!', 'IMEXP("1e9i")': '#NUM!',
}));

test('complex numbers in empty cells and empty strings', () => check({
  'IMSUM(,2)': '#N/A', 'IMPRODUCT("",2)': '#NUM!', 'IMSUM(2,)': '2', 'IMPRODUCT(Z1:Z2,3)': '0',
}));

test('CONVERT uses the application’s constants and accepts the correct spelling and prefixes for that application', async () => {
  // Excel 16.0 build 20326 uses historical values for the atomic mass unit, electronvolt and parsec.
  await check({
    'CONVERT(1E24,"u","g")': 1.660538782, 'CONVERT(1E16,"keV","J")': 1.602176487,
    'CONVERT(1,"pc","m")': 3.0856775812815532e16, 'CONVERT(1,"ly","m")': 9460730472580800,
    'CONVERT(1,"Picapt","Pica")': 1, 'CONVERT(1,"picapt","Pica")': '#N/A', 'CONVERT(1,"lightyear","ly")': '#N/A',
    'CONVERT(1,"kmph","mph")': 1000, 'CONVERT(1,"kp","Pa")': 1000, 'CONVERT(1,"pica3","ft3")': '#N/A',
  });
  const calc: Cases = {
    'CONVERT(1E24,"u","g")': 1.66054010395313, 'CONVERT(1E16,"keV","J")': 1.60219000146921,
    'CONVERT(1,"parsec","m")': 3.08567785708313e16, 'CONVERT(1,"ly","m")': 9460528000000000,
    'CONVERT(1,"picapt","Pica")': 1, 'CONVERT(1,"Picapt","Pica")': '#VALUE!', 'CONVERT(1,"klightyear","ly")': 1000,
    'CONVERT(1,"kmph","mph")': '#VALUE!', 'CONVERT(1,"kp","Pa")': '#VALUE!', 'CONVERT(1,"pica3","picapt^3")': 1727.99999999504,
    'CONVERT(1,"GRT","in3")': 172799.98395775, 'CONVERT(1,"MTON","m3")': 0.0007079211648,
    'CONVERT(1,"Schooner","ml")': 425, 'CONVERT(1,"Humpen","Glass")': 2.5,
    'CONVERT(1,"ridiculous speed","m/s")': 249022.843876884, 'CONVERT(1,"speed","m/s")': '#VALUE!',
    'CONVERT(1,"kg","m")': '#VALUE!', 'CONVERT(1,"foo","Pa")': '#VALUE!',
  };
  expect(await results(calc, {}, { dialect: 'opendocument' })).toEqual(calc);
});
