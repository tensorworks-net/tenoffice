import { expect, test } from 'vitest';
import type { Drawing, TextMath } from '../drawing/model.ts';
import { parseXml, serialize } from '../package/xml.ts';
import { embedded, paragraph, richText, run } from '../text/text.ts';
import type { OdfTarget } from './context.ts';
import { formulaOf, readFormulaBox } from './formulas.ts';
import { OdfOutput } from './output.ts';
import { OdfFile } from './package.ts';
import { writeDrawing } from './shapes-write.ts';
import { writeShapeText } from './text-write.ts';

const HALF = '<m:oMath><m:f><m:num><m:r><m:t>a</m:t></m:r></m:num><m:den><m:r><m:t>2</m:t></m:r></m:den></m:f></m:oMath>';
const equation = (omml = HALF): TextMath => ({ type: 'math', omml, display: true });
const box = (...content: Parameters<typeof embedded>[0][]): Drawing => ({
  type: 'shape', id: '1', textBox: true, frame: { x: 0, y: 0, width: 50, height: 30 }, geometry: { preset: 'rect' }, fill: { type: 'none' }, line: { fill: { type: 'none' } },
  text: richText([paragraph(content.map((embed) => embedded(embed, { size: 20 })))]),
});
const target = (out: OdfOutput): OdfTarget => ({ out, book: out.content, text: (text, to) => writeShapeText(text, to), idOf: () => undefined, inSheets: true });

const object = (math: string, more = '') => parseXml(`<draw:object xmlns:draw="urn:oasis:names:tc:opendocument:xmlns:drawing:1.0" ${more}>${math}</draw:object>`);
const file = OdfFile.flat(parseXml('<office:document xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0"/>'));

test('a formula in a frame is a box with an equation, whatever is said of it in StarMath', () => {
  const source = '<math xmlns="http://www.w3.org/1998/Math/MathML" display="block"><semantics><mfrac><mi>a</mi><mn>2</mn></mfrac><annotation encoding="StarMath 5.0">a over 2</annotation></semantics></math>';
  const shape = readFormulaBox(object(source), { file } as never)!;
  expect(formulaOf({ ...shape, id: '1' })).toMatchObject({ omml: HALF, size: 12, isDisplay: true });
});

test('a box that holds nothing but an equation is a formula again', () => {
  const out = new OdfOutput({ media: {}, flat: true }), frame = writeDrawing(box(equation()), target(out))!;
  expect(serialize(frame)).toMatch(/<draw:object><math:math[^>]* display="block"><math:semantics>.*<math:mfrac>/);
});

test('a placeholder, a colored box and one with more in it stay what they are', () => {
  expect(formulaOf(box(equation()))).toBeDefined();
  expect(formulaOf({ ...box(equation()), placeholder: { type: 'body' } } as Drawing)).toBeUndefined();
  expect(formulaOf({ ...box(equation()), fill: { type: 'solid', color: 'FF0000' } } as unknown as Drawing)).toBeUndefined();
  expect(formulaOf(box(equation(), equation()))).toBeUndefined();
});

test('an equation among the letters of a shape is written as one types it, with a warning', () => {
  const warnings: string[] = [], out = new OdfOutput({ media: {}, flat: true, onWarning: ({ message }) => warnings.push(message) });
  const drawing = { ...box(), text: richText([paragraph([run('So '), embedded(equation()), run(' and '), embedded(equation())])]) } as Drawing;
  expect(serialize(writeDrawing(drawing, target(out))!)).toContain('So a/2 and a/2');
  expect(warnings).toHaveLength(1);
});

test('the frame of a formula is no larger than the formula, as it would be stretched', () => {
  const wide = { ...box(equation()), frame: { x: 0, y: 0, width: 400, height: 100 }, body: { anchor: 'center' } } as Drawing;
  const { frame } = formulaOf({ ...wide, text: richText([paragraph([embedded(equation(), { size: 20 })], { align: 'center' })]) } as Drawing)!;
  expect(frame.width).toBeLessThan(20);
  expect(frame.x + frame.width / 2).toBeCloseTo(200);
  expect(frame.y + frame.height / 2).toBeCloseTo(50);
});
