// A race of bars: one slide for each hour, made in a loop, on which every bar has its own length and place. The numbers are
// made up. `node race.ts` writes race.pptx.
import { writeFile } from 'node:fs/promises';
import { createPresentation, font, paragraph, run, shape, textBox, write } from '@tensorworks-net/tenoffice/slides';

const DRINKS = [
  { name: 'Espresso', color: 'FF5D5D', pace: [34, 30, 14, 8, 9, 14, 8, 5, 4] }, { name: 'Flat white', color: 'FFB02E', pace: [18, 26, 24, 20, 12, 10, 14, 12, 6] },
  { name: 'Cappuccino', color: 'FFE14D', pace: [28, 24, 16, 10, 4, 3, 2, 2, 1] }, { name: 'Iced latte', color: '3DDC97', pace: [2, 6, 14, 26, 38, 40, 34, 26, 18] },
  { name: 'Matcha', color: '8AE234', pace: [6, 8, 14, 22, 20, 26, 30, 28, 20] }, { name: 'Chai', color: 'B983FF', pace: [8, 9, 10, 9, 10, 14, 20, 26, 30] },
  { name: 'Lemonade', color: '4CC9F0', pace: [0, 1, 6, 18, 34, 38, 28, 14, 8] },
];
const WHITE = { rgb: 'FFFFFF' }, HEAVY = font('Montserrat Black'), NAMES = font('Montserrat SemiBold'), LEFT = 180, LONGEST = 660, ROW = 54, TOP = 128;

export const race = createPresentation({
  slides: DRINKS[0]!.pace.map((_, hour) => {
    const totals = DRINKS.map(({ pace }) => pace.slice(0, hour + 1).reduce((sum, cups) => sum + cups, 0)), most = Math.max(...totals), order = [...totals.keys()].sort((a, b) => totals[b]! - totals[a]! || a - b);
    return {
      layout: 'Blank', background: '12141C',
      content: [
        textBox({ x: 40, y: 30, width: 600, height: 60 }, paragraph(run('Cups sold today', { font: HEAVY, size: 34, color: WHITE })), { name: '!!title' }),
        textBox({ x: 40, y: 78, width: 600, height: 26 }, paragraph(run('Example numbers', { font: font('Montserrat'), size: 13, color: { rgb: '8A90A6' } })), { name: '!!note' }),
        textBox({ x: 660, y: 400, width: 260, height: 100 }, paragraph(run(`${8 + hour}:00`, { font: HEAVY, size: 66, color: { rgb: '4A5068' } }), { align: 'right' }), { name: '!!clock' }),
        ...DRINKS.flatMap(({ name, color }, i) => {
          const y = TOP + order.indexOf(i) * ROW, width = Math.max(6, totals[i]! / most * LONGEST);
          return [
            shape('roundRect', { x: LEFT, y, width, height: 40 }, { name: `!!bar ${name}`, geometry: { preset: 'roundRect', adjust: { adj: 18000 } }, fill: { type: 'solid', color: { rgb: color } }, line: { fill: { type: 'none' } } }),
            textBox({ x: 20, y: y + 5, width: 150, height: 30 }, paragraph(run(name, { font: NAMES, size: 16, color: WHITE }), { align: 'right' }), { name: `!!name ${name}` }),
            textBox({ x: LEFT + width + 4, y: y + 4, width: 90, height: 30 }, paragraph(run(String(totals[i]), { font: HEAVY, size: 18, color: { rgb: color } })), { name: `!!cups ${name}` }),
          ];
        }),
      ],
      transition: hour ? { type: 'morph', duration: 0.95, after: hour === 8 ? 2 : 0 } : { type: 'fade', duration: 0.5, after: 0.5 },
    };
  }),
  properties: { title: 'Race' },
});

if (import.meta.main) await writeFile('race.pptx', await write(race));
