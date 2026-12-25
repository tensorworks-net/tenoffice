// A pitch: ten slides in Office's own design, from a title to a closing one. `node examples/slides/pitch.ts` writes pitch.pptx
// here.
import { readFile, writeFile } from 'node:fs/promises';
import { EFFECTS } from '@tensorworks-net/tenoffice/slides/edit/effects';
import { animate, bullets, cell, chart, createPresentation, line, link, paragraph, picture, pictureFrom, run, shape, solidFill, table, textBox, write } from '@tensorworks-net/tenoffice/slides';

const photo = pictureFrom(await readFile(new URL('pictures/harbor.jpg', import.meta.url)));

const step = (index: number, name: string, what: string) => {
  const x = 66 + index * 285;
  return [
    shape('roundRect', { x, y: 190, width: 258, height: 72 }, { text: paragraph(run(name, { size: 24, bold: true })), fill: solidFill({ theme: 'accent1' }) }),
    textBox({ x, y: 274, width: 258, height: 120 }, paragraph(what, { align: 'center' })),
    ...(index ? [line([x - 25, 226], [x - 3, 226], { arrow: 'end' })] : []),
  ];
};

export const pitch = createPresentation({
  slides: [
    { layout: 'Title Slide', title: 'The Harbor Bench', content: 'Lindqvist & Daughters\nSpring 2027', notes: 'Start with the photo of the old station. Wait until everyone sits.' },
    {
      title: 'Nobody likes the seat they wait on',
      content: animate(bullets([
        'Stations, clinics and ferries are being rebuilt all over the coast',
        'What they buy is made of steel and lasts nine years',
        ['Two of three people ', run('stand', { italic: true }), ' rather than sit on it'],
      ]), { effect: EFFECTS.entrance.fade, pieces: { by: 'paragraph' } }),
      notes: 'The figure is from our own count at the ferry terminal, 412 people in a week.',
    },
    {
      layout: 'Two Content', title: 'A bench that is worth the wait',
      content: [
        [paragraph(run('For those who sit', { bold: true })), ...bullets(['Ash, bent over steam', 'Warm in winter', 'Room for a bag between two'])],
        [paragraph(run('For those who buy', { bold: true })), ...bullets(['Forty years, not nine', 'Every part can be replaced', 'Bolted down in ten minutes'])],
      ],
    },
    { layout: 'Picture with Caption', title: 'First in Gothenburg', content: [picture(photo, { description: 'Boats in the harbor at dusk' }), 'Twelve benches stand at the ferry terminal since June. None has been repaired yet.'] },
    { title: 'How it is made', content: [step(0, 'Bend', 'One piece of ash, forty minutes in the steam box'), step(1, 'Join', 'Four bolts and no glue, so that it comes apart again'), step(2, 'Oil', 'Three coats, by hand, a day apart')].flat() },
    { title: 'Orders grow with every terminal', content: chart('column', [['', 'Benches'], ['Q3 2026', 12], ['Q4 2026', 38], ['Q1 2027', 74], ['Q2 2027', 120]], { labels: true }), notes: 'Q2 is signed, not delivered.' },
    {
      title: 'What it costs over forty years',
      content: table([
        ['', 'Steel bench', 'Harbor Bench'],
        ['Price', '$480', '$1,250'],
        ['Replaced', '4 times', 'never'],
        ['Repairs', '$60 a year', '$15 a year'],
        [cell(paragraph(run('In all', { bold: true }))), '$4,800', '$1,850'],
      ], { headerRows: 1, columns: [2, { width: 1, align: 'end' }, { width: 1, align: 'end' }] }),
    },
    { layout: 'Section Header', title: '“I missed my ferry, and did not mind.”', content: 'A passenger in Gothenburg, August 2026' },
    { title: 'What we ask for', content: bullets(['$400,000 for a second workshop', 'Two people who know how to sell to cities', 'Your list of everyone who runs a harbor']) },
    { layout: 'Title Slide', title: 'Please, have a seat', content: [paragraph('anna@example.com'), paragraph(link('example.com/bench', 'https://example.com/bench'))] },
  ],
  slideNumber: true, hideTitleFooters: true,
  properties: { title: 'The Harbor Bench', author: 'Lindqvist & Daughters' },
});

if (import.meta.main) await writeFile('pitch.pptx', await write(pitch));
