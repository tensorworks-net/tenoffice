import { expect, test } from 'vitest';
import { paragraph, plainText } from '../../core/text/text.ts';
import { partOf } from '../docx/testing.ts';
import { read } from './read.ts';

const documentOf = (body: string, beside = '', attributes = '') => read(new TextEncoder().encode(`<?xml version="1.0"?><?mso-application progid="Word.Document"?>
<w:wordDocument xmlns:w="http://schemas.microsoft.com/office/word/2003/wordml" xmlns:wx="http://schemas.microsoft.com/office/word/2003/auxHint" xmlns:aml="http://schemas.microsoft.com/aml/2001/core"
  xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:st1="urn:schemas-microsoft-com:office:smarttags" xmlns:own="urn:own"${attributes}>${beside}<w:body>${body}</w:body></w:wordDocument>`));
const p = (content: string, props = ''): string => `<w:p>${props && `<w:pPr>${props}</w:pPr>`}${content}</w:p>`;
const r = (text: string, props = ''): string => `<w:r>${props && `<w:rPr>${props}</w:rPr>`}<w:t>${text}</w:t></w:r>`;

test('Word 2003 SP2 revision IDs follow the same rules as the main vocabulary on DOCX export', async () => {
  const settings = '<w:docPr><w:trackRevisions/><sp:rsids><sp:rsidRoot sp:val="12345678"/></sp:rsids></w:docPr>';
  const document = await documentOf(p(r('one')), settings, ' xmlns:sp="http://schemas.microsoft.com/office/word/2003/wordml/sp2"');
  const saved = partOf(document, '/word/settings.xml');
  expect(saved).not.toContain('rsids');
  expect(saved).toContain('w:trackRevisions');
});

test('names and values that were written otherwise', async () => {
  const props = '<w:b-cs/><w:rFonts w:ascii="Arial" w:h-ansi="Arial" w:fareast="Batang" w:hint="fareast"/><w:sz-cs w:val="30"/><w:u w:val="dash-long"/><w:highlight w:val="dark-blue"/>';
  const { body } = await documentOf(p(r('a', props), '<w:spacing w:line="300" w:line-rule="at-least"/><w:jc w:val="both"/>'));
  expect(body.blocks[0]).toEqual(paragraph([{ text: 'a', props: {
    boldComplex: true, font: { latin: 'Arial', other: 'Arial', eastAsian: 'Batang', hint: 'eastAsian' }, sizeComplex: 15, underline: 'dashLong', highlight: expect.anything(),
  } }], { lineSpacing: { atLeast: 15 }, align: 'justify' }));
});

test('sections and hints around paragraphs are nothing, sections of their own have their headers in them', async () => {
  const document = await documentOf(`<wx:sect><wx:sub-section>${p(r('a'))}</wx:sub-section>${p(r('b'))}<w:sectPr><w:hdr w:type="odd">${p(r('top'))}</w:hdr><w:pgSz w:w="12240" w:h="15840"/></w:sectPr></wx:sect>`);
  expect(plainText(document.body)).toBe('a\nb');
  expect(plainText(document.headers[document.section.headers!.default!]!)).toBe('top');
});

test('annotations: changes, bookmarks and comments', async () => {
  const annotation = (type: string, content = '', more = ''): string => `<aml:annotation aml:id="1" w:type="Word.${type}" aml:author="A" aml:createdate="2004-01-02T03:04:00Z" ${more}>${content && `<aml:content>${content}</aml:content>`}</aml:annotation>`;
  const { body, comments } = await documentOf(p([
    annotation('Insertion', r('in')), annotation('Bookmark.Start', '', 'w:name="here"'), r('x', annotation('Formatting', '<w:rPr><w:b/></w:rPr>')), annotation('Bookmark.End'),
    annotation('Comment.Start'), annotation('Comment.End'), `<w:r>${annotation('Comment', p(r('why')), 'w:initials="a"')}</w:r>`,
  ].join('')));
  expect(body.blocks[0]).toMatchObject({ content: [
    { text: 'in', props: { inserted: { author: 'A' } } }, { embed: { type: 'bookmarkStart', name: 'here' } }, { text: 'x', props: { formatChange: { before: { bold: true } } } },
    { embed: { type: 'bookmarkEnd' } }, { embed: { type: 'commentStart' } }, { embed: { type: 'commentEnd' } },
  ] });
  expect(Object.values(comments)).toMatchObject([{ author: 'A', initials: 'a', content: { blocks: [{ content: [{ text: 'why' }] }] } }]);
});

test('the root says for all texts that their spaces count', async () => {
  const text = p(`${r('a ')}${r('b')}<w:r><w:footnote>${p(r('c ') + r('d'))}</w:footnote></w:r>`), { body } = await documentOf(text, '', ' xml:space="preserve"');
  expect(body.blocks[0]).toMatchObject({ content: [{ text: 'a b' }, { embed: { content: { blocks: [{ content: [{ text: 'c d' }] }] } } }] });
  expect(plainText((await documentOf(p(r('a ') + r('b')))).body)).toBe('ab');
});

test('notes stand in the text', async () => {
  const { body } = await documentOf(p(`${r('a')}<w:r><w:footnote>${p(r('note'))}</w:footnote></w:r>`));
  expect(body.blocks[0]).toMatchObject({ content: [{ text: 'a' }, { embed: { type: 'footnote', content: { blocks: [{ content: [{ text: 'note' }] }] } } }] });
});

test('lists, links and properties', async () => {
  const { body, listDefinitions, properties } = await documentOf(
    p(`<w:hlink w:dest="https://example.com/">${r('a')}</w:hlink>`, '<w:listPr><w:ilvl w:val="0"/><w:ilfo w:val="1"/></w:listPr>'),
    `<o:DocumentProperties><o:Title>T</o:Title></o:DocumentProperties><w:lists><w:listDef w:listDefId="0"><w:lvl w:ilvl="0"><w:start w:val="1"/><w:nfc w:val="4"/><w:lvlText w:val="%1-a"/></w:lvl></w:listDef><w:list w:ilfo="1"><w:ilst w:val="0"/></w:list></w:lists>`,
  );
  expect(body.blocks[0]).toMatchObject({ props: { list: { level: 0 } }, content: [{ props: { link: { url: 'https://example.com/' } } }] });
  expect(Object.values(listDefinitions)[0]!.levels[0]).toMatchObject({ format: 'lowerLetter', text: '%1-a' });
  expect(properties.title).toBe('T');
});

test('elements of others around text are smart tags and custom XML', async () => {
  const { body } = await documentOf(`<own:part kind="x">${p(`<st1:City>${r('Paris')}</st1:City>`)}</own:part>`);
  expect(body.blocks).toMatchObject([
    { type: 'controlStart', kind: 'customXml', element: { name: 'part', uri: 'urn:own' } },
    { content: [{ embed: { type: 'controlStart', kind: 'smartTag', element: { name: 'City' } } }, { text: 'Paris' }, { embed: { type: 'controlEnd' } }] },
    { type: 'controlEnd' },
  ]);
});
