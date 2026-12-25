import { expect, test } from 'vitest';
import { bibliography, citation, createDocument, field, paragraph, plainText, updateFields, type Bibliography, type Content, type Source } from '../../index.ts';
import { isParagraph } from '../../../core/text/text.ts';
import type { Table } from '../../model.ts';

const KRAMER: Source = {
  tag: 'Kra06', type: 'Book', people: { author: [{ last: 'Kramer', first: 'James', middle: 'D' }, { last: 'Chen', first: 'Jackey' }] },
  title: 'How to Write Bibliographies', year: '2006', city: 'Chicago', publisher: 'Adventure Works Press',
};
const LARDA: Source = {
  tag: 'Bin04', type: 'InternetSite', people: { author: [{ last: 'Larda', first: 'Bingo' }] }, title: 'Bingo Larda LTD', internetSiteTitle: 'A. Datum Corporation Web Site', year: '2004', month: 'January', day: '1',
  url: 'http://www.google.com',
};
const LATIMORE: Source = {
  tag: 'Lat18', type: 'JournalArticle', people: { author: [{ last: 'Latimore', first: 'T', middle: 'Lorraine' }, { last: 'Popp', first: 'Ann' }, { last: 'Koo', first: 'Dixie' }] },
  title: 'School activities', journalName: 'Education', year: '2018', volume: '50', issue: '5', pages: '403-434',
};
const said = (content: Content, sources: readonly Source[], style: Bibliography['style'] = 'APA') =>
  plainText(updateFields(createDocument(paragraph(content), { bibliography: { style, sources } })).document.body).trim();
const listed = (style: Bibliography['style'], ...sources: readonly Source[]) =>
  updateFields(createDocument(bibliography({ title: '' }), { bibliography: { style, sources } })).document.body.blocks.filter(isParagraph).map((block) => plainText({ blocks: [block] }).trim()).filter(Boolean);

test('a citation in each style', () => {
  expect((['APA', 'MLA', 'Chicago', 'IEEE'] as const).map((style) => said(citation('Kra06'), [KRAMER], style))).toEqual([
    '(Kramer & Chen, 2006)', '(Kramer and Chen)', '(Kramer and Chen 2006)', '[1]',
  ]);
});

test('a citation with pages, volumes and words around it', () => { // the examples of Microsoft's documentation, as far as they go
  const chen: Source = { tag: 'Che01', type: 'Book', people: { author: [{ last: 'Chen' }] }, year: '2003' }, kramer: Source = { tag: 'Kra', type: 'Book', people: { author: [{ last: 'Kramer' }] }, year: '2006' };
  expect(said(field('CITATION \\l 1033 Che01 \\v3 \\m Kra \\v2'), [chen, kramer])).toBe('(Chen, 2003, vol. 3; Kramer, 2006, vol. 2)');
  expect(said(citation({ tag: 'Che01', before: 'qtd. in' }), [chen], 'MLA')).toBe('(qtd. in Chen)');
  expect(said(citation({ tag: 'Che01', after: 'in press' }), [chen])).toBe('(Chen, 2003, in press)');
  expect(said(citation({ tag: 'Che01', pages: '5' }, { tag: 'Kra', pages: '7-9' }), [chen, kramer])).toBe('(Chen, 2003, p. 5; Kramer, 2006, pp. 7-9)');
  expect(said(citation({ tag: 'Kra', pages: '7-9' }, 'Che01'), [chen, kramer], 'IEEE')).toBe('[1, pp. 7-9, 2]');
});

test('the title is named where the author is not, or has written more than one', () => {
  const other: Source = { ...KRAMER, tag: 'Kra09', title: 'More Bibliographies', year: '2009' };
  expect(said(citation('Kra06'), [KRAMER, other])).toBe('(Kramer & Chen, How to Write Bibliographies, 2006)');
  expect(said(field('CITATION Kra06 \\n'), [KRAMER])).toBe('(How to Write Bibliographies, 2006)');
  expect(said(field('CITATION Kra06 \\n \\t'), [KRAMER])).toBe('(2006)');
});

test('what is not among the sources', () => {
  expect(said(citation('Nobody'), [KRAMER])).toBe('Invalid source specified.');
  expect(said(field('CITATION'), [KRAMER])).toBe('No source specified.');
  expect(said(field('CITATION Kra06', '(as Word had it)'), [KRAMER], { name: 'GB7714', file: '\\GB.XSL' })).toBe('(as Word had it)');
  expect(listed('APA')).toEqual(['There are no sources in the current document.']);
});

test('the list as Word writes it for APA', () => {
  expect(listed('APA', LARDA, LATIMORE, KRAMER)).toEqual([
    'Kramer, J. D., & Chen, J. (2006). How to Write Bibliographies. Chicago: Adventure Works Press.',
    'Larda, B. (2004, January 1). Bingo Larda LTD. Retrieved from A. Datum Corporation Web Site: http://www.google.com',
    'Latimore, T. L., Popp, A., & Koo, D. (2018). School activities. Education, 50(5), 403-434.',
  ]);
});

test('the list in MLA and Chicago, where a dash stands for the author of the one before', () => {
  expect(listed('MLA', LATIMORE, KRAMER, { ...KRAMER, tag: 'b', title: 'What Next?', year: '2009' })).toEqual([
    'Kramer, James D and Jackey Chen. How to Write Bibliographies. Chicago: Adventure Works Press, 2006. Print.',
    '\u2014. What Next? Chicago: Adventure Works Press, 2009. Print.',
    'Latimore, T Lorraine, Ann Popp and Dixie Koo. "School activities." Education 50.5 (2018): 403-434. Print.',
  ]);
  expect(listed('Chicago', LATIMORE, KRAMER)).toEqual([
    'Kramer, James D, and Jackey Chen. 2006. How to Write Bibliographies. Chicago: Adventure Works Press.',
    'Latimore, T Lorraine, Ann Popp, and Dixie Koo. 2018. "School activities." Education 50 (5): 403-434.',
  ]);
});

test('IEEE numbers the sources in the order of the citations, in a table', () => {
  const { document } = updateFields(createDocument([paragraph([citation('Lat18'), citation('Kra06')]), bibliography()], { bibliography: { style: 'IEEE', sources: [LARDA, KRAMER, LATIMORE] } }));
  const table = document.body.blocks.find((block): block is Table => block.type === 'table')!;
  expect(table.rows.map(({ cells }) => cells.map(({ content }) => plainText(content).trim()))).toEqual([
    ['[1]', 'T. L. Latimore, A. Popp and D. Koo, "School activities," Education, vol. 50, no. 5, pp. 403-434, 2018.'],
    ['[2]', 'J. D. Kramer and J. Chen, How to Write Bibliographies, Chicago: Adventure Works Press, 2006.'],
    ['[3]', 'B. Larda, "Bingo Larda LTD," A. Datum Corporation Web Site, 1 January 2004. [Online]. Available: http://www.google.com.'],
  ]);
  expect(plainText(document.body)).toMatch(/^\[1\]\[2\]/);
  expect(updateFields(document).ops).toEqual([]); // and stays as it is
});

test('titles are italic, and entries hang', () => {
  const { body, styles } = updateFields(createDocument(bibliography({ title: '' }), { bibliography: { style: 'APA', sources: [KRAMER] } })).document;
  const entry = body.blocks.find(isParagraph)!;
  expect(entry.props).toMatchObject({ style: 'Bibliography', indentStart: 36, indentFirst: -36 });
  expect(entry.content.filter(({ props }) => props.italic).map(({ text }) => text)).toEqual(['How to Write Bibliographies.']);
  expect(styles).toHaveProperty('Bibliography');
});

test('every kind of source makes a line in every style, however little is known of it', () => {
  const types = ['Book', 'BookSection', 'JournalArticle', 'ArticleInAPeriodical', 'ConferenceProceedings', 'Report', 'InternetSite', 'DocumentFromInternetSite', 'ElectronicSource', 'Art', 'SoundRecording', 'Performance',
    'Film', 'Interview', 'Patent', 'Case', 'Misc'] as const;
  for (const style of ['APA', 'MLA', 'Chicago'] as const) {
    for (const line of listed(style, ...types.map((type): Source => ({ tag: type, type, title: type })))) expect(line).toMatch(/^[^ ,.:;][^\x01\x02]*[^ ,:;]$/);
  }
});
