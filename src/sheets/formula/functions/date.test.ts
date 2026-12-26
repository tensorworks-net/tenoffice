import { expect, test } from 'vitest';
import { type Cases, results } from '../testing.ts';

const check = async (cases: Cases, cells?: Parameters<typeof results>[1]) => expect(await results(cases, cells)).toEqual(cases);

test('days', () => check({
  'DATE(2024,2,30)': 45352, 'DATE(108,1,2)': 39449, 'DATE(2008,-3,2)': 39327, 'DATE(1900,2,29)': 60, 'DATE(10000,1,1)': '#NUM!', 'YEAR(60)': 1900, 'MONTH(60)': 2, 'DAY(60)': 29, 'YEAR(2958465.9)': 9999, 'YEAR(2958466)': '#NUM!', 'DAY(0)': 0, 'MONTH(0)': 1, 'YEAR(-1)': '#NUM!',
  'WEEKDAY(39492)': 5, 'WEEKDAY(39492,2)': 4, 'WEEKDAY(39492,3)': 3, 'WEEKDAY(39492,17)': 5, 'WEEKDAY(39492,9)': '#NUM!', 'WEEKNUM(40977)': 10, 'WEEKNUM(40977,2)': 11, 'ISOWEEKNUM(40977)': 10, 'WEEKNUM(DATE(2021,1,1),21)': 53,
  'DATEVALUE("22-AUG-2011")': 40777, 'DATEVALUE("2011/02/23")': 40597, 'DATEVALUE("x")': '#VALUE!', 'EASTERSUNDAY(2024)': 45382,
}));

test('times', () => check({
  'TIME(12,0,0)': 0.5, 'TIME(27,0,0)': 0.125, 'TIME(0,750,0)': 0.520833333333333333, 'TIMEVALUE("2:24 AM")': 0.1, 'TIMEVALUE("22-Aug-2011 6:35 AM")': 0.274305555555555555, 'HOUR(0.75)': 18, 'MINUTE(0.1)': 24, 'SECOND("4:48:18 PM")': 18,
  'HOUR(0.9999999)': 0,
}));

test('from one day to another', () => check({
  'DAYS("3/15/21","2/1/21")': 42, 'DAYS360("1/30/2011","2/1/2011")': 1, 'DAYS360("1/1/2011","12/31/2011")': 360, 'DAYS360("1/1/2011","12/31/2011",TRUE)': 359, 'DATEDIF("1/1/2001","1/1/2003","Y")': 2, 'DATEDIF("6/1/2001","8/15/2002","D")': 440,
  'DATEDIF("6/1/2001","8/15/2002","YD")': 75, 'DATEDIF("6/1/2001","8/15/2002","MD")': 14, 'DATEDIF(2,1,"D")': '#NUM!', 'EDATE("1/31/2011",1)': 40602, 'EOMONTH("1/1/2011",-3)': 40482,
  'YEARFRAC("1/1/2012","7/30/2012")': 0.58055555555555555, 'YEARFRAC("1/1/2012","7/30/2012",1)': 0.57650273224043716, 'YEARFRAC("1/1/2012","7/30/2012",3)': 0.57808219178082192,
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
  const cases: Cases = { 'DATE(1904,1,1)': 0, 'DATE(2024,1,1)': 43830, 'YEAR(0)': 1904, 'WEEKDAY(0)': 6, 'DATEVALUE("1/1/1904")': 0, 'DATE(1903,1,1)': '#NUM!', 'YEAR("1/1/2024")': 2024 };
  expect(await results(cases, {}, { calculation: { date1904: true } })).toEqual(cases);
});
