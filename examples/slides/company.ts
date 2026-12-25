// A company's own design: its colors and fonts, a logo on the master, layouts that look different. Whoever has a template
// takes that instead: createPresentation({ ...(await read(template)), slides }). `node examples/slides/company.ts` writes
// company.pptx here.
import { readFile, writeFile } from 'node:fs/promises';
import {
  bullets, chart, createPresentation, createTheme, paragraph, picture, pictureFrom, run, shape, solidFill, table, write, type Design, type NewSlide,
} from '@tensorworks-net/tenoffice/slides';

const file = async (name: string) => pictureFrom(await readFile(new URL(`pictures/${name}`, import.meta.url)));
const [logo, white, woods] = await Promise.all(['logo.png', 'logo-white.png', 'woods.jpg'].map(file));

export const theme = createTheme({
  name: 'Lindqvist & Daughters', headings: 'Georgia', text: 'Verdana',
  colors: { dk1: '2B2320', dk2: '4A1F12', lt2: 'F6EFE6', accent1: 'A63D1E', accent2: 'D9A441', accent3: '5E7153', accent4: '8A6E5A', accent5: '34596B', accent6: 'C97B5A', hlink: 'A63D1E' },
});

export const design: Design = {
  title: { frame: { x: 54, y: 36, width: 760, height: 72 }, anchor: 'bottom', character: { size: 32, color: { theme: 'tx2' } } },
  body: { frame: { x: 54, y: 132, width: 852, height: 340 }, paragraph: { bullet: { type: 'character', text: '–', color: { theme: 'accent1' } } }, levels: [22, 18, 16, 14].map((size) => ({ character: { size } })) },
  drawings: [
    picture(logo!, { frame: { x: 858, y: 36, width: 48 }, name: 'Logo', description: 'Lindqvist & Daughters' }),
    shape('rect', { x: 0, y: 532, width: 960, height: 8 }, { name: 'Edge', fill: solidFill({ theme: 'accent1' }), line: { fill: { type: 'none' } } }),
  ],
  layouts: {
    'Title Slide': {
      background: { theme: 'dk2' }, dark: true, showMasterShapes: false,
      drawings: [picture(white!, { frame: { x: 54, y: 54, width: 84 }, name: 'Logo', description: 'Lindqvist & Daughters' })],
      title: { frame: { x: 54, y: 190, width: 780, height: 150 }, paragraph: { align: 'left' }, character: { size: 54, color: { theme: 'tx1' } } },
      body: { frame: { x: 54, y: 352, width: 780, height: 90 }, paragraph: { align: 'left' }, character: { size: 20, color: { theme: 'accent2' } } },
    },
    'Section Header': {
      background: { theme: 'lt2' },
      title: { frame: { x: 54, y: 150, width: 760, height: 130 }, character: { size: 44, color: { theme: 'accent1' } } },
      body: { frame: { x: 54, y: 292, width: 760, height: 80 }, character: { size: 18 } },
    },
  },
};

const slides: readonly NewSlide[] = [
  { layout: 'Title Slide', title: 'Chairs for people who stay', content: 'What we make, and for whom' },
  { layout: 'Section Header', title: 'What we make', content: 'Three things, and all of them from ash and oak' },
  { title: 'We bend wood instead of cutting it', content: bullets(['A curve that has grown together holds longer than one that was sawn', 'Nothing is glued that can be bolted', 'What breaks is one part, and we have it']) },
  {
    title: 'Two woods, one frame',
    content: [
      [paragraph(run('Ash', { bold: true, color: { theme: 'accent1' } })), ...bullets(['Light, and lively under the grain', 'For seats and backs'])],
      [paragraph(run('Oak', { bold: true, color: { theme: 'accent1' } })), ...bullets(['Darker every year', 'For legs, and for outdoors'])],
    ],
  },
  { title: 'What leaves the workshop', content: chart('bar', [['', '2025', '2026'], ['Repairs', 184, 191], ['Tables', 318, 331], ['Chairs', 512, 583]], { labels: true }) },
  {
    title: 'What it costs',
    content: table([['Chair', 'Ash', 'Oak'], ['Without arms', '$310', '$340'], ['With arms', '$390', '$430'], ['For outdoors', 'not made', '$460']], {
      headerRows: 1, rowHeight: 44, anchor: 'center', columns: [2, { width: 1, align: 'end' }, { width: 1, align: 'end' }],
    }),
  },
  { background: woods!, layout: 'Title Slide', title: 'Come and see', content: 'Harbor Street 12, Gothenburg' },
];

export const company = createPresentation({ theme, design, slides, footer: 'Lindqvist & Daughters', slideNumber: true, hideTitleFooters: true, properties: { title: 'Chairs for people who stay' } });

if (import.meta.main) await writeFile('company.pptx', await write(company));
