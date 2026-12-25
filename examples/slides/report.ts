// A quarterly report from figures: charts, tables, and contents that lead to its parts. `node examples/slides/report.ts`
// writes report.pptx here.
import { writeFile } from 'node:fs/promises';
import { bullets, chart, createPresentation, link, paragraph, run, table, textBox, write, type NewSlide } from '@tensorworks-net/tenoffice/slides';

const QUARTERS = ['Q1', 'Q2', 'Q3', 'Q4'];
const REGIONS = [
  { name: 'Sweden', sales: [121, 148, 139, 212], before: [118, 139, 131, 176] },
  { name: 'Denmark', sales: [48, 63, 60, 97], before: [51, 58, 55, 80] },
  { name: 'Germany', sales: [41, 49, 46, 81], before: [22, 31, 34, 49] },
];
const PRODUCTS = [['Chairs', 583], ['Tables', 331], ['Repairs', 191]] as const;

const sum = (values: readonly number[]) => values.reduce((all, value) => all + value, 0);
const { format: thousands } = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
const { format: percent } = new Intl.NumberFormat('en-US', { style: 'percent', signDisplay: 'exceptZero' });
const inAll = (which: 'sales' | 'before') => QUARTERS.map((_, i) => sum(REGIONS.map((region) => region[which][i]!)));
const all = { name: 'In all', sales: inAll('sales'), before: inAll('before') };

const figure = (index: number, value: string, what: string) => textBox({ x: 66 + index * 285, y: 190, width: 258, height: 130 }, [
  paragraph(run(value, { size: 54, bold: true, color: { theme: 'accent1' } })),
  paragraph(run(what, { color: { theme: 'tx1', changes: [['tint', 0.75]] } })),
]);

const parts: readonly (NewSlide & { readonly name: string; readonly section: string })[] = [
  {
    name: 'quarter', section: 'The quarter', title: 'The best quarter so far',
    content: [
      figure(0, thousands(all.sales[3]! * 1000), 'sold from October to December'), figure(1, percent(all.sales[3]! / all.before[3]! - 1), 'more than a year before'), figure(2, '94%', 'delivered on the day that was promised'),
      textBox({ x: 66, y: 380, width: 828, height: 60 }, 'December alone brought more than the whole third quarter of 2025.'),
    ],
    notes: 'Deliveries: 412 of 438. The late ones were all in the week of the storm.',
  },
  {
    name: 'regions', section: 'Regions', title: 'Germany has doubled in two years',
    content: [
      chart('columnStacked', [['', ...QUARTERS], ...REGIONS.map(({ name, sales }) => [name, ...sales])], { byRow: true, title: 'Sales in 2026, thousands', number: '#,##0' }),
      bullets(['Two new dealers in Hamburg since May', 'Denmark is back after a weak start', 'Sweden still brings more than half']),
    ],
  },
  {
    name: 'products', section: 'Products', title: 'Chairs bring half of it',
    content: [
      chart('doughnut', [['', 'Sales'], ...PRODUCTS], { labels: { showPercent: true, font: { size: 14, bold: true, color: { theme: 'bg1' } } } }),
      bullets(['Tables sell with chairs: seven of ten go together', 'Repairs keep two people busy all year']),
    ],
  },
];

export const report = createPresentation({
  slides: [
    { layout: 'Title Slide', title: 'Fourth quarter of 2026', content: 'For the board, January 28, 2027' },
    { title: 'What there is to see', content: bullets(parts.map(({ name, section }) => link(section, `#${name}`))) },
    ...parts,
    {
      title: 'Every region, every quarter',
      content: table([
        ['Thousands of dollars', ...QUARTERS, 'Year', 'Change'],
        ...[...REGIONS, all].map(({ name, sales, before }) => [name, ...sales.map(String), String(sum(sales)), percent(sum(sales) / sum(before) - 1)]),
      ], {
        headerRows: 1, parts: { lastRow: true }, style: 'Light Style 1 - Accent 1', character: { size: 16 }, rowHeight: 44, anchor: 'center',
        columns: [3, ...Array(6).fill({ width: 1.4, align: 'end' })],
      }),
    },
    { title: 'Orders say that it goes on', content: chart('lineMarkers', [['', 'Orders', 'Delivered'], ['Aug', 88, 84], ['Sep', 97, 90], ['Oct', 131, 118], ['Nov', 158, 139], ['Dec', 171, 164], ['Jan', 149, null]]) },
  ],
  date: 'January 28, 2027', footer: 'Lindqvist & Daughters', slideNumber: true, hideTitleFooters: true,
  properties: { title: 'Fourth quarter of 2026', author: 'Lindqvist & Daughters' },
});

if (import.meta.main) await writeFile('report.pptx', await write(report));
