// Reproduce the Impress PNG tests' export sizes, sample regions and thresholds.
// Decode the embedded images as well. A missing picture over black must not pass a black-pixel check.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { paintScene, type Context } from '../../src/core/paint/canvas.ts';
import { imagesIn, loadImages } from '../../src/core/paint/images.ts';
import type { Page } from '../../src/core/paint/scene.ts';
import type { Presentation } from '../../src/slides/model.ts';
import type { Example } from './example.ts';
import { folder, qa } from './slides-qa.ts';

export async function render(doc: Presentation, page: Page, type: string | undefined, width = 100, height = 100) {
  // Only the workers assigned these cases need a canvas. Avoid initializing the
  // Office comparison's font settings before that comparison has chosen them.
  process.env.DISABLE_SYSTEM_FONTS_LOAD = '1';
  const { createCanvas, loadImage } = await import('@napi-rs/canvas');
  const { labFonts } = await import('../../tools/lab-fonts.ts');
  const fonts = labFonts({ likeOffice: true, lineMeasures: 'windows', fallbacks: [] });
  const ids = imagesIn(page.scene);
  if (type) {
    assert.equal(ids.size, 1);
    for (const id of ids) assert.equal(doc.media[id]?.type, type);
  }
  const images = await loadImages(doc.media, ids, {
    fonts, decode: async (data) => await loadImage(data) as unknown as ImageBitmap,
  });
  for (const id of ids) assert.ok(images.has(id), `Could not decode the embedded ${type} picture`);
  const context = createCanvas(width, height).getContext('2d');
  // A PNG export has a white page behind the slide unless transparency was requested.
  context.fillStyle = '#fff';
  context.fillRect(0, 0, width, height);
  context.scale(width / page.width, height / page.height);
  paintScene(context as unknown as Context, page.scene, {
    fonts, images, createCanvas: (w, h) => createCanvas(w, h) as unknown as OffscreenCanvas,
  });
  return context;
}

async function colors(doc: Presentation, page: Page, type: string | undefined, top = 1) {
  const context = await render(doc, page, type);
  const { data } = context.getImageData(1, top, 98, 99 - top);
  let black = 0, white = 0;
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] !== 255) continue;
    const sum = data[i]! + data[i + 1]! + data[i + 2]!;
    if (sum === 0) black++;
    if (sum === 765) white++;
  }
  return { black, white, total: data.length / 4 };
}

const source = (line: number) => qa + 'PNGExportTests.cxx#L' + line;
export const slidePixels: readonly Example<Presentation>[] = [
  {
    file: folder + 'odp/tdf105362.odp', issue: 'tdf#105362', source: source(407), office: true,
    title: 'The master’s SVG covers the slide interior in black',
    async check(doc, _stage, pages) {
      const { black, total } = await colors(doc, (await pages())[0]!, 'image/svg+xml');
      assert.equal(black, total);
    },
  },
  {
    file: folder + 'odp/tdf113197.odp', issue: 'tdf#113197', source: source(702), office: true,
    title: 'The WMF above the midpoint leaves the whole lower half white',
    async check(doc, _stage, pages) {
      const { white, total } = await colors(doc, (await pages())[0]!, 'image/x-wmf', 50);
      assert.equal(white, total);
    },
  },
  {
    file: folder + 'odp/tdf157652.odp', issue: 'tdf#157652', source: source(205), office: true,
    title: 'The triangle’s fully transparent orange glow leaves the white background unchanged',
    async check(doc, _stage, pages) {
      assert.ok(doc.slides[0]!.shapes.some((s) => s.type === 'shape' && s.geometry && 'preset' in s.geometry && s.geometry.preset === 'triangle'));
      const { white, total } = await colors(doc, (await pages())[0]!, undefined);
      assert.equal(white, total);
    },
  },
  {
    file: folder + 'odp/tdf157795.odp', issue: 'tdf#157795', source: source(359), office: true,
    title: 'The flipped and rotated PNG leaves the black interior intact',
    async check(doc, _stage, pages) {
      const { black, total } = await colors(doc, (await pages())[0]!, 'image/png');
      assert.equal(black, total);
    },
  },
  {
    file: folder + 'odp/tdf158743.odp', issue: 'tdf#158743', source: source(302), office: true,
    title: 'Rendering the SVG keeps its black area below 900 pixels',
    async check(doc, _stage, pages) {
      const { black } = await colors(doc, (await pages())[0]!, 'image/svg+xml');
      assert.ok(black > 0 && black < 900, `Found ${black} black pixels`);
    },
  },
  {
    file: folder + 'ppt/tdf157636.ppt', issue: 'tdf#157636', source: source(455), office: true,
    title: 'The transparent white of a legacy PowerPoint JPEG exposes the black background',
    async check(doc, _stage, pages) {
      const { black } = await colors(doc, (await pages())[0]!, 'image/jpeg');
      assert.ok(black > 6600, `Found ${black} black pixels`);
    },
  },
  {
    file: folder + 'pptx/tdf113163.pptx', issue: 'tdf#113163', source: source(605),
    title: 'The cropped EMF with white set to transparent leaves only black in view',
    async check(doc, _stage, pages) {
      const { black, total } = await colors(doc, (await pages())[0]!, 'image/x-emf');
      assert.equal(black, total);
    },
  },
  {
    file: folder + 'pptx/tdf156808.pptx', issue: 'tdf#156808', source: source(252),
    title: 'The oversized PNG covers more than 9000 pixels of the white slide in black',
    async check(doc, _stage, pages) {
      const { black } = await colors(doc, (await pages())[0]!, 'image/png');
      assert.ok(black > 9000, `Found ${black} black pixels`);
    },
  },
  {
    file: folder + 'pptx/tdf157635.pptx', issue: 'tdf#157635', source: source(555),
    title: 'The full-slide GIF shows more than 7100 black pixels',
    async check(doc, _stage, pages) {
      const { black } = await colors(doc, (await pages())[0]!, 'image/gif');
      assert.ok(black > 7100, `Found ${black} black pixels`);
    },
  },
  {
    file: folder + 'pptx/tdf157793.pptx', issue: 'tdf#157793', source: source(505),
    title: 'The visible part of the tall GIF shows more than 7800 white pixels',
    async check(doc, _stage, pages) {
      const { white } = await colors(doc, (await pages())[0]!, 'image/gif');
      assert.ok(white > 7800, `Found ${white} white pixels`);
    },
  },
];

// Only the digit tests need a font for the canvas. Use the same lab face the paragraphs use.
let registered = false;
async function digits(doc: Presentation, page: Page, legacy: boolean) {
  if (!registered) {
    process.env.DISABLE_SYSTEM_FONTS_LOAD = '1';
    const { GlobalFonts } = await import('@napi-rs/canvas');
    const { index, root } = await import('../../tools/lab-fonts.ts');
    const face = index.families['Liberation Sans']!.faces.find(({ weight, style }) => weight === 400 && style === 'normal')!;
    GlobalFonts.registerFromPath(join(root, face.file), 'Liberation Sans');
    registered = true;
  }
  const context = await render(doc, page, undefined, 320, 240);
  const ink = (top: number): number => {
    const { data } = context.getImageData(154, top, 12, 96);
    let count = 0;
    for (let i = 0; i < data.length; i += 4) if (data[i] !== 255 || data[i + 1] !== 255 || data[i + 2] !== 255) count++;
    return count;
  };
  const above = ink(16);
  if (legacy) {
    assert.equal(above, 0);
    assert.ok(ink(128) > 100, 'Missing digits below the frame');
  } else assert.ok(above > 100, `Only ${above} ink pixels above the frame`);
}

export const slideOverflow: readonly Example<Presentation>[] = [
  {
    file: folder + 'odp/tdf99729-new.odp', issue: 'tdf#99729', source: source(802), office: true,
    title: 'Modern Impress keeps the bottom anchor so the first digits overflow above the frame',
    check: async (doc, _stage, pages) => digits(doc, (await pages())[0]!, false),
  },
  {
    file: folder + 'odp/tdf99729-legacy.odp', issue: 'tdf#99729', source: source(807), office: true,
    title: 'Legacy Impress places the same digits below the frame with no ink above it',
    check: async (doc, _stage, pages) => digits(doc, (await pages())[0]!, true),
  },
];
