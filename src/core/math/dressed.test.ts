import { describe, expect, test } from 'vitest';
import { dressed } from './dressed.ts';
import { readLook } from './look.ts';
import { nodesIn } from './model.ts';
import { equationIn } from './omml.ts';

const run = (text: string, look = '', math = ''): string => `<m:r>${math}${look}<m:t>${text}</m:t></m:r>`;
const math = (inside: string): string => `<m:oMath>${inside}</m:oMath>`;
const looks = (omml: string) => equationIn({ omml }).lines.flatMap((line) => [...nodesIn(line)]).map((node) => (node.type === 'run' ? readLook(node.look) : 'control' in node ? readLook(node.control) : undefined));

describe('the look of a whole equation', () => {
  test('is that of each letter and sign, whatever they said', () => {
    const omml = math(`${run('a', '<a:rPr sz="1800" i="1"><a:solidFill><a:srgbClr val="00FF00"/></a:solidFill><a:latin typeface="Cambria Math"/></a:rPr>')}<m:rad><m:deg/><m:e>${run('x')}</m:e></m:rad>`);
    const look = { size: 30, color: { rgb: 'FF0000' } }, result = dressed(omml, look);
    expect(looks(result)).toEqual([{ ...look, italic: true, font: { latin: 'Cambria Math' } }, look, look]);
    expect(result).toContain('<a:rPr sz="3000" i="1"><a:solidFill><a:srgbClr val="FF0000"/></a:solidFill><a:latin typeface="Cambria Math"/></a:rPr>');
    expect(result).toContain('<m:rad><m:radPr><m:ctrlPr><a:rPr sz="3000">');
  });
  test('makes letters bold and upright by their own property, unless they are normal text', () => {
    const result = dressed(math(`${run('a')}${run('b', '', '<m:rPr><m:scr m:val="script"/><m:sty m:val="b"/><m:brk/></m:rPr>')}${run('if', '', '<m:rPr><m:nor/></m:rPr>')}`), { italic: false, bold: true });
    expect(result.match(/<m:rPr>.*?<\/m:rPr>/g)).toEqual(['<m:rPr><m:sty m:val="b"/></m:rPr>', '<m:rPr><m:scr m:val="script"/><m:sty m:val="b"/><m:brk/></m:rPr>', '<m:rPr><m:nor/></m:rPr>']);
    expect(result).toContain('<a:rPr b="1" i="0"/><m:t>if</m:t>');
  });
  test('is nothing without a property that equations have', () => {
    const omml = math(run('a'));
    expect(dressed(omml, {})).toBe(omml);
    expect(dressed(omml, { font: { latin: 'Arial' }, language: 'de' })).toBe(omml);
    expect(dressed('<m:oMath>', { size: 4 })).toBe('<m:oMath>');
  });
  test('counts when the equation is read', () => {
    const embed = { omml: math(run('a')) }, [first] = equationIn({ ...embed, look: { size: 40 } }).lines[0]!;
    expect(first?.type === 'run' && readLook(first.look)).toEqual({ size: 40 });
  });
});
