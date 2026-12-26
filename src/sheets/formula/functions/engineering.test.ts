import { expect, test } from 'vitest';
import { type Cases, results } from '../testing.ts';

const check = async (cases: Cases, cells?: Parameters<typeof results>[1]) => expect(await results(cases, cells)).toEqual(cases);

test('numbers in other bases', () => check({
  'BIN2DEC(1111111111)': -1, 'BIN2HEX(11111011,4)': '00FB', 'BIN2DEC(12)': '#NUM!', 'DEC2BIN(9,4)': '1001', 'DEC2BIN(-100)': '1110011100', 'DEC2BIN(512)': '#NUM!', 'DEC2HEX(-54)': 'FFFFFFFFCA', 'HEX2DEC("FFFFFFFF5B")': -165, 'HEX2BIN("B7")': '10110111',
  'HEX2OCT("F",3)': '017', 'OCT2DEC(7777777533)': -165, 'OCT2HEX(100,4)': '0040', 'DEC2OCT(58,3)': '072', 'DEC2HEX(100,1)': '#NUM!', 'BITAND(13,25)': 9, 'BITOR(23,10)': 31, 'BITXOR(5,3)': 6, 'BITLSHIFT(4,2)': 16, 'BITRSHIFT(13,2)': 3, 'BITAND(-1,1)': '#NUM!', 'BITLSHIFT(1,48)': '#NUM!',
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
