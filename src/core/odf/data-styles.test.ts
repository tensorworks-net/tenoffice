import { expect, test } from 'vitest';
import { parseXml, serialize, xml } from '../package/xml.ts';
import { formatCode, writeDataStyle } from './data-styles.ts';
import { OdfFile } from './package.ts';
import { OdfStyles } from './styles.ts';

const stylesOf = (...children: Parameters<typeof xml>[2][]) => OdfStyles.read(OdfFile.flat(xml('office:document', null, xml('office:automatic-styles', null, ...children)))).content;
const read = (source: string, name = 'N1') => formatCode(name, stylesOf(parseXml(`<x>${source}</x>`).children));
const again = (code: string) => formatCode('N1', stylesOf(writeDataStyle(code, 'N1')));

test('reads digits, grouping and decimals', () => {
  expect(read('<number:number-style style:name="N1"><number:number number:min-integer-digits="1"/></number:number-style>')).toBe('General');
  expect(read('<number:number-style style:name="N1"><number:number number:decimal-places="2" number:min-integer-digits="1" number:grouping="true"/></number:number-style>')).toBe('#,##0.00');
  expect(read('<number:number-style style:name="N1"><number:number number:decimal-places="0" number:min-integer-digits="7"><number:embedded-text number:position="4">-</number:embedded-text></number:number></number:number-style>')).toBe('000-0000');
});

test('numbers of digits that make no sense are none, or many', () => {
  const styled = (more: string) => read(`<number:number-style style:name="N1"><number:number ${more}/></number:number-style>`);
  expect(styled('number:decimal-places="-3" number:min-integer-digits="-1" number:grouping="true"')).toBe('#,###');
  expect(styled('number:decimal-places="999999999"')!.length).toBeLessThan(100);
  expect(read('<number:number-style style:name="N1"><number:scientific-number number:min-exponent-digits="-2"/></number:number-style>')).toContain('E+');
});

test('styles for some values are sections', () => {
  expect(read(`<number:currency-style style:name="N1P0" style:volatile="true"><number:number number:decimal-places="2" number:min-integer-digits="1" number:grouping="true"/><number:text> </number:text><number:currency-symbol number:language="de" number:country="DE">€</number:currency-symbol></number:currency-style>
    <number:currency-style style:name="N1"><style:text-properties fo:color="#ff0000"/><number:text>-</number:text><number:number number:decimal-places="2" number:min-integer-digits="1" number:grouping="true"/><number:text> </number:text><number:currency-symbol number:language="de" number:country="DE">€</number:currency-symbol><style:map style:condition="value()&gt;=0" style:apply-style-name="N1P0"/></number:currency-style>`))
    .toBe('#,##0.00 [$€-407];[Red]-#,##0.00 [$€-407]');
});

test('names of months are in the language of the style', () => {
  expect(read('<number:date-style style:name="N1" number:language="de" number:country="DE"><number:day/><number:text>. </number:text><number:month number:style="long" number:textual="true"/><number:text> </number:text><number:year number:style="long"/></number:date-style>')).toBe('[$-407]d. mmmm yyyy');
});

test('codes come back as they were', () => {
  const codes = [
    'General', '0', '0.00', '#,##0', '#,##0.00', '0%', '0.00%', '0.00E+00', '##0.0E+0', '# ?/?', '# ??/??', '@', 'mm/dd/yyyy', 'yyyy-mm-dd', 'd-mmm-yy', 'h:mm AM/PM', 'h:mm:ss', 'mm:ss.0', '[h]:mm:ss',
    'yyyy-mm-dd hh:mm:ss', '#,##0_);(#,##0)', '#,##0.00_);[Red](#,##0.00)', '_(* #,##0_);_(* (#,##0);_(* -_);_(@_)', '[$$-409]#,##0.00;[Red]-[$$-409]#,##0.00', '[>=100]0.0;[<0]"neg";0.00', '0.00" kWh"',
    '#,##0,', '0.0,,', '[<100]0.0;0;@" (text)"', '0.0;-0;@', '[<10]0.0;[<100]0;#,##0', '[<10]0.0;[<100]0;#,##0;@',  '"TRUE";"TRUE";"FALSE"', '0;-0;0;@', '0.0##', '000-00-0000', '[$-411]ggge"年"m"月"d"日"', '# ?/8', '[Blue]General',
  ];
  expect(codes.map(again)).toEqual(codes);
});

test('what is written has the parts in the order of the schema', () => {
  expect(writeDataStyle('0.0;[Red]-0.0', 'N7').map(serialize)).toEqual([
    '<number:number-style style:name="N7P0" style:volatile="true"><number:number number:decimal-places="1" number:min-integer-digits="1"/></number:number-style>',
    '<number:number-style style:name="N7"><style:text-properties fo:color="#ff0000"/><number:text>-</number:text><number:number number:decimal-places="1" number:min-integer-digits="1"/><style:map style:condition="value()&gt;=0" style:apply-style-name="N7P0"/></number:number-style>',
  ]);
});
