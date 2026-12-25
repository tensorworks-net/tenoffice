import { expect, test } from 'vitest';
import { parseXml, serialize } from '../../package/xml.ts';
import { fromMathML, toMathML } from './index.ts';

const read = (body: string): string => serialize(fromMathML(parseXml(`<math xmlns="http://www.w3.org/1998/Math/MathML">${body}</math>`))).replace(/ xmlns:\w+="[^"]*"/g, '');
const again = (body: string): string => {
  const first = fromMathML(parseXml(`<math xmlns="http://www.w3.org/1998/Math/MathML">${body}</math>`));
  expect(serialize(fromMathML(toMathML(first)))).toBe(serialize(first));
  return serialize(first);
};

test('letters, numbers and operators are one run', () => {
  expect(read('<mrow><mi>x</mi><mo>+</mo><mn>12</mn></mrow>')).toBe('<m:oMath><m:r><m:t>x+12</m:t></m:r></m:oMath>');
});

test('names of functions are upright', () => {
  expect(read('<mi>sin</mi><mi>x</mi>')).toBe('<m:oMath><m:r><m:rPr><m:sty m:val="p"/></m:rPr><m:t>sin</m:t></m:r><m:r><m:t>x</m:t></m:r></m:oMath>');
});

test('what a style says goes for all in it, if it does not say otherwise', () => {
  const styled = read('<mstyle mathvariant="bold"><mfrac><mi>a</mi><mi mathvariant="normal">b</mi></mfrac></mstyle><mi>c</mi>');
  expect([...styled.matchAll(/(?:sty m:val="(\w+)".*?)?<m:t>(\w)/g)].map(([, style, letter]) => [letter, style])).toEqual([['a', 'b'], ['b', 'p'], ['c', undefined]]);
});

test('fractions, roots and scripts', () => {
  expect(read('<mfrac><mn>1</mn><msqrt><mi>x</mi></msqrt></mfrac>')).toBe(
    '<m:oMath><m:f><m:num><m:r><m:t>1</m:t></m:r></m:num><m:den><m:rad><m:radPr><m:degHide m:val="1"/></m:radPr><m:deg/><m:e><m:r><m:t>x</m:t></m:r></m:e></m:rad></m:den></m:f></m:oMath>');
  expect(read('<msubsup><mi>x</mi><mn>1</mn><mn>2</mn></msubsup>')).toContain('<m:sSubSup><m:e><m:r><m:t>x</m:t></m:r></m:e><m:sub><m:r><m:t>1</m:t></m:r></m:sub><m:sup>');
});

test('a sum is about what follows it', () => {
  const sum = read('<munderover><mo>∑</mo><mi>i</mi><mi>n</mi></munderover><msup><mi>i</mi><mn>2</mn></msup><mo>=</mo><mi>s</mi>');
  expect(sum).toContain('<m:e><m:sSup>');
  expect(sum).toMatch(/<\/m:nary><m:r><m:t>=s<\/m:t><\/m:r><\/m:oMath>$/);
});

test('brackets that grow are delimiters, others are text', () => {
  expect(read('<mo stretchy="true">(</mo><mi>x</mi><mo stretchy="true">)</mo>')).toBe('<m:oMath><m:d><m:e><m:r><m:t>x</m:t></m:r></m:e></m:d></m:oMath>');
  expect(read('<mo stretchy="false">(</mo><mi>x</mi><mo stretchy="false">)</mo>')).toBe('<m:oMath><m:r><m:t>(x)</m:t></m:r></m:oMath>');
});

test('the annotation is not part of the formula', () => {
  expect(read('<semantics><mrow><mi>a</mi></mrow><annotation encoding="StarMath 5.0">a</annotation></semantics>')).toBe('<m:oMath><m:r><m:t>a</m:t></m:r></m:oMath>');
});

test('OMML comes back from MathML', () => {
  for (const omml of [
    '<m:r><m:rPr><m:sty m:val="i"/></m:rPr><m:t>x+1</m:t></m:r>', '<m:r><m:t>a\u2009b c\u2003d</m:t></m:r>',
    '<m:eqArr><m:e><m:r><m:t>x&amp;=1</m:t></m:r></m:e><m:e><m:r><m:t>&amp;=2</m:t></m:r></m:e></m:eqArr>',
    '<m:borderBox><m:borderBoxPr><m:hideTop m:val="1"/><m:strikeH m:val="1"/></m:borderBoxPr><m:e><m:r><m:t>x</m:t></m:r></m:e></m:borderBox>',
    '<m:m><m:mPr><m:mcs><m:mc><m:mcPr><m:count m:val="2"/><m:mcJc m:val="left"/></m:mcPr></m:mc></m:mcs></m:mPr><m:mr><m:e/><m:e/></m:mr></m:m>',
  ]) expect(serialize(fromMathML(toMathML(parseXml(`<m:oMath>${omml}</m:oMath>`))))).toBe(`<m:oMath>${omml}</m:oMath>`);
});

test('brackets around one thing have nothing between', () => {
  expect(read('<mfenced><mi>x</mi></mfenced>')).toBe('<m:oMath><m:d><m:e><m:r><m:t>x</m:t></m:r></m:e></m:d></m:oMath>');
  expect(read('<mfenced><mi>x</mi><mi>y</mi></mfenced>')).toContain('<m:sepChr m:val=","/>');
});

test('what is written is read the same', () => {
  for (const body of [
    '<mrow><mi>E</mi><mo>=</mo><mi>m</mi><msup><mi>c</mi><mn>2</mn></msup></mrow>',
    '<msubsup><mo>∫</mo><mn>0</mn><mi>∞</mi></msubsup><mi>f</mi><mo>+</mo><mn>1</mn>',
    '<mroot><mi>x</mi><mn>3</mn></mroot><mfrac linethickness="0"><mi>n</mi><mi>k</mi></mfrac>',
    '<mtable><mtr><mtd><mn>1</mn></mtd><mtd><mn>0</mn></mtd></mtr><mtr><mtd><mn>0</mn></mtd><mtd><mn>1</mn></mtd></mtr></mtable>',
    '<mover><mi>x</mi><mo>^</mo></mover><mover><mi>y</mi><mo>¯</mo></mover><munder><mi>z</mi><mo>⏟</mo></munder>',
    '<mmultiscripts><mi>X</mi><mprescripts/><mn>1</mn><mn>2</mn></mmultiscripts><mtext>if so</mtext>',
    '<munderover><mi>A</mi><mi>b</mi><mi>c</mi></munderover><mi mathvariant="bold">v</mi><mi mathvariant="double-struck">R</mi>',
  ]) again(body);
});
