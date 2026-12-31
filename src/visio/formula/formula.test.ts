import { describe, expect, test } from 'vitest';
import { richText } from '../../core/text/text.ts';
import { drawingOf, PLACED, shapeOf, viewIn } from '../testing.ts';
import { dateText, daysOf, dayOf } from './dates.ts';
import { evaluate } from './evaluate.ts';
import { formatValue } from './format.ts';
import { isFormula, parseFormula, placeOf } from './parse.ts';
import { toNumber, unitInFile, unitNamed, unitOf } from './units.ts';
import { cellValue, type Value } from './value.ts';

// What a formula comes to in a shape that is 2 inches wide and 1 high.
function worth(formula: string): Value | undefined {
  const shape = shapeOf('1', { ...PLACED, Mine: [-1, formula] }, { sections: { User: { rows: { Size: { cells: { Value: { value: 3 } } } } }, Property: { rows: { Cost: { cells: { Value: { value: 12.5 }, Label: { value: 'Cost' } } } } } } });
  const view = viewIn(drawingOf([shape, shapeOf('2', { ...PLACED, Width: 5 })]), '1', true), place = placeOf('Mine');
  return view.value(place);
}
const near = (formula: string, value: number): void => expect(worth(formula), formula).toBeCloseTo(value, 9);

describe('formulas', () => {
  test('ATAN2 normalizes both signs of zero on the axes without snapping a sloping line', () => {
    expect(worth('ATAN2(-0,-1)')).toBe(Math.PI);
    expect(worth('ATAN2(0,-0)')).toBe(0);
    expect(worth('ATAN2(-0,1)')).toBe(0);
    expect(worth('ATAN2(-1E-7,-1)')).toBeLessThan(0);
    expect(worth('ATAN2(-1E-18,-1)')).toBeGreaterThan(-Math.PI);
    expect(worth('ATAN2(-1E-18,-1)')).toBeLessThan(0);
  });

  test('lengths keep the selected unit in concatenations, including after arithmetic', () => {
    expect(worth('1cm&":"&12mm')).toBe('1CM:12MM');
    expect(worth('_CAT(1cm,2ft)')).toBe('1CM2FT');
    expect(worth('1mm+2mm+3mm&" x "&IF(TRUE,4cm,1mm)')).toBe('6MM x 4CM');
    expect(worth('1mm&" x "&2mm="1MM x 2MM"')).toBe(true);
    expect(worth('0mm=""')).toBe(false);
    expect(worth('""<>2cm')).toBe(true);
    expect(worth('""=""')).toBe(true);
  });

  test('coordinate functions accept a single number as well as a point', () => {
    expect(worth('PNTX(0)')).toBe(0);
    expect(worth('PNTY(-1.5)')).toBe(-1.5);
    expect(worth('FORMAT(PNTX(3mm),"0 u")')).toBe('3 mm');
    expect(worth('PNTY(PNT(2,4))')).toBe(4);
    expect(worth('ISERRVALUE(PNTX("3"))')).toBe(true);
    expect(worth('ISERRVALUE(PNTY(TRUE))')).toBe(true);
  });

  test('a theme restore marker ignores its argument and keeps the resolved font name', () => {
    expect(worth('THEMERESTORE(REF())')).toBe(0);
    expect(worth('7+THEMERESTORE(1/0)')).toBe(7);
    const font = worth('THEME("LatinFont")');
    expect(font).toEqual(expect.any(String));
    expect(worth('THEME("LatinFont")+THEMERESTORE(4)')).toBe(font);
  });

  test('data graphics compare color values with a palette entry or a fractional sentinel', () => {
    expect(worth('IF(RGB(253,0,0)<>1.5,"present","absent")')).toBe('present');
    expect(worth('RGB(255,0,0)=2')).toBe(true);
    expect(worth('1.5=RGB(0,0,0)')).toBe(false);
    expect(worth('RGB(0,0,0)=999')).toBe(false);
    expect(worth('RGB(0,0,0)=0')).toBe(true);
  });

  test('DEPENDSON records sheet references without treating them as numeric arguments', () => {
    expect(worth('SUM(DEPENDSON(4,Sheet.2!SheetRef()),DEPENDSON(1,Sheet.9!SheetRef()))')).toBe(0);
    expect(worth('DEPENDSON(#REF!)')).toBe(false);
    expect(worth('1+DEPENDSON(1/0)')).toBe(1);
  });

  test('a master may be identified by a bare GUID inside USE', () => {
    expect(worth('GUARD(USE({FF422818-0000-0000-8E40-00608CF305B2}))')).toBe(254);
    expect(isFormula('USE({not-a-guid})')).toBe(false);
  });

  test('FORMAT follows the selected expression and the first operand with units', () => {
    expect(worth('FORMAT(GUARD(IF(0,1FT,0MM+2IN)),"0.0u")')).toBe('50.8mm');
    expect(worth('FORMAT(IFERROR(1/0,2*1CM),"0.0 u")')).toBe('2.0 cm');
    expect(worth('FORMAT(0IN+1FT,"0u")')).toBe('12in.');
    expect(worth('FORMAT(1FT/2IN,"0u")')).toBe('6');
    expect(worth('FORMAT(1CM*2CM,"0u")')).toBe('2cm^2');
  });

  test('GRAVITY compares against the normalized lower and upper limits in either order', () => {
    near('GRAVITY(180DEG,-60DEG,120DEG)', Math.PI);
    near('GRAVITY(180DEG,120DEG,-60DEG)', Math.PI);
    near('GRAVITY(100DEG,290DEG,110DEG)', 0);
    near('GRAVITY(-90DEG,-60DEG,120DEG)+90DEG', Math.PI * 1.5);
    near('GRAVITY(2)', Math.PI);
  });

  test('text and system date field pictures can themselves be used as strings', () => {
    expect([20, 21, 37, 38, 39].map((n) => worth(`FIELDPICTURE(${n})`))).toEqual(['ddddd', 'dddddd', '@', '@-', '@+']);
    expect(worth('FORMAT("Case",FIELDPICTURE(39))')).toBe('CASE');
    expect(worth('FIELDPICTURE(999)')).toBe('0');
    expect(worth('FORMAT(2.6,FIELDPICTURE(999))')).toBe('3');
  });
  test('a Boolean can be a formula in quotes, evaluated in this cell’s scope', () => {
    near('IF("Sheet.2!Width>Width",Width,0)', 2);
    expect(worth('AND("User.Size","NOT(0)","Width=2")')).toBe(true);
    expect(worth('NOT("Height-1")')).toBe(true);
    const shape = shapeOf('1', { Flag: 'NOT(Flag)', Check: [12, 'IFERROR(NOT(Flag),42)'] });
    expect(viewIn(drawingOf([shape]), '1', true).number('Check')).toBe(42);
  });
  test('NAME uses the referenced sheet ID for an unnamed shape, and the selected language for shapes and styles', () => {
    const first = shapeOf('5', {
      Own: ['', 'NAME()'], Other: ['', 'Sheet.2!NAME()'], Local: ['', 'Sheet.9!NAME()'], Universal: ['', 'Sheet.9!NAME(750)'],
      Style: ['', 'Styles!"Red pen"!NAME()'], StyleU: ['', 'Styles!"Red pen"!NAME(750)'],
    });
    const style = { id: '8', name: 'Crayon rouge', universalName: 'Red pen', cells: {}, sections: {} };
    const view = viewIn(drawingOf([first, shapeOf('2'), shapeOf('9', PLACED, { name: 'Porte', universalName: 'Door' })], { styles: [style] }), '5', true);
    expect(['Own', 'Other', 'Local', 'Universal', 'Style', 'StyleU'].map((cell) => view.string(cell))).toEqual(['Sheet.5', 'Sheet.2', 'Porte', 'Door', 'Crayon rouge', 'Red pen']);
  });

  test('numbers have units, and come to inches and radians', () => {
    near('25.4 mm', 1);
    near('72 pt', 1);
    near('1 ft 6 in', 18);
    near('180 deg', Math.PI);
    near('90DEG+PI()/2', Math.PI);
    near('50%', 0.5);
    near('1e3', 1000);
  });

  test('what comes first', () => {
    near('1+2*3', 7);
    near('(1+2)*3', 9);
    near('2^3^2', 64);
    near('-2^2', 4);
    near('10-4-3', 3);
    expect(worth('1+1=2')).toBe(true);
    expect(worth('"a"&"b"&1')).toBe('ab1');
    expect(worth('"He said ""no"""')).toBe('He said "no"');
  });

  test('cells of its own, of the page and of other shapes', () => {
    near('Width*2+Height', 5);
    near('User.Size', 3);
    near('Prop.Cost*2', 25);
    near('Sheet.2!Width', 5);
    near('ThePage!PageWidth', 11);
    expect(worth('Sheet.9!Width')).toBe(-1);        // an error leaves what was there
    expect(worth('NOSUCHTHING(1)')).toBe(-1);
  });

  test('choices ask only for what they need', () => {
    near('IF(Width>1,4,1/0)', 4);
    near('IF(Width>9,1/0,5)', 5);
    near('IFERROR(1/0,7)', 7);
    expect(worth('ISERROR(1/0)')).toBe(true);
    expect(worth('AND(TRUE,Width=2,NOT(Height=2))')).toBe(true);
  });

  test('nested IFERROR reads its successful branch once and the alternative only on an error', () => {
    const seen: string[] = [], formula = 'IFERROR('.repeat(24) + 'Width' + ',Height)'.repeat(24);
    const scope = { cell: ({ cell }: { cell: string }) => { seen.push(cell); return 3; }, color: () => '', call: () => undefined };
    expect(evaluate(parseFormula(formula), scope)).toBe(3);
    expect(seen).toEqual(['Width']);
    expect(evaluate(parseFormula('IFERROR(1/0,Height)'), scope)).toBe(3);
    expect(seen).toEqual(['Width', 'Height']);
    expect(worth('IFERROR(MISSINGFUNCTION(),42)')).toBe(-1);
  });

  test('numbers', () => {
    for (const [formula, value] of Object.entries({
      'MOD(-7,3)': 1, '_MOD(-5,1.4)': 0.8, 'MODULUS(-7,3)': 2, 'INT(-1.5)': -2, 'INTUP(1.2)': 2, 'ROUND(2.345,2)': 2.35, 'ROUND(1234,-2)': 1200, 'TRUNC(-1.7)': -1, 'CEILING(3.7,0.5)': 4, 'FLOOR(3.7,0.5)': 3.5, 'SIGN(-3)': -1,
      'MAX(1,5,3)': 5, 'MIN(4,2)': 2, 'SUM(1,2,3)': 6, 'SQRT(16)': 4, 'ANG360(-90 deg)': 1.5 * Math.PI, 'DEG(PI())': 180, 'ATAN2(1,1)': Math.PI / 4, 'MAGNITUDE(1,3,1,4)': 5,
      'BOUND(5,0,FALSE,1,3)': 3, 'BOUND(1.5,1,FALSE,1,3)': 1, 'BITAND(6,3)': 2, 'INTERSECTX(0,0,0 deg,2,2,90 deg)': 2, 'PNTX(PNT(3,4)*2)': 6,
    })) near(formula, value);
    expect(worth('ISERR(_MOD(10,0))')).toBe(true);
  });

  test('stretched ellipse axes agree with the saved Visio angles and remain stable when very thin', () => {
    near('_ELLIPSE_THETA(-1.5707963267949,2,0.078125,0.25,0.123031496062992,0.393700787401575)', -Math.PI / 2);
    near('_ELLIPSE_ECC(-1.5707963267949,2,0.078125,0.25,0.123031496062992,0.375,0)', 1.905);
    near('_ELLIPSE_THETA(-3.1415926535898,1.4,1,1,2,1)', -Math.PI);
    near('_ELLIPSE_THETA(-135 deg,2,1,1,1,1)', -Math.PI * 0.75);
    near('_ELLIPSE_THETA(-45 deg,2,1,1,1,1)', -Math.PI / 4);
    near('_ELLIPSE_THETA(0,1,1,1,1,1)', 0);
    near('_ELLIPSE_ECC(0,1,1,1,1E9,1,0)', 1e9);
    near('_ELLIPSE_ECC(0,1,1,1,2E200,1E200,0)', 2);
    near('_ELLIPSE_ECC(0,1,1,1,2E-200,1E-200,0)', 2);
    near('_ELLIPSE_ECC(0,2,1,1,0,1,0)', 1);
    expect(worth('ISERR(_ELLIPSE_THETA(0,1,1,1,0,0))')).toBe(true);
  });

  test('EVALTEXT evaluates measurements, empty text and text-driven controls without running actions', () => {
    const first = shapeOf('1', {
      Angle: [-1, 'EVALTEXT(TheText)*1deg'], Feet: [-1, 'EVALTEXT(Sheet.2!TheText)'], Empty: [-1, 'EVALTEXT(Sheet.3!TheText)'],
      Loop: [-1, 'IFERROR(EVALTEXT(Sheet.4!TheText),42)'], Invalid: [-1, 'IFERROR(EVALTEXT(Sheet.5!TheText),6)'],
      Action: [-1, 'EVALTEXT(Sheet.6!TheText)'],
    }, { text: richText('90') });
    const more = ['4 ft + 0.5 ft', '', 'EVALTEXT(Sheet.4!TheText)', '1/0', 'RUNADDON("Example")'].map((text, i) => shapeOf(String(i + 2), PLACED, { text: richText(text) }));
    const view = viewIn(drawingOf([first, ...more]), '1', true);
    expect(view.number('Angle')).toBeCloseTo(Math.PI / 2);
    expect(['Feet', 'Empty', 'Loop', 'Invalid', 'Action'].map((cell) => view.number(cell))).toEqual([54, 0, 42, 6, -1]);
    expect(worth('LISTSEP()')).toBe(new Intl.NumberFormat().format(1.5).includes(',') ? ';' : ',');
  });

  test('texts', () => {
    for (const [formula, value] of Object.entries({
      'UPPER("abc")': 'ABC', 'LEFT("abc",2)': 'ab', 'RIGHT("abc",2)': 'bc', 'MID("abcd",2,2)': 'bc', 'REPT("ab",3)': 'ababab', 'SUBSTITUTE("a-b-c","-","+",2)': 'a-b+c', 'REPLACE("abcd",2,2,"X")': 'aXd',
      'INDEX(1,"red;green;blue")': 'green', 'TRIM("  a   b ")': 'a b', 'FORMATEX(1.5,"0.00")': '1.50', 'CHAR(65)': 'A',
    })) expect(worth(formula), formula).toBe(value);
    for (const [formula, value] of Object.entries({ 'LEN("abc")': 3, 'FIND("c","abc")': 3, 'LOOKUP("blue","red;green;blue")': 2, 'LOOKUP("pink","red;green")': -1 })) expect(worth(formula), formula).toBe(value);
    expect(worth('STRSAME("Ab","aB",TRUE)')).toBe(true);
    expect(worth('REPT("ab",1e9)')).toBe(-1);
  });

  test('dates count days since 1899-12-30', () => {
    near('DATE(1900,1,1)', 2);
    near('YEAR(DATETIME("2024-02-29"))', 2024);
    near('WEEKDAY(DATE(2026,12,27))', 1);
    near('HOUR(DATETIME("2024-02-29T18:30:00"))', 18);
    near('DAYOFYEAR(DATE(2024,12,31))', 366);
  });

  test('DATE expands two-digit years but XML dates have literal years', () => {
    for (const [year, full] of [[0, 2000], [4, 2004], [29, 2029], [30, 1930], [99, 1999], [100, 2000]] as const)
      near(`YEAR(DATE(${year},1,1))`, full);
    near('DAY(DATE(0,3,0))', 29);
    near('YEAR(DATE(29,13,1))', 2030);
    expect(worth('ISERROR(DATE(10000,1,1))')).toBe(true);
    expect(worth('ISERROR(DATE(9999,13,1))')).toBe(true);
    expect(worth('ISERROR(DATE(2024,999999,1))')).toBe(true);
    expect(daysOf('0000-02-29')).toBe(dayOf(0, 2, 29));
    expect(dateText(dayOf(99, 12, 31))).toBe('0099-12-31T00:00:00');
    expect(dateText(Infinity)).toBeUndefined();
    expect(dateText(dayOf(10000, 1, 1))).toBeUndefined();
    for (const invalid of ['1900-02-29', '2024-04-31', '2024-05-02 garbage', '2024-02-02T01:60:00', '2024-01-01T00:00:00+14:01'])
      expect(daysOf(invalid)).toBeUndefined();
  });

  test('subsecond fields keep the calendar date when saving and displaying', () => {
    const instant = '2026-10-13T23:59:59.999', days = daysOf(instant)!;
    expect(cellValue(days, 'DATE')).toBe(instant);
    expect(dateText(daysOf('2026-10-14T01:59:59.999+02:00')!)).toBe(instant);
    expect(formatValue(days, '{<204>}')).toBe('2026-10-13');
    near('SECOND(DATE(2026,10,13)+TIME(23,59,59.999))', 59);
    near('DAY(DATETIME("2026-10-13T23:59:59.999"))', 13);
  });

  test('colors', () => {
    expect(worth('RGB(255,128,0)')).toBe('#FF8000');
    expect(worth('RED(RGB(10,20,30))')).toBe(10);
    expect(worth('LUM(RGB(255,255,255))')).toBe(240);
    expect(worth('BLEND(RGB(0,0,0),RGB(200,100,50),0.5)')).toBe('#643219');
    expect(worth('TINT(RGB(0,0,0),240)')).toBe(-1);   // nobody knows what files have there
    expect(worth('RED(2)')).toBe(255);
    // The four-color milestone stencil uses signed integer deltas, even with fractional arguments.
    expect(worth('TONE(TINT(RGB(41,104,160),143*0.45),SAT(RGB(41,104,160))*-0.35)')).toBe('#65ACED');
    for (const name of ['TONE', 'TINT', 'SHADE', 'MSOTINT', 'MSOSHADE']) {
      for (const n of [12.9, -12.9]) expect(worth(name + '(RGB(41,104,160),' + n + ')')).toEqual(worth(name + '(RGB(41,104,160),' + Math.trunc(n) + ')'));
    }
  });

  test('what goes round in circles or is too deep comes to an end', () => {
    const ring = drawingOf([shapeOf('1', { ...PLACED, A: [7, 'B+1'], B: [8, 'A+1'] })]);
    expect([viewIn(ring, '1', true).number('A')].every(Number.isFinite)).toBe(true);
    expect([isFormula('('.repeat(100_000)), isFormula('1+'.repeat(50_000))]).toEqual([false, false]);
  });

  test('what is no formula says so', () => {
    for (const text of ['1+', '(1', 'IF(1,', '"open', '*3', 'a b c']) expect([parseFormula(text), isFormula(text)], text).toEqual([{ kind: 'error', code: '#NAME?' }, false]);
    expect([isFormula('#REF!'), isFormula('=Width*2')]).toEqual([true, true]);
  });
});

test('names of cells, as formulas have them', () => {
  const cell = (text: string) => { const node = parseFormula(text); return node.kind === 'cell' ? [node.section, node.row, node.cell] : node.kind; };
  expect(cell('Width')).toEqual([undefined, undefined, 'Width']);
  expect(cell('Geometry1.X2')).toEqual(['Geometry1', '2', 'X']);
  expect(cell('Geometry2.NoFill')).toEqual(['Geometry2', undefined, 'NoFill']);
  expect(cell('Prop.Cost')).toEqual(['Property', 'Cost', 'Value']);
  expect(cell('Prop.Cost.Label')).toEqual(['Property', 'Cost', 'Label']);
  expect(cell('Char.Size[2]')).toEqual(['Character', '1', 'Size']);
  expect(cell('Char.Size')).toEqual(['Character', '0', 'Size']);
  expect(cell('Connections.X3')).toEqual(['Connection', '2', 'X']);
  expect(cell('Controls.TextPosition.Y')).toEqual(['Control', 'TextPosition', 'Y']);
  expect(cell('User.visVersion')).toEqual(['User', 'visVersion', 'Value']);
});

test('units by any of their names', () => {
  expect(toNumber('12 pt')).toBeCloseTo(1 / 6);
  expect(toNumber('3')).toBe(3);
  expect(toNumber('three')).toBeUndefined();
  expect(toNumber('  1/16 in.')).toBe(0.0625);
  expect(toNumber('1/16 Zoll')).toBe(0.0625);
  expect(worth('1IN/"1/16 Zoll"')).toBe(16);
  expect(toNumber('-1 3/4 ft.')).toBe(-21);
  expect(toNumber('0FT 0IN')).toBe(0);
  expect(toNumber(`-5'-4 3/8"`)).toBe(-64.375);
  expect(toNumber('2ft 6.5in')).toBe(30.5);
  for (const value of ['1/0 in.', '4ft 5', '4ft 1cm', '1 ft +2 in.', '12/16 garbage', '5ft 5in more']) expect(toNumber(value)).toBeUndefined();
  expect(unitOf('MM')?.size).toBeCloseTo(1 / 25.4);
  expect(unitOf('constructor')).toBeUndefined();
});

test('units of areas, from XML and binary files', () => {
  expect(unitNamed('AC')!.size).toBeCloseTo(43_560 * 144);
  expect(unitNamed('CM^2')).toMatchObject({ size: expect.closeTo(1 / 2.54 ** 2, 9) });
  expect([unitNamed('constructor'), unitNamed('X^2'), unitNamed()]).toEqual([undefined, undefined, undefined]);
  expect([unitInFile('CM^2'), unitInFile('CM')]).toEqual(['MULTIDIM', 'CM']);
  expect(formatValue(6_272_640, '0 u', { unit: unitNamed('AC') })).toBe('1 acre');
  near('2FT^2', 288);
  near('(2FT)^2', 576);
  near('3 ft^3', 5184);
  near('144FT^-2', 1);
  expect(toNumber('2.5e1 cm^2')).toBeCloseTo(25 / 2.54 ** 2);
  expect(toNumber('2.5 ft.^2')).toBe(360);
  expect(toNumber('2 1/2 sq. ft.')).toBe(360);
  expect(toNumber('2.50 square feet')).toBe(360);
  expect(toNumber('2.5 sq ft')).toBe(360);
  expect(toNumber('1 m²')).toBeCloseTo((100 / 2.54) ** 2, 8);
  expect(toNumber('2 sq. deg.')).toBeUndefined();
  expect(toNumber('2 sq. ft. elsewhere')).toBeUndefined();
  for (const unit of ['M', 'P', 'D', 'C']) expect(unitInFile(`${unit}^2`)).toBe('MULTIDIM');
  expect(toNumber('1.5FT^999')).toBeUndefined();
  expect(worth('FORMAT(3FT^2,"0 u")')).toBe('3 ft.^2');
  expect(formatValue(288, '<,SQ. FT.>0.0 u')).toBe('2.0 ft.^2');
  expect(worth('FORMATEX(22152,"0 uu","sq in","sq ft")')).toBe('154 sq. ft.');
  expect(worth('FORMATEX(9,"0.0 uu","sq m","sq m")')).toBe('9.0 sq. m.');
  expect(worth('FORMAT(3FT^2,"0 UU")')).toBe('3 SQ. FT.');
});

test('values as fields show them', () => {
  const shown = (value: number | string, picture: string, unit?: string): string => formatValue(value, picture, { unit: unit === undefined ? undefined : unitOf(unit) });
  expect(() => shown(1, '0'.repeat(300))).toThrow(); // nobody writes that
  expect(shown(1.5, '0.00 u', 'IN')).toBe('1.50 in.');
  expect(shown(1, '{<7>}', 'MM')).toBe('25.40 mm');
  expect(shown(1234.5, '#,##0.0')).toBe('1,234.5');
  expect(shown(2.75, '# #/#')).toBe('2 3/4');
  expect(shown(-0.001, '0.0')).toBe('0.0');
  expect(shown('abc', '@+')).toBe('ABC');
  expect([shown('Abc', '{<38>}'), shown('Abc', '{<39>}')]).toEqual(['abc', 'ABC']);
  expect([shown('80 m', '0.####;;;@'), shown('', '0.####;;;@')]).toEqual(['80 m', '']);
  expect(shown(45353.75, 'yyyy-MM-dd HH:mm')).toBe('2024-03-02 18:00');
  expect(shown(0.256, '0.0%')).toBe('25.6%');
  expect(shown(12, '')).toBe('');
});

test('values as a file has them', () => {
  expect(cellValue(0.1 + 0.2)).toBe(0.3);
  expect(cellValue(true)).toBe(1);
  expect(cellValue('x')).toBe('x');
});
