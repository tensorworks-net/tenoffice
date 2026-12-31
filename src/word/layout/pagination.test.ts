import { expect, test } from 'vitest';
import { fixedFonts } from '../../core/fonts/fixed-fonts.ts';
import { embedded, paragraph, plainText, run, type Block, type Inline } from '../../core/text/text.ts';
import { wordDocument } from './testing.ts';
import { paginate } from './pagination.ts';
import { updateFields } from '../fields/index.ts';

const field = (instruction: string): Inline[] => [embedded({ type: 'fieldStart', instruction } as never), run('?'), embedded({ type: 'fieldEnd' })];
const heading = (text: string): Block => paragraph([run(text)], { style: 'Heading1', pageBreakBefore: true });

test('contents and references have the pages of the layout', () => {
  const marked = paragraph([embedded({ type: 'bookmarkStart', id: '1', name: 'Mark' } as never), run('here'), embedded({ type: 'bookmarkEnd', id: '1' } as never)]);
  const document = wordDocument([paragraph(field('TOC \\o "1-1"')), paragraph([...field('PAGEREF Mark'), run(' of '), ...field('NUMPAGES')]), heading('One'), heading('Two'), marked], {
    section: { pageNumbers: { start: 5 } }, styles: { Heading1: { type: 'paragraph', name: 'heading 1', paragraph: { outlineLevel: 0 } } },
  });
  expect(plainText(updateFields(document, { paginate: paginate(fixedFonts()) }).document.body)).toBe('One\t6\nTwo\t7\n\n7 of 3\nOne\nTwo\nhere'); // the end of a table of contents has a paragraph of its own, as in Word
});

test('field updates use the chapter at each bookmark even when the page contains a later chapter', () => {
  const start = embedded({ type: 'bookmarkStart', id: '1', name: 'before' } as never), end = embedded({ type: 'bookmarkEnd', id: '1' } as never);
  const document = wordDocument([heading('One'), paragraph([start, run('old'), end, ...field('PAGE')], { pageBreakBefore: true }),
    paragraph('Two', { style: 'Heading1' }), paragraph([...field('PAGE'), run('/'), ...field('PAGEREF before')])], {
    section: { pageNumbers: { chapterStyle: 1 } },
    styles: { Heading1: { type: 'paragraph', name: 'heading 1', paragraph: { list: { id: '1', level: 0 } } } },
    listDefinitions: { d: { levels: [{ start: 1, format: 'decimal', text: '%1.' }] } }, lists: { 1: { definition: 'd' } },
  });
  expect(plainText(updateFields(document, { paginate: paginate(fixedFonts()) }).document.body)).toBe('One\nold1-2\nTwo\n2-2/1-2');
});
