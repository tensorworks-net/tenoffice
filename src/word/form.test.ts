import { expect, test } from 'vitest';
import { plainText } from '../core/text/text.ts';
import { cell, control, paragraph, table } from './content.ts';
import { createDocument } from './create.ts';
import { readPackage } from './docx/read.ts';
import { bodyOf, documentOf, written } from './docx/testing.ts';
import { fillForm, formValues } from './form.ts';

const items = [{ text: 'None', value: '0' }, { text: 'A lot', value: '9' }];
const form = createDocument([
  paragraph(['Name: ', control('text', { tag: 'name' })]), paragraph(control('checkbox', { tag: 'lunch' })), paragraph(control('dropdown', { alias: 'Experience', items })),
  paragraph(control('comboBox', { tag: 'color', items: [{ text: 'Red', value: 'r' }] })), paragraph(control('date', { tag: 'day', date: { format: 'd MMMM yyyy', language: 'en-GB' } })),
  paragraph(['Again: ', control('text', { tag: 'name' })]),
]);

test('an empty form', () => {
  expect(formValues(form)).toEqual({ name: '', lunch: false, Experience: '', color: '', day: '' });
});

test('is filled in and read again, also from a file', () => {
  const values = { name: 'Ada\nByron', lunch: true, Experience: '9', color: 'blue', day: '2026-05-07' }, filled = fillForm(form, { ...values, unknown: 'x' });
  expect(plainText(filled.body)).toBe('Name: Ada\vByron\n\u2612\nA lot\nblue\n7 May 2026\nAgain: Ada\vByron');
  expect(formValues(filled)).toEqual(values);
  expect(formValues(readPackage(written(filled)))).toEqual(values);
});

test('choices may be given by what they show, and no others', () => {
  expect(formValues(fillForm(form, { Experience: 'None', color: 'Red' }))).toMatchObject({ Experience: '0', color: 'r' });
  expect(() => fillForm(form, { Experience: 'Some' })).toThrow('"Some" is not among the choices of "Experience"');
});

test('a place is emptied, and asks to be filled in again', () => {
  const emptied = fillForm(fillForm(form, { name: 'Ada', day: new Date(2026, 4, 7), lunch: true }), { name: '', day: '', lunch: false });
  expect(formValues(emptied)).toEqual(formValues(form));
  expect(plainText(emptied.body)).toBe(plainText(form.body));
});

test('what is filled in is neither inserted nor deleted text, whatever was there', () => {
  const run = (text: string): string => `<w:r><w:rPr><w:b/></w:rPr><w:${text}</w:r>`, by = 'w:id="1" w:author="A" w:date="2026-01-01T00:00:00Z"';
  const tracked = documentOf(`<w:p><w:sdt><w:sdtPr><w:tag w:val="a"/></w:sdtPr><w:sdtContent><w:del ${by}>${run('delText>old</w:delText>')}</w:del><w:ins ${by}>${run('t>new</w:t>')}</w:ins></w:sdtContent></w:sdt></w:p>`);
  expect(formValues(tracked)).toEqual({ a: 'new' });
  expect(bodyOf(fillForm(tracked, { a: 'x' }))).toContain('<w:sdtContent><w:r><w:rPr><w:b/></w:rPr><w:t>x</w:t></w:r></w:sdtContent>');
});

test('a date in other words is a text, and no longer the day it was', () => {
  const said = fillForm(fillForm(form, { day: '2026-05-07' }), { day: 'soon' });
  expect(formValues(said).day).toBe('soon');
  expect(bodyOf(said)).not.toContain('2026-05-07');
});

test('controls around cells and paragraphs', () => {
  const start = { type: 'controlStart', kind: 'text', tag: 'cell' } as const, around = cell('old');
  const inCell = createDocument(table([['Cell', { ...around, props: { controls: { start: [start], end: 1 } } }]]));
  expect(formValues(inCell)).toEqual({ cell: 'old' });
  expect(formValues(readPackage(written(fillForm(inCell, { cell: 'new' }))))).toEqual({ cell: 'new' });
  const blocks = documentOf('<w:sdt><w:sdtPr><w:tag w:val="b"/></w:sdtPr><w:sdtContent><w:p><w:r><w:t>one</w:t></w:r></w:p><w:p><w:r><w:t>two</w:t></w:r></w:p></w:sdtContent></w:sdt><w:p/>');
  expect(formValues(blocks)).toEqual({ b: 'one\ntwo' });
  expect(bodyOf(fillForm(blocks, { b: 'x' }))).toMatch(/<w:sdtContent><w:p><w:r><w:t>x<\/w:t><\/w:r><\/w:p><\/w:sdtContent>/);
});

test('what is in a place that is filled goes with what was there, and the others stay where they are', () => {
  const around = (tag: string, content: string): string => `<w:sdt><w:sdtPr><w:tag w:val="${tag}"/></w:sdtPr><w:sdtContent>${content}</w:sdtContent></w:sdt>`, words = (text: string): string => `<w:r><w:t>${text}</w:t></w:r>`;
  const nested = documentOf(`<w:p>${around('first', words('1'))}${around('outer', `${words('a')}${around('inner', words('b'))}`)}${around('last', words('2'))}</w:p>${around('block', `<w:tbl><w:tr><w:tc><w:p>${around('cell', words('c'))}</w:p></w:tc></w:tr></w:tbl>`)}<w:p/>`);
  expect(formValues(nested)).toMatchObject({ first: '1', outer: 'ab', inner: 'b', last: '2', cell: 'c' });
  expect(formValues(fillForm(nested, { first: 'one', outer: 'x', inner: 'y', last: 'two', cell: 'z' }))).toMatchObject({ first: 'one', outer: 'x', last: 'two', cell: 'z' });
  expect(formValues(fillForm(nested, { inner: 'yes', last: '' }))).toMatchObject({ outer: 'ayes', inner: 'yes', last: '' });
  expect(formValues(fillForm(nested, { block: 'text', cell: 'z' }))).toMatchObject({ block: 'text' });
  expect(plainText(fillForm(nested, { block: 'text' }).body)).toBe('1ab2\ntext\n');
});

test('fields of older forms', () => {
  const field = (data: string, code: string, result = ''): string => `<w:p><w:r><w:fldChar w:fldCharType="begin"><w:ffData>${data}</w:ffData></w:fldChar></w:r><w:r><w:instrText>${code}</w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:t>${result}</w:t></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r></w:p>`;
  const old = documentOf(field('<w:name w:val="Who"/><w:textInput/>', 'FORMTEXT', '\u2002\u2002') + field('<w:name w:val="Yes"/><w:checkBox><w:default w:val="0"/></w:checkBox>', 'FORMCHECKBOX')
    + field('<w:name w:val="Pick"/><w:ddList><w:listEntry w:val="a"/><w:listEntry w:val="b"/></w:ddList>', 'FORMDROPDOWN'));
  expect(formValues(old)).toEqual({ Who: '', Yes: false, Pick: 'a' });
  const values = { Who: 'me', Yes: true, Pick: 'b' };
  expect(formValues(readPackage(written(fillForm(old, values))))).toEqual(values);
});
