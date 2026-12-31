import { expect, test } from 'vitest';
import { type Cases, results } from '../testing.ts';

const check = async (cases: Cases, cells?: Parameters<typeof results>[1]) => expect(await results(cases, cells)).toEqual(cases);

test('DATE checks the year of the normalized month before applying the day', async () => {
  await check({
    'DATE(0,0,400)': '#NUM!', 'DATE(1900,,32)': '#NUM!', 'DATE(1901,-12,400)': '#NUM!',
    'DATE(1901,-11,29)': 29, 'DATE(0,1,0)': 0, 'DATE(9999,13,-500)': '#NUM!',
  });
  const cases: Cases = {
    'DATE(1903,12,32)': '#NUM!', 'DATE(1904,0,32)': '#NUM!', 'DATE(1903,13,1)': 0,
    'DATE(0,49,1)': 0, 'DATE(1904,2,-30)': 0, 'DATE(1904,2,-31)': '#NUM!',
  };
  expect(await results(cases, {}, { calculation: { date1904: true } })).toEqual(cases);
});

test('DATE allows a small shortfall in the year, month and day', () => check({
  'YEAR(DATE(1-2E-7,1,1))': 1901, 'YEAR(DATE(1-3E-7,1,1))': 1900,
  'MONTH(DATE(2000,8-2E-7,1))': 8, 'DAY(DATE(2000,8,12-3E-7))': 11,
  'DAY(DATE(2000,8,-1E-7))': 31, 'DAY(DATE(2000,8,-2E-7))': 30,
}));

test('days', () => check({
  'DATE(2024,2,30)': 45352, 'DATE(108,1,2)': 39449, 'DATE(2008,-3,2)': 39327, 'DATE(1900,2,29)': 60, 'DATE(10000,1,1)': '#NUM!', 'YEAR(60)': 1900, 'MONTH(60)': 2, 'DAY(60)': 29, 'YEAR(2958465.9)': 9999, 'YEAR(2958466)': '#NUM!', 'DAY(0)': 0, 'MONTH(0)': 1, 'YEAR(-1)': '#NUM!',
  'WEEKDAY(39492)': 5, 'WEEKDAY(39492,2)': 4, 'WEEKDAY(39492,3)': 3, 'WEEKDAY(39492,17)': 5, 'WEEKDAY(39492,9)': '#NUM!', 'WEEKNUM(40977)': 10, 'WEEKNUM(40977,2)': 11, 'ISOWEEKNUM(40977)': 10, 'WEEKNUM(DATE(2021,1,1),21)': 53,
  'DATEVALUE("22-AUG-2011")': 40777, 'DATEVALUE("2011/02/23")': 40597, 'DATEVALUE("x")': '#VALUE!', 'EASTERSUNDAY(2024)': 45382,
}));

test('EASTERSUNDAY uses Calc’s Gregorian range, two-digit years and continuous day count', () => check({
  'EASTERSUNDAY(-1)': '#VALUE!', 'EASTERSUNDAY(-0.25)': 36639, 'EASTERSUNDAY(0)': 36639,
  'EASTERSUNDAY(29)': 47209, 'EASTERSUNDAY(30)': 11068, 'EASTERSUNDAY(99)': 36254,
  'EASTERSUNDAY(100)': '#VALUE!', 'EASTERSUNDAY(1582)': '#VALUE!', 'EASTERSUNDAY(1583)': -115681,
  'EASTERSUNDAY(1600)': -109479, 'EASTERSUNDAY(1899)': -272, 'EASTERSUNDAY(1900)': 106,
  'EASTERSUNDAY(9956)': 2942507, 'EASTERSUNDAY(9957)': '#VALUE!',
}));

test('Excel accepts a month name joined to the day before a comma and space', () => check({
  'DATEVALUE("Jan1, 2015")': 42005, 'DATEVALUE("JANUARY01,  15")': 42005, 'DATEVALUE("Feb29, 1900")': 60,
  'DATEVALUE("Jan1,2015")': '#VALUE!', 'DATEVALUE("Jan1 2015")': '#VALUE!', 'DATEVALUE("Jan.1, 2015")': '#VALUE!',
  'EOMONTH("Jan11, 2015",1)': 42063, 'ISOWEEKNUM("Jan11, 2015")': 2,
}));

test('working days check the weekend and impossible dates before other invalid arguments', () => check({
  'NETWORKDAYS.INTL("x",10,0)': '#NUM!', 'NETWORKDAYS.INTL(,10,0)': '#NUM!', 'NETWORKDAYS.INTL(,10,1)': '#N/A',
  'WORKDAY(0,-1,{"bad"})': '#NUM!', 'WORKDAY(1,-1,{"bad"})': '#VALUE!', 'WORKDAY(2958464,2,{"bad"})': '#NUM!',
}));

test('times', () => check({
  'TIME(12,0,0)': 0.5, 'TIME(27,0,0)': 0.125, 'TIME(0,750,0)': 0.520833333333333333, 'TIMEVALUE("2:24 AM")': 0.1, 'TIMEVALUE("22-Aug-2011 6:35 AM")': 0.274305555555555555, 'HOUR(0.75)': 18, 'MINUTE(0.1)': 24, 'SECOND("4:48:18 PM")': 18,
  'TIMEVALUE("0:65")': 65 / 1440, 'TIMEVALUE("0:240")': 4 / 24, 'TIMEVALUE("25:65")': '#VALUE!',
  'HOUR(0.9999999)': 0,
}));

test('from one day to another', () => check({
  'DAYS("3/15/21","2/1/21")': 42, 'DAYS360("1/30/2011","2/1/2011")': 1, 'DAYS360("1/1/2011","12/31/2011")': 360, 'DAYS360("1/1/2011","12/31/2011",TRUE)': 359, 'DATEDIF("1/1/2001","1/1/2003","Y")': 2, 'DATEDIF("6/1/2001","8/15/2002","D")': 440,
  'DATEDIF("6/1/2001","8/15/2002","YD")': 75, 'DATEDIF("6/1/2001","8/15/2002","MD")': 14, 'DATEDIF(2,1,"D")': '#NUM!', 'EDATE("1/31/2011",1)': 40602, 'EOMONTH("1/1/2011",-3)': 40482,
  'YEARFRAC("1/1/2012","7/30/2012")': 0.58055555555555555, 'YEARFRAC("1/1/2012","7/30/2012",1)': 0.57650273224043716, 'YEARFRAC("1/1/2012","7/30/2012",3)': 0.57808219178082192,
}));

test('DATEDIF YD counts whole months from the start and borrows days from the end', () => check({
  'DATEDIF(DATE(2012,2,29),DATE(2013,3,1),"yd")': 0,
  'DATEDIF(DATE(2011,2,28),DATE(2012,3,1),"YD")': 2,
  'DATEDIF(DATE(2011,1,1),DATE(2012,3,1),"YD")': 59,
  'DATEDIF(DATE(2011,3,1),DATE(2012,2,29),"YD")': 365,
  'DATEDIF(DATE(1988,6,22),DATE(2012,5,11),"YD")': 323,
  'DATEDIF(60,426,"YD")': 0,
  'DATEDIF(DATE(2099,6,16),DATE(2100,3,16),"YD")': 274,
  'DATEDIF(DATE(2100,1,1),DATE(2100,3,1),"YD")': 59,
}));

test('DAYS360 starts at the end of February 1900 on day 60, YEARFRAC on day 59', () => check({
  'DAYS360(59,61)': 3, 'DAYS360(60,61)': 1, 'DAYS360(60,61,TRUE)': 2,
  'YEARFRAC(59,61)': 1 / 360, 'YEARFRAC(60,61)': 2 / 360, 'YEARFRAC(59,60)': -1 / 360,
}));

test('a date outside the calendar is invalid even if the answer would fit', () => check({
  'EDATE(31,-1)': '#NUM!', 'EOMONTH(1,-1)': '#NUM!', 'EDATE(-0.2,1)': '#NUM!',
  'EDATE(2958466,-1)': '#NUM!', 'EOMONTH(2958466,-1)': '#NUM!', 'YEARFRAC(1,2958466,2)': '#NUM!',
  'DATEDIF(1,2958466,"D")': '#NUM!', 'WORKDAY(2958466,-12)': '#NUM!', 'WORKDAY.INTL(2958466,0)': '#NUM!',
}));

test('zero working days leaves the date alone without looking at weekends or holidays', () => check({
  'WORKDAY(44000,0,{"a"})': 44000, 'WORKDAY.INTL(44000,0,0)': 44000,
}));

test('NETWORKDAYS.INTL checks a holiday given by itself against Saturday and Sunday', () => check({
  'NETWORKDAYS.INTL(44002,44002,11,44002)': 1, 'NETWORKDAYS.INTL(44002,44002,11,{44002})': 0,
  'NETWORKDAYS.INTL(44004,44004,2,44004)': -1, 'NETWORKDAYS.INTL(44004,44004,2,{44004})': 0,
  'NETWORKDAYS(1,45000,"8000000000")': '#NUM!', 'WORKDAY(15,1,"")': '#VALUE!',
}));

test('working days', () => check({
  'NETWORKDAYS("10/1/2012","3/1/2013")': 110, 'NETWORKDAYS("10/1/2012","3/1/2013",A1:A3)': 107, 'NETWORKDAYS("3/1/2013","10/1/2012")': -110, 'WORKDAY("10/1/2008",151)': 39933, 'WORKDAY("10/1/2008",151,B1:B3)': 39938,
  'NETWORKDAYS.INTL("1/1/2006","1/31/2006")': 22, 'NETWORKDAYS.INTL("1/1/2006","2/1/2006",7,{"1/2/2006","1/16/2006"})': 22, 'NETWORKDAYS.INTL("1/1/2006","2/1/2006","0010001",{"1/2/2006","1/16/2006"})': 20,
  'WORKDAY.INTL("1/1/2012",30,17)': 40944, 'WORKDAY.INTL("1/1/2012",90,11)': 41013, 'WORKDAY.INTL("1/1/2012",1,"1111111")': '#VALUE!', 'WORKDAY.INTL("1/1/2012",30,0)': '#NUM!', 'WORKDAY(40909,-1)': 40907,
}, { A1: 41235, A2: 41247, A3: 41295, B1: 39778, B2: 39786, B3: 39834 }));

// Day by day is what these mean, and what they are held against: there may be a hundred thousand of them, each over a hundred years.
test('working days a long way off, with holidays in a row and at weekends', async () => {
  const holidays = [40000, 40001, 40002, 40003, 40004, 40005, 40010, 40100, 40101, 40107, 39990, 39983, 39982, 39981], off = `{${holidays.join(';')}}`, cases: Record<string, number> = {};
  for (const week of ['0000011', '1010100', '0111111']) for (const from of [39989, 40000, 40003]) for (const count of [1, 4, 5, 6, 23, 80, 2000, -1, -5, -7, -31, -2000]) {
    let day = from;
    for (let left = Math.abs(count); left; ) {
      day += Math.sign(count);
      if (week[(day + 5) % 7] === '0' && !holidays.includes(day)) left--;
    }
    cases[`WORKDAY.INTL(${from},${count},"${week}",${off})`] = day;
  }
  expect(await results(cases)).toEqual(cases);
  await check({ 'WORKDAY(45000,1E+300,B1)': '#NUM!', 'WORKDAY(45000,-1E+9,B1)': '#NUM!', 'WORKDAY(45000,2000000,B1)': 2_845_001 }, { B1: 45001 });
});

test('days from 1904', async () => {
  const easter: Cases = { 'EASTERSUNDAY(1904)': 93, 'EASTERSUNDAY(1899)': -1734 };
  expect(await results(easter, {}, { calculation: { date1904: true } })).toEqual(easter);
  const cases: Cases = { 'DATE(1904,1,1)': 0, 'DATE(2024,1,1)': 43830, 'YEAR(0)': 1904, 'WEEKDAY(0)': 6, 'DATEVALUE("1/1/1904")': 0, 'DATE(1903,1,1)': '#NUM!', 'YEAR("1/1/2024")': 2024 };
  expect(await results(cases, {}, { calculation: { date1904: true } })).toEqual(cases);
});

test('Excel applies the 1904 offset to month ends, coupon dates and the limits of the calendar', async () => {
  const cases: Cases = {
    'EDATE(0,-48)': -1461, 'EOMONTH(0,-1)': -1, 'COUPPCD(0,450,1)': -281, 'COUPNUM(0,450,1)': 2,
    'YEAR(2957003)': 9999, 'YEAR(2957004)': '#NUM!', 'YEARFRAC(0,59)': 59 / 360, 'YEARFRAC(0,2955542)': '#NUM!',
    'YEARFRAC(0,2955542,2)': 2955542 / 360, 'WORKDAY(2955542,0)': '#NUM!', 'WORKDAY(2955542,-1)': 2955540,
  };
  expect(await results(cases, {}, { calculation: { date1904: true } })).toEqual(cases);
});

test('OpenDocument reads a compact AM or PM suffix supplied by another cell', async () => {
  const cases: Cases = {
    'TIMEVALUE(A1)': 0, 'VALUE(A2)': 2 / 3, 'TIMEVALUE(A3)': 0.5,
    'TIMEVALUE("04:02:03"&"pm")': 57723 / 86400, 'TIMEVALUE("13:00pm")': '#VALUE!', 'TIMEVALUE("4P")': '#VALUE!',
  };
  expect(await results(cases, { A1: '12:00am', A2: '4PM', A3: '12Pm' }, { dialect: 'opendocument' })).toEqual(cases);
});

test('Calc DATE normalizes each component before testing the Gregorian cutover', async () => {
  const cases: Cases = {
    'DATE(,1,1)': '#VALUE!', 'DATE(0,1,1)': 36526, 'DATE(0,0,0)': 36494, 'DATE(29,1,1)': 47119,
    'DATE(30,1,1)': 10959, 'DATE(99,1,1)': 36161, 'DATE(100,1,1)': '#VALUE!', 'DATE(-1,1,1)': '#VALUE!',
    'DATE(1582,10,14)': '#VALUE!', 'DATE(1582,10,15)': -115858, 'DATE(1582,11,-16)': -115858,
    'DATE(1899,12,29)': -1, 'DATE(1900,1,1)': 2, 'DATE(1900,2,28)': 60, 'DATE(1900,2,29)': 61,
    'DATE(1900,3,1)': 61, 'DATE(1901,-11,1)': 2, 'DATE(2024,-1.5,1)': 45231, 'DATE(2020,1,-0.1)': 43830,
    'DATE(10000,1,1)': 2958466, 'DATE(32767,12,32)': 11274306, 'DATE(32768,1,1)': '#VALUE!',
    'DATE(2020,1,32768)': '#VALUE!', 'DATE(2020,1,-32768)': 11062, 'DAY(DATE(1900,2,29))': 1,
  };
  expect(await results(cases, {}, { dialect: 'opendocument' })).toEqual(cases);
  const mac: Cases = { 'DATE(1903,12,31)': -1, 'DATE(1904,1,1)': 0, 'DATE(1900,1,1)': -1460 };
  expect(await results(mac, {}, { dialect: 'opendocument', calculation: { date1904: true } })).toEqual(mac);
});

test('Calc reads Julian date text through 4 October 1582 and Gregorian text from 15 October', async () => {
  const cases: Cases = {
    'DATEVALUE("0001-01-01")': -693595, 'DATEVALUE("0999-01-01")': -329076, 'DATEVALUE("1500-02-29")': -146027,
    'DATEVALUE("1582-10-04")': -115859, 'DATEVALUE("1582-10-05")': '#VALUE!', 'DATEVALUE("1582-10-14")': '#VALUE!',
    'DATEVALUE("1582-10-15")': -115858, 'VALUE("1899-12-29")': -1, 'VALUE("1900-02-29")': '#VALUE!',
  };
  expect(await results(cases, {}, { dialect: 'opendocument' })).toEqual(cases);
});

test('Calc dates include both sides of day zero and exclude the extra day in Excel', async () => {
  const cases: Cases = {
    'YEAR(-1)': 1899, 'MONTH(-1)': 12, 'DAY(-1)': 29, 'YEAR(0)': 1899, 'DAY(0)': 30, 'DAY(1)': 31,
    'DAY(2)': 1, 'DAY(60)': 28, 'DAY(61)': 1, 'DAY(-0.0000001)': 29, 'YEAR(2958466)': 10000,
    'YEAR(-693594)': -1, 'YEAR(-693593)': 1, 'YEAR(-1E20)': '#VALUE!', 'YEAR("1900-02-29")': '#VALUE!',
    'DATEVALUE("1899-12-29")': -1, 'DATEVALUE("1900-02-28")': 60, 'DAY("1899-12-29T15:26:14")': 29,
    'HOUR("1899-12-26T20:36:06.624")': 20, 'YEAR(#REF!)': '#REF!', 'HOUR(#N/A)': '#N/A',
  };
  expect(await results(cases, {}, { dialect: 'opendocument' })).toEqual(cases);
  const mac: Cases = { 'DAY(-1)': 31, 'YEAR(-1)': 1903, 'DAY(0)': 1, 'YEAR(0)': 1904, 'DATEVALUE("1903-12-31")': -1 };
  expect(await results(mac, {}, { dialect: 'opendocument', calculation: { date1904: true } })).toEqual(mac);
});

test('Calc uses the fractional day for negative times and rounds seconds without carrying into minutes', async () => {
  const cases: Cases = {
    'HOUR(-3.14159)': 20, 'MINUTE(-3.14159)': 36, 'SECOND(-3.14159)': 7,
    'HOUR(-0.0000001)': 23, 'MINUTE(-0.0000001)': 59, 'SECOND(-0.0000001)': 0,
    'HOUR("10:59:59.6")': 10, 'MINUTE("10:59:59.6")': 59, 'SECOND("10:59:59.6")': 0,
    'HOUR(39599.999999/86400)': 10, 'HOUR(39600/86400)': 11, 'HOUR(33333+1/24)': 1,
  };
  expect(await results(cases, {}, { dialect: 'opendocument' })).toEqual(cases);
  await check({ 'HOUR(-3.14159)': '#NUM!', 'HOUR("10:59:59.6")': 11, 'MINUTE("10:59:59.6")': 0 });
});

test('Calc calendar add-ins truncate negative fractions and count through 1900 without a leap day', async () => {
  await check({
    'WEEKS(-29.7,61,0)': 12, 'WEEKS(-10.7,-376.7,1)': -52, 'WEEKS(0,2,0.8)': 0,
    'WEEKS(41944,41973,)': '#VALUE!', 'WEEKS(,2,1)': '#VALUE!', 'MONTHS(1,,0)': '#VALUE!', 'YEARS(1,2,)': '#VALUE!',
    'WEEKS(-693593,-693596,1)': -1, 'WEEKS(-693596,-693593,0)': 0,
    'MONTHS(1,2,1)': 1, 'YEARS(1,2,1)': 1, 'MONTHS(32,60,0)': 0, 'MONTHS(32,61,0)': 1,
    'DAYSINMONTH(32)': 31, 'DAYSINMONTH(60)': 28, 'DAYSINYEAR(1)': 365, 'ISLEAPYEAR(60)': 0,
    'DAYSINMONTH(-693595)': '#VALUE!', 'DAYSINYEAR(-693593)': 366, 'WEEKSINYEAR(-115870)': 52,
    'MONTHS(-693594,31,0)': 22789, 'MONTHS(-693593,31,0)': 22788, 'YEARS(-693595,2,0)': '#VALUE!',
  });
  const cases = { 'WEEKS(-1462,-1460,1)': 1, 'YEARS(-1461,-1460,1)': 1, 'DAYSINMONTH(-1402)': 28, 'ISLEAPYEAR(0)': 1 };
  expect(await results(cases, {}, { calculation: { date1904: true } })).toEqual(cases);
});
