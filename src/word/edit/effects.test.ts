import { expect, test } from 'vitest';
import { applyAll } from '../../core/document/op.ts';
import { paragraph, run, type Paragraph } from '../../core/text/text.ts';
import { frameOf, type WordDocument } from '../model.ts';
import { setDropCap, setWatermark, watermarkOf } from './effects.ts';
import { insertSectionBreak, openHeader } from './sections.ts';
import { setEquation, insertEquation } from './equations.ts';
import { setPageColor, setProperties, stampProperties } from './properties.ts';
import { at, document, done, shown } from './testing.ts';

test('a drop cap, as high as asked for, and none again', () => {
  const start = document([paragraph([run('Once upon', { size: 12 })])]), cap = done(start, setDropCap(start, at(start, 'On|ce'), { lines: 3, lineHeight: 15 }));
  expect([cap.text, cap.selection.focus.offset]).toEqual(['O\nnce upon', 3]);
  const letter = cap.document.body.blocks[0] as Paragraph;
  expect(frameOf(letter.props)).toMatchObject({ dropCap: 'drop', lines: 3, wrap: 'around' });
  expect(letter.props.lineSpacing).toEqual({ exactly: 45 });
  const more = done(cap.document, setDropCap(cap.document, cap.selection, { lines: 2, lineHeight: 15 })).document;
  expect(frameOf((more.body.blocks[0] as Paragraph).props)!.lines).toBe(2);
  expect(done(cap.document, setDropCap(cap.document, cap.selection, null)).document.body).toEqual(start.body);
});

test('a watermark is in every header there is, and made where there is none', () => {
  const start = document('a\nb'), two = done(start, insertSectionBreak(start, at(start, '|b'))).document;
  const own = applyAll(two, openHeader(two, { section: 1, kind: 'headers', variant: 'default' }).ops), marked = applyAll(own, setWatermark(own, { text: 'DRAFT' }));
  expect(Object.values(marked.headers).map(shown)).toEqual(['<drawing>', '<drawing>']);
  expect(watermarkOf(marked)).toEqual({ text: 'DRAFT' });
  const other = applyAll(marked, setWatermark(marked, { text: 'SECRET' }));
  expect(Object.values(other.headers).map(shown)).toEqual(['<drawing>', '<drawing>']);
  expect(watermarkOf(applyAll(other, setWatermark(other, null)))).toBeUndefined();
});

test('equations are OMML elements', () => {
  const start = document('ab'), after = done(start, insertEquation(start, at(start, 'a|b'), '<m:r><m:t>x</m:t></m:r>', 'center')).document;
  expect((after.body.blocks[0] as Paragraph).content[1]!.embed).toEqual({ type: 'math', omml: '<m:oMath><m:r><m:t>x</m:t></m:r></m:oMath>', display: 'center' });
  expect((applyAll(after, setEquation(after, ['body', 1], '<m:oMath/>')).body.blocks[0] as Paragraph).content[1]!.embed).toMatchObject({ omml: '<m:oMath/>' });
});

test('properties, one by one', () => {
  const start = document('', { properties: { title: 'a', custom: { x: 1, y: 2 } } });
  expect(setProperties(start, { title: 'a', author: 'b', custom: { x: null, z: true } })).toEqual([
    { path: ['properties', 'author'], set: 'b' }, { path: ['properties', 'custom', 'x'], set: undefined }, { path: ['properties', 'custom', 'z'], set: true },
  ]);
  const colored: WordDocument = applyAll(start, setPageColor(start, { rgb: 'FF0000' }));
  expect([colored.background, colored.settings.showBackground]).toEqual([{ rgb: 'FF0000' }, true]);
  expect(applyAll(start, stampProperties(start, 'Ann', new Date('2024-01-02T03:04:05.678Z'))).properties).toMatchObject({ modified: '2024-01-02T03:04:05Z', created: '2024-01-02T03:04:05Z', lastAuthor: 'Ann', revision: 1 });
});

test('the first letter that is still there is made large', () => {
  const start = document([paragraph([run('An', { deleted: { author: 'Ann' } }), run('Once')])]);
  expect(shown(done(start, setDropCap(start, at(start, 'On|ce'), { lines: 3, lineHeight: 15 })).document)).toBe('AnO\nnce');
});
