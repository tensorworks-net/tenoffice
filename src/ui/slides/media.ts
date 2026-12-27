// Films and sounds: what is seen of them until they are played is made here, for a file says only what is in them.
import { pictureFrom } from '../../core/drawing/edit/media.ts';
import type { Media } from '../../core/document/document.ts';
import { insertMedia } from '../../slides/edit/drawings.ts';
import { isDrawn } from '../../slides/input/selection.ts';
import { chooseFile } from '../drawing/controls.ts';
import type { SlidesUi } from './ui.ts';

const LONGEST = 1280, PATIENCE = 6000;     // pixels of the picture, and milliseconds that a browser may take to open a film

const once = (element: HTMLElement, event: string): Promise<void> => new Promise((done, fail) => {
  element.addEventListener(event, () => { done(); }, { once: true });
  element.addEventListener('error', () => { fail(new Error('This browser cannot play the file')); }, { once: true });
  setTimeout(() => { fail(new Error('The file takes too long to open')); }, PATIENCE);
});

const drawn = async (width: number, height: number, draw: (context: CanvasRenderingContext2D) => void, type: 'image/jpeg' | 'image/png'): Promise<Media> => {
  const canvas = Object.assign(document.createElement('canvas'), { width, height });
  draw(canvas.getContext('2d')!);
  const blob = await new Promise<Blob | null>((done) => { canvas.toBlob(done, type, 0.85); });
  if (!blob) throw new Error('No picture could be made of the film');
  return pictureFrom(new Uint8Array(await blob.arrayBuffer()), type, type === 'image/png' ? 'sound.png' : 'film.jpg');
};

async function frameOf(file: File): Promise<Media> {
  const film = document.createElement('video'), url = URL.createObjectURL(file);
  try {
    Object.assign(film, { muted: true, playsInline: true, preload: 'auto', src: url });
    await once(film, 'loadeddata');
    film.currentTime = Math.min(1, film.duration / 10 || 0); // the first picture is often black
    await once(film, 'seeked');
    const scale = Math.min(1, LONGEST / Math.max(film.videoWidth, film.videoHeight, 1)), width = Math.max(1, Math.round(film.videoWidth * scale)), height = Math.max(1, Math.round(film.videoHeight * scale));
    return await drawn(width, height, (context) => { context.drawImage(film, 0, 0, width, height); }, 'image/jpeg');
  } finally {
    film.removeAttribute('src');
    film.load();
    URL.revokeObjectURL(url);
  }
}

const speaker = (): Promise<Media> => drawn(128, 128, (context) => {
  context.scale(128 / 24, 128 / 24);
  context.fillStyle = context.strokeStyle = '#5f6673';
  context.fill(new Path2D('M3 9.2v5.6h3.6L12 19.4V4.6L6.6 9.2z'));
  Object.assign(context, { lineWidth: 1.8, lineCap: 'round' });
  context.stroke(new Path2D('M15.2 8.6a4.8 4.8 0 0 1 0 6.8M18 5.8a8.8 8.8 0 0 1 0 12.4'));
}, 'image/png');

export async function chooseMedia(ui: SlidesUi): Promise<void> {
  const file = await chooseFile('video/*,audio/*');
  if (!file) return;
  try {
    const isSound = file.type.startsWith('audio/'), poster = await (isSound ? speaker() : frameOf(file)), media: Media = { type: file.type || 'video/mp4', data: new Uint8Array(await file.arrayBuffer()), name: file.name }, { list } = ui;
    ui.input.run((document, selection) => insertMedia(document, list, media, poster, { description: file.name.replace(/\.[^.]+$/, '') }), undefined);
    if (!isDrawn(ui.selection)) ui.input.focus();
  } catch (error) { ui.kit.say(error instanceof Error ? error.message : 'The file could not be opened'); }
}
