// A photo album: a slide for each picture of a list, that goes on by itself. `node examples/slides/album.ts` writes album.pptx
// here.
import { readFile, writeFile } from 'node:fs/promises';
import { basename } from 'node:path';
import { createPresentation, paragraph, picture, pictureFrom, run, textBox, write, type NewSlide } from '@tensorworks-net/tenoffice/slides';

const PHOTOS = [
  { file: 'harbor.jpg', caption: 'The evening we arrived' },
  { file: 'dunes.jpg', caption: 'Nobody else on the beach, in July' },
  { file: 'lighthouse.jpg', caption: '214 steps, and it was closed' },
  { file: 'woods.jpg', caption: 'An hour from the sea it is all firs' },
  { file: 'snow.jpg', caption: 'Back in January, for the snow' },
  { file: 'night.jpg', caption: 'And one last night on the water' },
];
const WIDTH = 960, HEIGHT = 540, WHITE = { rgb: 'FFFFFF' };

const page = async ({ file, caption }: (typeof PHOTOS)[number]): Promise<NewSlide> => ({
  name: basename(file, '.jpg'),

  content: [
    picture(pictureFrom(await readFile(new URL(`pictures/${file}`, import.meta.url))), { frame: { x: 40, y: 24, width: WIDTH - 80, height: HEIGHT - 100 }, description: caption }),
    textBox({ x: 40, y: HEIGHT - 60, width: WIDTH - 80, height: 36 }, paragraph(run(caption, { size: 20, color: WHITE }), { align: 'center' })),
  ],
  transition: { type: 'fade', duration: 1.2, after: 5 },
});

export const album = createPresentation({
  slides: [
    { layout: 'Title Slide', title: 'Two weeks by the sea', content: 'Summer and winter', transition: { type: 'fade', after: 3 } },
    ...(await Promise.all(PHOTOS.map(page))),
  ],
  design: { background: '101418', dark: true },
  properties: { title: 'Two weeks by the sea' },
});

if (import.meta.main) await writeFile('album.pptx', await write(album));
