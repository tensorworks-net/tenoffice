import { expect, test } from 'vitest';
import { paragraph, run, plainText, type Paragraph } from '../../core/text/text.ts';
import type { Source } from '../model.ts';
import { validate } from './check.ts';
import {
  addSource, changeSource, citationAt, citedIn, citeNew, insertBibliography, insertCitation, peopleIn, peopleText, removeSource, setCitation, setCitationStyle, sourceName, tagFor,
} from './sources.ts';
import { at, document, done } from './testing.ts';

const BOOK: Source = { tag: 'Kra06', type: 'Book', title: 'How to Write', year: '2006', people: { author: [{ last: 'Kramer', first: 'James' }] } };
const PAPER: Source = { tag: 'Lat18', type: 'JournalArticle', title: 'School', year: '2018', journalName: 'Education', people: { author: [{ last: 'Latimore', first: 'T' }, { last: 'Popp', first: 'Ann' }] } };
const plain = (text: string): string => text.replace(/<[^>]*>/g, '');
const HOME = { anchor: { path: ['body'], offset: 0 }, focus: { path: ['body'], offset: 0 } };

test('a source is cited where the caret is, in the look of the text there', () => {
  const start = document([paragraph([run('So they say.', { bold: true })])]);
  const cited = done(start, citeNew(start, at(start, 'say|.'), BOOK));
  expect(plain(cited.text)).toBe('So they say(Kramer, 2006).');
  expect((cited.document.body.blocks[0] as Paragraph).content.every(({ props }) => props.bold)).toBe(true);
  expect(cited.document.bibliography).toEqual({ style: 'APA', sources: [BOOK] });
  expect(validate(cited.document)).toEqual([]);
  const more = done(cited.document, citeNew(cited.document, at(cited.document, 'Kra|mer'), PAPER));
  expect(plain(more.text)).toBe('So they say(Kramer, 2006; Latimore & Popp, 2018).');
  expect(citationAt(more.document, at(more.document, 'Kra|mer'))?.sources).toEqual([{ tag: 'Kra06' }, { tag: 'Lat18' }]);
  expect([...citedIn(more.document)]).toEqual(['kra06', 'lat18']);
});

test('what is said of a source follows it, wherever it is cited', () => {
  const start = document('a\nb', { bibliography: { style: 'APA', sources: [BOOK, PAPER] } });
  let now = done(start, insertCitation(start, at(start, 'a|'), ['Kra06'])).document;
  now = done(now, insertBibliography(now, at(now, '|b'))).document;
  const lines = (): string[] => plainText(now.body).split('\n');
  expect(lines()).toEqual(['a(Kramer, 2006)', 'References', 'Kramer, J. (2006). How to Write.', 'Latimore, T., & Popp, A. (2018). School. Education.', '', 'b']);
  expect((now.body.blocks[2] as Paragraph).props.style).toBe('Heading1');
  const { tag: _, ...book } = BOOK;
  now = done(now, changeSource(now, HOME, 'kra06', { ...book, year: '2007' })).document;
  expect(lines()[0]).toBe('a(Kramer, 2007)');
  expect(lines()[2]).toBe('Kramer, J. (2007). How to Write.');
  now = done(now, setCitationStyle(now, HOME, 'IEEE')).document;
  expect(lines()[0]).toBe('a[1]');
  now = done(now, setCitationStyle(now, HOME, 'MLA')).document;
  expect(lines()[0]).toBe('a(Kramer)');
  now = done(now, removeSource(now, HOME, 'Lat18')).document;
  expect(plainText(now.body)).not.toContain('Latimore');
  now = done(now, removeSource(now, HOME, 'Kra06')).document;
  expect(lines()[0]).toBe('aInvalid source specified.');
  expect(() => insertCitation(now, HOME, ['Kra06'])).toThrow('There is no source Kra06');
});

test('pages, and what the text says already', () => {
  const start = document('He says so.', { bibliography: { style: 'APA', sources: [BOOK] } });
  const now = done(start, insertCitation(start, at(start, 'so|.'), ['Kra06'])).document, found = citationAt(now, at(now, 'Kra|mer'))!;
  const changed = done(now, setCitation(now, at(now, 'Kra|mer'), found.path, [{ tag: 'Kra06', pages: '5-7', without: ['author', 'title'], before: 'see' }])).document;
  expect(plainText(changed.body)).toBe('He says so(see 2006, pp. 5-7).');
  expect(citationAt(changed, at(changed, '20|06'))?.sources).toEqual([{ tag: 'Kra06', pages: '5-7', before: 'see', without: ['author', 'title'] }]);
  const back = done(changed, setCitation(changed, HOME, found.path, [{ tag: 'Kra06' }])).document;
  expect(plainText(back.body)).toBe('He says so(Kramer, 2006).');
});

test('the language that Word put into a citation stays', () => {
  const start = document([paragraph([{ embed: { type: 'fieldStart', instruction: ' CITATION Kra06 \\l 1033 ' } as never, props: {} }, run('(Kramer)'), { embed: { type: 'fieldEnd' }, props: {} }])], { bibliography: { style: 'APA', sources: [BOOK] } });
  const { document: now } = done(start, setCitation(start, HOME, ['body', 0], [{ tag: 'Kra06', pages: '9' }]));
  expect((now.body.blocks[0] as Paragraph).content[0]!.embed).toMatchObject({ instruction: 'CITATION Kra06 \\l 1033 \\p 9' });
});

test('names as people write them, and the tags that Word would give', () => {
  expect(peopleIn('Kramer, James D; Jackey Chen\nPlato;  ; van Gogh, Vincent')).toEqual([{ last: 'Kramer', first: 'James', middle: 'D' }, { last: 'Chen', first: 'Jackey' }, { last: 'Plato' }, { last: 'van Gogh', first: 'Vincent' }]);
  expect(peopleText([{ last: 'Kramer', first: 'James', middle: 'D' }, { last: 'Plato' }])).toBe('Kramer, James D; Plato');
  expect(peopleText('World Health Organization')).toBe('World Health Organization');
  const { tag: _, ...book } = BOOK, start = document('', { bibliography: { style: 'APA', sources: [BOOK] } });
  expect([tagFor(document(''), book), tagFor(start, book), tagFor(start, { type: 'Misc', title: 'On growth' }), tagFor(start, { type: 'Misc' })]).toEqual(['Kra06', 'Kra061', 'Ong', 'Sou']);
  expect([sourceName(BOOK), sourceName(PAPER)]).toEqual(['Kramer, 2006', 'Latimore & Popp, 2018']);
  const added = done(start, addSource(start, HOME, PAPER)).document;
  expect(added.bibliography!.sources.map(({ tag }) => tag)).toEqual(['Kra06', 'Lat18']);
});
