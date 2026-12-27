// One page of a document as a picture: the reference, ours, and one over the other.
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { createCanvas, ImageData } from '@napi-rs/canvas';
import { readDocument } from '../documents.ts';
import { describe } from './measure.ts';
import { layOut, pdfOf, picturesOf, rasterized } from './ours.ts';
import { overlay, type Pixels } from './pictures.ts';
import type { Task } from './pool.ts';
import { against, hasReference, readReference, referenceName, referencePicture } from './reference.ts';

const GAP = 8, CAPTION = 18;

// Writes the picture, and says where it is or what went wrong.
export async function show({ file, page, output, height }: Task & { type: 'show' }): Promise<string> {
  const known = file.sha256 !== undefined && hasReference(file.sha256);
  const theirs = known ? await referencePicture(file.sha256!, page) : undefined;
  const { dpi = 96, rendered } = known ? (await readReference(file.sha256!)).meta : {};
  let ours: Pixels | undefined, trouble = '';
  try {
    const opened = await readDocument(file);
    const pages = await layOut(opened, page + 1, { now: rendered ? new Date(rendered) : undefined,
      fileName: referenceName(file.sha256, opened.format), likeLibreOffice: known });
    if (pages[page]) [ours] = await rasterized(pdfOf([pages[page]], await picturesOf(opened, [pages[page]])), dpi);
    else trouble = `we have only ${pages.length} pages`;
  } catch (error) {
    trouble = describe(error);
  }
  const whose = { word: 'Word', office: 'Office', '': 'LibreOffice' }[against() ?? ''];
  const pictures = Object.entries({
    [whose]: theirs, 'ours': ours, [`blue: only in ${whose}’s, orange: only in ours`]: theirs && ours && overlay(ours, theirs),
  }).flatMap(([caption, picture]) => (picture ? [{ caption, picture }] : []));
  if (!pictures.length) return trouble || 'neither we nor the reference have this page';
  await mkdir(dirname(output), { recursive: true });
  await writeFile(output, sideBySide(pictures, height));
  return `${output}${trouble && `\n${trouble}`}${known ? '' : '\nThere is no reference to compare with'}`;
}

export function sideBySide(pictures: readonly { readonly caption: string; readonly picture: Pixels }[], height: number): Buffer {
  const tallest = Math.max(...pictures.map(({ picture }) => picture.height)), scale = Math.min(1, height / tallest);
  const width = pictures.reduce((sum, { picture }) => sum + Math.round(picture.width * scale) + GAP, GAP);
  const sheet = createCanvas(width, Math.round(tallest * scale) + CAPTION + GAP);
  const context = sheet.getContext('2d');
  context.fillStyle = '#888';
  context.fillRect(0, 0, sheet.width, sheet.height);
  context.imageSmoothingQuality = 'high';
  context.fillStyle = '#fff';
  context.font = '12px "Liberation Sans"';
  let x = GAP;
  for (const { caption, picture: { width, height, data } } of pictures) {
    context.fillText(caption, x, CAPTION - 5, Math.round(width * scale));
    const picture = createCanvas(width, height);
    picture.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(data), width, height), 0, 0);
    context.drawImage(picture, x, CAPTION, Math.round(width * scale), Math.round(height * scale));
    x += Math.round(width * scale) + GAP;
  }
  return sheet.toBuffer('image/png');
}
