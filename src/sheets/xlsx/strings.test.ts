import { expect, test } from 'vitest';
import { applyAll } from '../../core/document/op.ts';
import { child, elements, parseXml, serialize } from '../../core/package/xml.ts';
import type { FontNames } from '../../core/text/properties.ts';
import { isRichText, type RichText } from '../../core/text/text.ts';
import { completeText, readText, runsOf, writeText } from './strings.ts';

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

test("a run in the theme's font is so until it gets another", () => {
  const text = readText(item(`<r>${FONT.replace('</rPr>', '<scheme val="minor"/></rPr>')}<t>a</t></r>`)) as RichText, [run] = runsOf(text);
  expect(run!.props.font).toEqual({ latin: 'Arial', role: 'minor' });
  const written = (font: FontNames): string => serialize(writeText(applyAll(text, [{ path: ['blocks', 0, 'content', 0, 'props', 'font'], set: font }]), 'x:si'));
  expect(written(run!.props.font!)).toContain('scheme');
  expect(written({ latin: 'Georgia' })).not.toContain('scheme');
});

test('a run that says a little is as the cell otherwise', () => {
  const text: RichText = {
    blocks: [
      {
        type: 'paragraph',
        props: {},
        content: [
          { text: 'as the cell', props: {} },
          { text: 'red', props: { color: { rgb: 'FF0000' } } },
        ],
      },
    ],
  };
  const [first, second] = runsOf(completeText(text, { font: { latin: 'Arial' }, size: 14, bold: true, scheme: 'minor' }));
  expect(first!.props).toEqual({});
  expect(second!.props).toMatchObject({
    font: { latin: 'Arial' },
    size: 14, bold: true, italic: false,
    color: { rgb: 'FF0000' },
  });
  const whole = readText(item(`<r>${FONT}<t>a</t></r>`));
  if (isRichText(whole)) expect(completeText(whole, { bold: true })).toBe(whole);
});
