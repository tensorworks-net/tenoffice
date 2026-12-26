// PowerPoint's transitions in depth, one after another. `node passages.ts` writes passages.pptx.
import { readFile, writeFile } from 'node:fs/promises';
import { createPresentation, font, paragraph, picture, pictureFrom, run, textBox, write, type Transition } from '@tensorworks-net/tenoffice/slides';

const PASSAGES: readonly (readonly [words: string, transition: Transition])[] = [
  ['Watch this', { type: 'fade', duration: 0.5 }], ['Origami', { type: 'origami', duration: 1.8 }], ['Cube', { type: 'prism', options: { dir: 'l' }, duration: 1.2 }], ['Fracture', { type: 'fracture', duration: 1.8 }],
  ['Page curl', { type: 'pageCurlDouble', duration: 1.3 }], ['Vortex', { type: 'vortex', options: { dir: 'r' }, duration: 2.6 }], ['Curtains', { type: 'curtains', duration: 2.6 }], ['Honeycomb', { type: 'honeycomb', duration: 2.6 }],
  ['Crush', { type: 'crush', duration: 1.6 }], ['Airplane', { type: 'airplane', duration: 1.8 }],
];
const pictures = await Promise.all(['harbor', 'dunes', 'woods', 'snow', 'night'].map(async (name) => pictureFrom(await readFile(new URL(`../pictures/${name}.jpg`, import.meta.url)))));

export const passages = createPresentation({
  slides: PASSAGES.map(([words, transition], i) => ({
    layout: 'Blank',
    content: [
      picture(pictures[i % pictures.length]!, { description: words, frame: { x: 0, y: 0, width: 960, height: 540 }, crop: true }),
      textBox({ x: 40, y: 210, width: 880, height: 120 }, paragraph(run(words, {
        font: font('Montserrat Black'), size: 84, color: { rgb: 'FFFFFF' }, effects: { outerShadow: { color: { rgb: '000000', changes: [['alpha', 0.5]] }, blur: 18, distance: 4, direction: 90 } },
      }), { align: 'center' })),
    ],
    transition: { ...transition, after: i === PASSAGES.length - 1 ? 1.2 : 0.45 },
  })),
  properties: { title: 'Passages' },
});

if (import.meta.main) await writeFile('passages.pptx', await write(passages));
