import { expect, test } from 'vitest';
import { embedded, paragraph, richText, run, type Inline } from '../../core/text/text.ts';
import { createDocument } from '../create.ts';
import type { FieldStart, WordDocument } from '../model.ts';
import { plainLinksOf } from './links.ts';

const STYLES: WordDocument['styles'] = {
  Link: { type: 'character', name: 'Hyperlink' },
  Visited: { type: 'character', name: 'FollowedHyperlink' },
  Child: { type: 'character', name: 'My link', basedOn: 'Link' },
};
const start = (instruction: string): Inline => embedded({ type: 'fieldStart', instruction } as FieldStart), end = embedded({ type: 'fieldEnd' });
const styled = (style: string, link?: boolean): Inline => run('x', { style, ...(link && { link: { anchor: 'a' } }) });

// Which contents do not look like links, by paragraph.
function plain(...paragraphs: readonly (readonly Inline[])[]): number[][] {
  const document = createDocument(richText(paragraphs.map((content) => paragraph(content))), { styles: STYLES }), links = plainLinksOf(document, document.body);
  return paragraphs.map((_, index) => [...links.get(index) ?? []]);
}

test('what a reference says does not look like a link, for all its style', () => {
  expect(plain([start('REF a \\h'), styled('Link'), styled('Child'), end, styled('Link')])).toEqual([[1]]);
  expect(plain([start('PAGEREF a'), styled('Visited'), end])).toEqual([[1]]);
  expect(plain([start('HYPERLINK \\l "a"'), styled('Link'), end])).toEqual([[]]);
});

test('in a table of contents only the links do not', () => {
  expect(plain([start('TOC \\h'), styled('Link', true)], [styled('Link', true), styled('Link'), styled('Child', true)], [end, styled('Link', true)])).toEqual([[1], [0], []]);
  expect(plain([start('TOC \\o'), start('HYPERLINK \\l "a"'), styled('Link'), end, end])).toEqual([[2]]);
});
