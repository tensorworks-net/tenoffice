import { expect, test } from 'vitest';
import { child, elements, parseXml, serialize } from '../../core/package/xml.ts';
import { isRichText } from '../../core/text/text.ts';
import { readText, runsOf, writeText } from './strings.ts';

const MAIN = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"';
const FONT = '<rPr><sz val="10"/><rFont val="Arial"/></rPr>';
const item = (runs: string) => parseXml(`<si ${MAIN}>${runs}</si>`);
const runsIn = (runs: string) => {
  const text = readText(item(runs));
  return isRichText(text) ? runsOf(text) : [];
};

test('a run with a font is not what that font does not say, for its cell may be bold', () => {
  const [first, second] = runsIn(`<r><t>as the cell</t></r><r>${FONT}<t>regular</t></r>`);
  expect(first!.props).toEqual({});
  expect(second!.props).toMatchObject({ size: 10, bold: false, italic: false, underline: 'none', color: { auto: true } });
});

test('what is plain is not written, unless nothing else would tell', () => {
  const again = (runs: string): string[] => {
    const text = readText(item(runs)), written = writeText(text, 'x:si');
    expect(readText(parseXml(serialize(written).replace('<si', `<si ${MAIN}`)))).toEqual(text);
    return [...elements(written, 'x:r')].map((run) => [...elements(child(run, 'x:rPr'))].map(({ name }) => name).join());
  };
  expect(again(`<r>${FONT}<t>a</t></r>`)).toEqual(['x:rFont,x:sz']);
  expect(again('<r><rPr/><t>a</t></r>')[0]).toContain('x:b');
});
