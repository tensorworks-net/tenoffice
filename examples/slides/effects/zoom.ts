// The endless zoom: each picture is in the middle of the one before, seven times smaller. On the next slide all are seven times
// larger, and morph does the rest. `node zoom.ts` writes zoom.pptx.
import { readFile, writeFile } from 'node:fs/promises';
import { createPresentation, font, paragraph, picture, pictureFrom, run, textBox, write } from '@tensorworks-net/tenoffice/slides';

const STEPS = [
  { file: 'harbor', words: 'Look closer' }, { file: 'woods', words: 'And closer' }, { file: 'snow', words: 'There is always' },
  { file: 'dunes', words: 'another world' }, { file: 'night', words: 'inside' },
];
const RATIO = 7, WIDTH = 960, HEIGHT = 640; // of the first, which is a little higher than the slide
const pictures = await Promise.all(STEPS.map(async ({ file }) => pictureFrom(await readFile(new URL(`../pictures/${file}.jpg`, import.meta.url)))));

export const zoom = createPresentation({
  slides: STEPS.map(({ words }, at) => ({
    layout: 'Blank', background: '000000',
    content: [
      ...pictures.flatMap((file, i) => {
        const size = RATIO ** (at - i);
        if (size > RATIO || size < RATIO ** -3) return [];
        return picture(file, {
          name: `!!${STEPS[i]!.file}`, description: STEPS[i]!.file, frame: { x: (WIDTH - WIDTH * size) / 2, y: 270 - HEIGHT * size / 2, width: WIDTH * size, height: HEIGHT * size },
          ...(i > 0 && { geometry: { preset: 'ellipse' }, line: { fill: { type: 'solid', color: { rgb: 'FFFFFF' } }, width: 3 } }),
        });
      }),
      textBox({ x: 60, y: 400, width: 840, height: 90 }, paragraph(run(words, {
        font: font('Montserrat Black'), size: 60, color: { rgb: 'FFFFFF' }, effects: { outerShadow: { color: { rgb: '000000', changes: [['alpha', 0.55]] }, blur: 14, distance: 3, direction: 90 } },
      }), { align: 'center' }), { name: `words ${at}` }),
    ],
    transition: at ? { type: 'morph', duration: 1.8, after: 0.5 } : { type: 'fade', duration: 0.6, after: 1 },
  })),
  properties: { title: 'Zoom' },
});

if (import.meta.main) await writeFile('zoom.pptx', await write(zoom));
