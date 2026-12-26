// The styles that both applications bring along have other names in LibreOffice than in Word, which finds what it needs by
// them: the entries of a table of contents, the text of footnotes.
import { entryOf } from '../../core/entries.ts';

const levels = (theirs: string, ours: string): [string, string][] => [1, 2, 3, 4, 5, 6, 7, 8, 9].map((level) => [`${theirs} ${level}`, `${ours} ${level}`]);

const PARAGRAPHS = new Map<string, string>([
  ['Standard', 'Normal'], ['Text body', 'Body Text'], ['Title', 'Title'], ['Subtitle', 'Subtitle'], ['Header', 'header'], ['Footer', 'footer'], ['Footnote', 'footnote text'], ['Endnote', 'endnote text'],
  ['Comment', 'annotation text'], ['Caption', 'caption'], ['Contents Heading', 'TOC Heading'], ['Index Heading', 'index heading'], ['Table of Authorities', 'table of authorities'], ['Signature', 'Signature'],
  ['Salutation', 'Salutation'], ['Quotations', 'Quote'], ['Preformatted Text', 'HTML Preformatted'], ['Addressee', 'envelope address'], ['Sender', 'envelope return'], ['Figure Index 1', 'table of figures'],
  ['Text body indent', 'Body Text Indent'], ['First line indent', 'Body Text First Indent'], ['List', 'List'], ['Bibliography 1', 'Bibliography'],
  ...levels('Heading', 'heading'), ...levels('Contents', 'toc'), ...levels('Index', 'index').slice(0, 3),
]);
const CHARACTERS = new Map<string, string>([
  ['Internet link', 'Hyperlink'], ['Visited Internet Link', 'FollowedHyperlink'], ['Strong Emphasis', 'Strong'], ['Emphasis', 'Emphasis'], ['Footnote anchor', 'footnote reference'], ['Endnote anchor', 'endnote reference'],
  ['Page Number', 'page number'], ['Line numbering', 'line number'], ['Placeholder', 'Placeholder Text'],
]);
const TABLES: Readonly<Record<string, ReadonlyMap<string, string>>> = { paragraph: PARAGRAPHS, text: CHARACTERS };
const back = new Map([...Object.entries(TABLES)].map(([family, table]) => [family, new Map([...table].map(([theirs, ours]) => [ours.toLowerCase(), theirs]))]));

// What a style is called whose name another one has already.
export const numbered = (name: string, n: number): string => `${name} (${n})`;
export const withoutNumber = (name: string): string => name.replace(/ \(\d+\)$/, '');

export const toWordName = (family: string, name: string): string => entryOf(TABLES, family)?.get(name) ?? name;
export const toOdfName = (family: string, name: string): string => back.get(family)?.get(name.toLowerCase()) ?? name;
