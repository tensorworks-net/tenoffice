import { expect, test } from 'vitest';
import { createDocument } from '../create.ts';
import { field, mergeField, paragraph, section, table, type Blocks, type Content } from '../content.ts';
import { plainText, type Paragraph } from '../../core/text/text.ts';
import type { WordDocument } from '../model.ts';
import type { FieldFacts, Row } from './context.ts';
import { columnsIn, isLetter, letterFor, lettersOf, mailMerge } from './merge.ts';
import { greetingFor, hasColumn, rowName } from './rows.ts';

// What Word made of the same fields and rows (docx4j's merge-probe-r1 and address-probe-r1).
const ROWS: readonly Row[] = [
  { Name: 'Ann', Middle: '', Amount: '150', City: 'Sydney' }, { Name: 'Bob', Middle: 'J', Amount: '50', City: 'Melbourne' }, { Name: 'Cat', Middle: '', Amount: '200', City: 'Perth' },
  { Name: 'Dan', Middle: 'K', Amount: '300', City: 'Hobart' }, { Name: 'Eve', Middle: '', Amount: '120', City: 'Darwin' },
];
const merge = (content: Blocks, rows = ROWS, facts: Omit<FieldFacts, 'merge'> = {}, parts: Partial<WordDocument> = {}): string[] => mailMerge(createDocument(content, parts), rows, facts).map(({ body }) => plainText(body));
const line = (...codes: readonly Content[]): Blocks => paragraph(codes.map((code, i) => [i ? ' ' : '', typeof code === 'string' ? field(code, 'OLD') : code]));
const amount = '\x13 MERGEFIELD Amount \x15', city = '\x13 MERGEFIELD City \x15';

test('a letter for each row, in which what depends on it is text', () => {
  const letters = mailMerge(createDocument([line('MERGEFIELD Name', 'MERGEFIELD Name \\* Upper', `=${amount}*2`, `IF ${amount} >= 100 "big" "small"`, `COMPARE ${city} = "S*"`, 'PAGE')]), ROWS.slice(0, 2));
  expect(letters.map(({ body }) => plainText(body))).toEqual(['Ann ANN 300 big 1 OLD', 'Bob BOB 100 small 0 OLD']);
  expect(JSON.stringify(letters[0]!.body).match(/"instruction":"[^"]*"/g)).toEqual(['"instruction":"PAGE"']);
  expect(letters[0]!.section.pageNumbers).toEqual({ start: 1 });
});

test('rows are left out and gone on to, and letters counted', () => {
  const content = [line(`SKIPIF ${amount} < 100`, 'MERGEREC', 'MERGESEQ', 'MERGEFIELD Name', `NEXTIF ${city} = "Perth"`, 'MERGEFIELD Name', 'MERGEREC', 'MERGESEQ')];
  expect(merge(content)).toEqual([' 1 1 Ann  Ann 1 1', ' 3 2 Cat  Dan 4 2', ' 5 3 Eve  Eve 5 3']);
});

test('labels: after the last row there is nothing', () => {
  expect(merge([table([[line('MERGEFIELD Name'), line('NEXT', 'MERGEFIELD Name'), line('NEXT', 'MERGEFIELD Name')]])], ROWS.slice(0, 4))).toHaveLength(2);
  expect(merge([line('MERGEFIELD Name', 'NEXT', 'MERGEFIELD Name', 'NEXT', 'MERGEFIELD Name', 'MERGEREC')], ROWS.slice(0, 4))).toEqual(['Ann  Bob  Cat 3', 'Dan     6']);
});

test('names that are given, and questions: some for every letter, some once', () => {
  const asked: string[] = [], content = [line(`SET total \x13 =${amount}+1 \x15`, 'REF total', 'ASK once "Once?" \\d Hello \\o', 'REF once', 'FILLIN "Each?" \\d Hi')];
  expect(merge(content, ROWS.slice(0, 2), { ask: (prompt, suggested) => { asked.push(prompt); return suggested; } })).toEqual([' 151  Hello Hi', ' 51  Hello Hi']);
  expect(asked).toEqual(['Once?', 'Each?', 'Each?']);
  expect(merge(content, ROWS.slice(0, 1))).toEqual([' 151  Hello Hi']);
});

test('lines in which nothing is left go, unless the document says otherwise', () => {
  const content = [paragraph(mergeField('Name')), paragraph(mergeField('Middle')), paragraph(['(', mergeField('Middle'), ')']), paragraph(), 'End'];
  expect(merge(content, ROWS.slice(0, 1))).toEqual(['Ann\n()\n\nEnd']);
  const settings = { ...createDocument().settings, extra: '<w:mailMerge><w:mainDocumentType w:val="formLetters"/><w:doNotSuppressBlankLines/></w:mailMerge><w:x/>' };
  const [letter] = mailMerge(createDocument(content, { settings }), ROWS);
  expect([plainText(letter!.body), letter!.settings.extra]).toEqual(['Ann\n\n()\n\nEnd', '<w:x/>']);
});

test('numbers, dates and what is around them', () => {
  const rows = [{ sum: 1234.5, day: new Date(2026, 11, 25), 'First Name': 'Ann\nLee', paid: true, none: null }];
  const said = (...fields: readonly Content[]): string => merge([line(...fields)], rows)[0]!;
  expect(said(mergeField('sum', { format: '$#,##0.00' }), mergeField('sum'), mergeField('day', { format: 'd MMMM yyyy' }), mergeField('day'))).toBe('$1,234.50 1234.5 25 December 2026 12/25/2026');
  expect(said(mergeField('First_Name', { before: '"', after: '!' }), mergeField('none', { before: 'x' }), mergeField('paid'))).toBe('"Ann\vLee!  true');
  expect(merge([line(mergeField('d', { format: 'yyyy-MM-dd' }))], [{ d: '12/5/2026' }, { d: '2026-01-31' }, { d: 'soon' }])).toEqual(['2026-12-05', '2026-01-31', 'soon']);
});

test('headers are those of the first row of a letter', () => {
  const template = createDocument([line('NEXT', 'MERGEFIELD Name')], { header: paragraph(mergeField('Name')) });
  expect(mailMerge(template, ROWS.slice(0, 2)).map(({ headers }) => Object.values(headers).map(plainText as never))).toEqual([['Ann']]);
});

const PEOPLE: readonly Row[] = [
  { Title: 'Mr', 'First Name': 'John', 'Last Name': 'Smith', Suffix: 'Jr', Company: 'Acme Pty Ltd', 'Address 1': '1 Main St', 'Address 2': 'Suite 2', City: 'Sydney', State: 'NSW', Country: 'Australia' },
  { Title: 'Ms', 'First Name': 'Jane', 'Last Name': 'Doe', 'Address 1': '2 High St', City: 'Auckland', Country: 'New Zealand' },
  { 'First Name': 'Pat', 'Last Name': 'Lee', Company: 'Beta Inc', 'Address 1': '3 Low Rd', City: 'Perth', State: 'WA', Country: 'Australia' },
  { 'First Name': 'Sam', 'Address 1': '4 Side Ln', City: 'Hobart', State: 'TAS', Country: 'Australia' },
];

test('addresses', () => {
  expect(merge([line('ADDRESSBLOCK')], PEOPLE)).toEqual([
    'Acme Pty Ltd\nJohn Smith\n1 Main St\nSuite 2\nSydney NSW\nAustralia', 'Jane Doe\n2 High St\nAuckland\nNew Zealand', 'Beta Inc\nPat Lee\n3 Low Rd\nPerth WA\nAustralia', 'Sam\n4 Side Ln\nHobart TAS\nAustralia',
  ]);
  const format = '<<_COMPANY_\v>><<_TITLE0_ >><<_FIRST0_>><< _LAST0_>><< _SUFFIX0_>>\v<<_STREET1_\v>><<_STREET2_\v>><<_CITY_>><<, _STATE_>><< _POSTAL_>><<\v_COUNTRY_>>';
  const letters = mailMerge(createDocument([paragraph(field(`ADDRESSBLOCK \\f "${format}" \\l 3081 \\c 2 \\e "Australia" \\d`), { style: 'NoSpacing' })]), PEOPLE.slice(0, 2));
  expect(letters.map(({ body }) => plainText(body))).toEqual(['Acme Pty Ltd\nMr John Smith Jr\n1 Main St\nSuite 2\nSydney, NSW', 'Ms Jane Doe\n2 High St\nAuckland\nNew Zealand']);
  expect((letters[0]!.body.blocks as Paragraph[]).every(({ props }) => props.style === 'NoSpacing')).toBe(true);
});

test('greetings', () => {
  const greet = (format: string, other: string): string[] => merge([line(`GREETINGLINE \\f "${format}" \\l 1033 \\e "${other}"`)], PEOPLE);
  expect(greet('<<_BEFORE_ Dear >><<_TITLE0_ >><<_LAST0_>><<_AFTER_ ,>>', 'Dear Sir or Madam,')).toEqual(['Dear Mr Smith,', 'Dear Ms Doe,', 'Dear Pat Lee,', 'Dear Sam,']);
  expect(greet('<<_BEFORE_ Dear >><<_FIRST0_>><<_AFTER_ ,>>', 'Dear friend,')).toEqual(['Dear John,', 'Dear Jane,', 'Dear Pat,', 'Dear Sam,']);
  expect(greet('<<_BEFORE_ To >><<_TITLE0_ >><<_FIRST0_>><< _LAST0_>><<_AFTER_ :>>', 'To whom it may concern:')).toEqual(Array(4).fill('To whom it may concern:'));
  expect(merge([line('GREETINGLINE \\f "<<_BEFORE_ Dear >><<_FIRST0_>>" \\e "Dear friend"')], [{}])).toEqual(['Dear friend']);
});

test('the greeting that suits what is known of people', () => {
  const greet = (row: Row): string[] => merge([line(greetingFor(Object.keys(row)))], [row]);
  expect([{ Title: 'Dr.', 'First name': 'Ann', 'Last name': 'Lee' }, { 'First name': 'Ann', 'Last name': 'Lee' }, { Name: 'Lee' }, { Town: 'Oslo' }, { 'First name': '' }].map(greet))
    .toEqual([['Dear Dr. Lee,'], ['Dear Ann,'], ['Dear Lee,'], ['Dear Sir or Madam,'], ['Dear Sir or Madam,']]);
});

test('one letter by itself, and whom each is for', () => {
  const template = createDocument([line('IF \x13 MERGEFIELD Name \x15 = "Bo" "yes" "no"'), line('MERGEFIELD Name')]), rows: Row[] = [{ Name: 'Ann' }, { Name: 'Bo' }, { Name: 'Cy' }], labels = createDocument([line('MERGEFIELD Name'), line('NEXT'), line('MERGEFIELD Name')]);
  expect(letterFor(template, rows, 1)).toEqual(mailMerge(template, rows)[1]);
  expect(Array.from(lettersOf(template, rows), ({ row }) => row)).toEqual([0, 1, 2]);
  expect(Array.from(lettersOf(labels, rows), ({ row }) => row)).toEqual([0, 2]);
  expect(letterFor(createDocument([line('SKIPIF \x13 MERGEFIELD Name \x15 = "Bo"')]), rows, 1)).toBeUndefined();
});

test('what a document asks of a list', () => {
  expect(columnsIn(createDocument([line('MERGEFIELD "First name"'), line('MERGEFIELD Town'), line('MERGEFIELD Town \\* Upper'), line('PAGE')]))).toEqual(['First name', 'Town']);
  expect(['First_Name', 'town', 'Street'].map((name) => hasColumn(['First name', 'Town'], name))).toEqual([true, true, false]);
  expect([line('ADDRESSBLOCK'), line('NEXT'), line('PAGE'), 'Dear all'].map((block) => isLetter(createDocument([block])))).toEqual([true, false, false, false]);
  expect([{ 'First name': 'Ann', 'Last name': 'Lee' }, { Order: 7, Town: 'Oslo' }, { Order: 7 }].map((row) => rowName(row, createDocument()))).toEqual(['Ann Lee', 'Oslo', '']);
});

test('columns go by what the data source of the document says they are', () => {
  const extra = '<w:mailMerge><w:odso><w:fieldMapData><w:type w:val="dbColumn"/><w:name w:val="Vorname"/><w:mappedName w:val="First Name"/><w:column w:val="0"/></w:fieldMapData></w:odso></w:mailMerge>';
  expect(merge([line('GREETINGLINE \\f "<<_BEFORE_ Hallo >><<_FIRST0_>>"')], [{ Vorname: 'Ute' }], {}, { settings: { ...createDocument().settings, extra } })).toEqual(['Hallo Ute']);
});

test('without rows there are no letters, and the fields of a template are left alone outside of a merge', () => {
  expect(merge([line('MERGEFIELD Name')], [])).toEqual([]);
  expect(mailMerge(createDocument([...section('a', createDocument().section), line('MERGEFIELD Name')]), ROWS.slice(0, 1))[0]!.section.pageNumbers).toBeUndefined();
});
