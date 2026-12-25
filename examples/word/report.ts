// A report: a title page, contents, headings, a picture with a caption, notes, and page numbers. `node examples/word/report.ts`
// writes report.docx here.
import { readFile, writeFile } from 'node:fs/promises';
import {
  bibliography, bullets, caption, citation, contents, createDocument, field, footnote, heading, LETTER, numbers, PAGE_BREAK, paragraph, picture, pictureFrom, pictureSize, run, table, updateFields, write,
  type UpdateOptions,
} from '@tensorworks-net/tenoffice/word';

const chart = pictureFrom(await readFile(new URL('sales.png', import.meta.url)));

const draft = createDocument([
  paragraph('The Workshop in 2026', { style: 'Title', spaceBefore: 180 }),
  paragraph('Annual report of Lindqvist & Daughters', { style: 'Subtitle' }),
  paragraph(PAGE_BREAK),
  contents({ levels: 2 }),

  heading(1, 'Summary', { pageBreakBefore: true }),
  paragraph([
    'Sales rose by ', run('nine percent', { bold: true }), footnote('Without the pop-up shop in Malmö, which was open from May to August only.'),
    ' and the workshop made more chairs than ever before. As ', field('REF Sales \\h', 'Figure 1'), ' shows, most of it came in the last quarter.',
  ]),
  'Three things made the difference:',
  bullets(['a second steam box, so that two frames can be bent at a time', 'the new catalog, which went to 4,000 homes', 'fewer returns, for the crates are better']),

  heading(1, 'Sales'),
  heading(2, 'By quarter'),
  'The year began slowly and ended with the best December so far.',
  paragraph(picture('chart', { ...pictureSize(chart, { width: 380 }), description: 'Sales by quarter: 210, 260, 245 and 390 thousand dollars' }), { align: 'center', keepWithNext: true }),
  caption('Figure', 'Sales by quarter, in thousands of dollars', 'Sales'),
  heading(2, 'By product'),
  table([
    ['Product', '2025', '2026', 'Change'],
    ['Chairs', '512', '583', '+14%'],
    ['Tables', '318', '331', '+4%'],
    ['Repairs', '184', '191', '+4%'],
  ], { style: 'PlainTable2', headerRows: 1, columns: [180, ...Array(3).fill({ width: 90, align: 'end' })] }),
  paragraph(['Repairs are steady', footnote('Counted by the day they were paid.'), ' and keep two people busy all year.'], { spaceBefore: 12 }),

  heading(1, 'Next year'),
  'In the order in which we want to do it:',
  numbers(['Move the varnishing into the old boathouse.', 'Train a third weaver.', 'Offer the bench that visitors keep asking for.']),
  paragraph(['The boathouse has the even climate that varnish needs ', citation({ tag: 'Hoadley', pages: '231-240' }), ', and demand for benches is expected to grow ', citation('Trade'), '.'], { spaceBefore: 12 }),
  bibliography(),
], {
  section: { ...LETTER, firstPageDiffers: true },
  footer: paragraph(['Page ', field('PAGE'), ' of ', field('NUMPAGES')], { align: 'center' }),
  media: { chart },
  bibliography: {
    style: 'APA',
    sources: [
      { tag: 'Hoadley', type: 'Book', people: { author: [{ last: 'Hoadley', first: 'Bruce' }] }, title: 'Understanding Wood', year: '2000', city: 'Newtown', publisher: 'Taunton Press' },
      { tag: 'Trade', type: 'Report', people: { author: 'Furniture Makers of the Coast' }, title: 'The Market for Garden Furniture', year: '2026' },
    ],
  },
  properties: { title: 'The Workshop in 2026', author: 'Lindqvist & Daughters' },
});

// Numbers the caption, writes the citations and lists the headings. Their pages are known to whoever has laid the document out,
// `report({ paginate: paginate(fonts) })` with that of word/layout; otherwise Word finds them when it opens the file.
export const report = (options?: UpdateOptions) => updateFields(draft, options).document;

if (import.meta.main) await writeFile('report.docx', await write(report()));
