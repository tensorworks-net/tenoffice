// One page of a document as a picture: the reference, ours, and one over the other.
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { createCanvas, ImageData } from '@napi-rs/canvas';
import { readDocument } from '../documents.ts';
import { describe, layOut, ourPicture } from './measure.ts';
import { overlay, type Pixels } from './pictures.ts';
import type { Task } from './pool.ts';
import { hasReference, readReference, referencePicture } from './reference.ts';

const GAP = 8;

// Writes the picture, and says where it is or what went wrong.
export async function show({ file, page, output, height }: Task & { type: 'show' }): Promise<string> {
  const known = file.sha256 !== undefined && hasReference(file.sha256);
  const theirs = known ? await referencePicture(file.sha256!, page) : undefined;
  const dpi = known ? (await readReference(file.sha256!)).meta.dpi : 96;
  let ours: Pixels | undefined, trouble = '';
  try {
    const opened = await readDocument(file);
    const pages = await layOut(opened, page + 1);
    if (pages[page]) ours = await ourPicture(opened, pages[page], dpi ?? 96);
    else trouble = `we have only ${pages.length} pages`;
  } catch (error) {
    trouble = describe(error);
  }
  const pictures = [theirs, ours, theirs && ours && overlay(ours, theirs)].filter((picture) => picture !== undefined);
  if (!pictures.length) return trouble || 'neither we nor the reference have this page';
  await mkdir(dirname(output), { recursive: true });
  await writeFile(output, sideBySide(pictures, height));
  return `${output}${trouble && `\n${trouble}`}${known ? '' : '\nThere is no reference to compare with'}`;
}

function sideBySide(pictures: readonly Pixels[], height: number): Buffer {
  const scale = Math.min(1, height / Math.max(...pictures.map((picture) => picture.height)));
  const width = pictures.reduce((sum, picture) => sum + Math.round(picture.width * scale) + GAP, GAP);
  const sheet = createCanvas(width, Math.round(Math.max(...pictures.map((picture) => picture.height)) * scale) + 2 * GAP);
  const context = sheet.getContext('2d');
  context.fillStyle = '#888';
  context.fillRect(0, 0, sheet.width, sheet.height);
  context.imageSmoothingQuality = 'high';
  let x = GAP;
  for (const { width, height, data } of pictures) {
    const picture = createCanvas(width, height);
    picture.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(data), width, height), 0, 0);
    context.drawImage(picture, x, GAP, Math.round(width * scale), Math.round(height * scale));
    x += Math.round(width * scale) + GAP;
  }
  return sheet.toBuffer('image/png');
}
