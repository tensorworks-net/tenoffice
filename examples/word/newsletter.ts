// A newsletter: a heading across the page, then text in two columns of the same height, in styles of its own. `node examples/word/newsletter.ts`
// writes newsletter.docx here.
import { writeFile } from 'node:fs/promises';
import { bullets, createDocument, font, heading, LETTER, link, paragraph, run, section, wordStyles, write } from '@tensorworks-net/tenoffice/word';

const rust = { rgb: 'A63D1E' }, line = { style: 'single', width: 1.5, color: rust, space: 4 };

export const newsletter = createDocument([
  section([
    paragraph('The Shavings', { style: 'Title' }),
    paragraph('News from the workshop\tNo. 14 · Spring 2027', { style: 'Issue' }),
  ], LETTER),
  section([
    heading(1, 'The bench is here'),
    'You asked, we sawed. After a winter of drawings and four prototypes, one of which is now a very good shelf, the bench is ready. It seats three, or two and a dog.',
    'The legs are the same as those of our chairs, so it goes with what you have. The back is a single piece of ash, bent over steam, and it takes two people to do it.',
    paragraph('“It took four tries to find out that the first one was right.”', { style: 'Quote' }),
    'It comes in oak and ash, and from June in a version for outdoors that is oiled instead of varnished.',
    heading(1, 'A third weaver'),
    'Since January Mira Holm sits at the window. She learned to weave seats from her grandfather, and in her first month she found a faster way to turn a corner, which the other two have since adopted without saying so.',
    heading(1, 'Dates'),
    bullets([
      [run('April 9', { bold: true }), ': open workshop, with coffee'],
      [run('May 21', { bold: true }), ': weaving course, two places left'],
      [run('June 5', { bold: true }), ': the outdoor bench goes on sale'],
    ]),
    heading(1, 'How to oil a table'),
    'Wipe it clean and let it dry overnight. Put on little oil with a cloth, along the grain, wait for twenty minutes and take off what the wood has not taken in. Do it again a day later, and then not for a year.',
    paragraph(['More of this is at ', link('example.com/care', 'https://example.com/care'), '.']),
  ], { ...LETTER, start: 'continuous', columns: { count: 2, gap: 24, separator: true } }),
  paragraph('Lindqvist & Daughters\tHarbor Street 12, Gothenburg', { style: 'Issue', spaceBefore: 12 }),
], {
  section: { ...LETTER, start: 'continuous' },
  styles: wordStyles({
    Normal: { character: { font: font('Georgia'), size: 10.5 }, paragraph: { spaceAfter: 6, lineSpacing: { multiple: 1.1 } } },
    Title: { character: { font: font('Georgia'), size: 44, bold: true, color: rust }, paragraph: { align: 'center' } },
    Heading1: { character: { font: font('Georgia'), size: 15, bold: true, color: rust }, paragraph: { spaceBefore: 12 } },
    Issue: { character: { italic: true }, paragraph: { borderTop: line, borderBottom: line, spaceAfter: 12, tabs: [{ at: 468, align: 'end' }] } },
  }),
  properties: { title: 'The Shavings, No. 14' },
});

if (import.meta.main) await writeFile('newsletter.docx', await write(newsletter));
