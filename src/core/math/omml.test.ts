import { describe, expect, test } from 'vitest';
import { trackedLook, readLook } from './look.ts';
import { mathRun as run, type MathRun } from './model.ts';
import { equationText, readEquation } from './omml.ts';

const row = (omml: string) => readEquation(`<m:oMath>${omml}</m:oMath>`).lines[0]!;
const again = (omml: string): string => equationText(readEquation(`<m:oMath>${omml}</m:oMath>`)).replace(/^<m:oMath>|<\/m:oMath>$/g, '');
const r = (text: string, props = ''): string => `<m:r>${props}<m:t>${text}</m:t></m:r>`;

describe('OMML is read and written back', () => {
  test.each([
    ['a fraction', `<m:f><m:fPr><m:type m:val="skw"/><m:ctrlPr><w:rPr><w:b/></w:rPr></m:ctrlPr></m:fPr><m:num>${r('1')}</m:num><m:den>${r('2')}</m:den></m:f>`],
    ['a root', `<m:rad><m:radPr><m:degHide m:val="1"/></m:radPr><m:deg/><m:e>${r('x')}</m:e></m:rad>`],
    ['a sum', `<m:nary><m:naryPr><m:chr m:val="∑"/><m:limLoc m:val="undOvr"/><m:grow m:val="1"/><m:subHide m:val="0"/></m:naryPr><m:sub>${r('i')}</m:sub><m:sup/><m:e>${r('x')}</m:e></m:nary>`],
    ['brackets', `<m:d><m:dPr><m:begChr m:val="["/><m:sepChr m:val=""/><m:endChr m:val="|"/></m:dPr><m:e>${r('a')}</m:e><m:e/></m:d>`],
    ['a matrix', `<m:m><m:mPr><m:mcs><m:mc><m:mcPr><m:count m:val="2"/><m:mcJc m:val="left"/></m:mcPr></m:mc></m:mcs></m:mPr><m:mr><m:e>${r('a')}</m:e><m:e/></m:mr></m:m>`],
    ['equations', `<m:eqArr><m:e>${r('a&amp;=b')}</m:e><m:e>${r('c')}</m:e></m:eqArr>`],
    ['scripts', `<m:sSubSup><m:e>${r('x')}</m:e><m:sub>${r('1')}</m:sub><m:sup>${r('2')}</m:sup></m:sSubSup>`],
    ['scripts before', `<m:sPre><m:sub>${r('1')}</m:sub><m:sup>${r('2')}</m:sup><m:e>${r('x')}</m:e></m:sPre>`],
    ['a function', `<m:func><m:fName>${r('sin', '<m:rPr><m:sty m:val="p"/></m:rPr>')}</m:fName><m:e>${r('x')}</m:e></m:func>`],
    ['looks', r('x', '<m:rPr><m:scr m:val="fraktur"/><m:sty m:val="b"/><m:aln m:val="1"/></m:rPr><w:rPr><w:color w:val="FF0000"/></w:rPr>')],
    ['what is not known', `<m:bookmark w:id="3"/>${r('x')}<m:strange><m:e/></m:strange>`],
    ['a tracked change around', `<w:ins w:id="1" w:author="A">${r('x')}<m:rad><m:deg/><m:e/></m:rad></w:ins>`],
    ['a tracked change inside, as of Word', '<m:r><w:del w:id="1" w:author="A"><m:rPr><m:sty m:val="p"/></m:rPr><w:rPr><w:b/></w:rPr><m:t>x</m:t></w:del></m:r>'],
  ])('%s', (_, omml) => expect(again(omml)).toBe(omml));

  test('a paragraph of equations', () => {
    const text = `<m:oMathPara><m:oMathParaPr><m:jc m:val="left"/></m:oMathParaPr><m:oMath>${r('x')}</m:oMath><m:oMath/></m:oMathPara>`;
    expect(readEquation(text)).toMatchObject({ lines: [[run('x')], []], paragraph: { justify: 'left' } });
    expect(equationText(readEquation(text))).toBe(text);
  });
});

test('neighbors that look alike are one run', () => expect(row(r('a') + r('b') + r('c', '<m:rPr><m:sty m:val="b"/></m:rPr>'))).toEqual([run('ab'), run('c', { style: 'bold' })]));
test('breaks and tabs are characters', () => expect(row('<m:r><m:t>a</m:t><w:br/><m:t>b</m:t></m:r>')).toEqual([run('a\vb')]));
test('what cannot be read is empty', () => {
  for (const text of ['', '<m:oMath>', 'x', '<m:oMath/>']) expect(readEquation(text)).toEqual({ lines: [[]] });
});

test('who has changed what is known, around a run and inside of one', () => {
  const [a, b, c] = row(`<w:ins w:author="A">${r('x')}</w:ins><m:r><w:del w:author="B"><m:t>y</m:t></w:del></m:r><m:rad><m:radPr><m:ctrlPr><w:ins w:author="C"><w:rPr><w:strike/></w:rPr></w:ins></m:ctrlPr></m:radPr><m:deg/><m:e/></m:rad>`);
  expect([trackedLook(a!), trackedLook(b!)]).toEqual([{ inserted: { author: 'A' } }, { deleted: { author: 'B' } }]);
  expect((b as MathRun).text).toBe('y');
  expect(readLook((c as { control?: never }).control)).toEqual({ strike: 'single', inserted: { author: 'C' } });
});
