// Paints a page of test/scenes.ts away from the document and sends the picture back: `?scenes&worker`, to see that
// painting needs nothing that only a document has.
import { paintScene } from '../../src/core/paint/canvas.ts';
import { sceneImages, SCENES } from '../../test/scenes.ts';

onmessage = async ({ data: { number, scale } }: MessageEvent<{ number: number; scale: number }>) => {
  const { width, height, scene } = Object.values(SCENES)[number]!, images = await sceneImages();
  const context = new OffscreenCanvas(Math.round(width * scale), Math.round(height * scale)).getContext('2d')!;
  context.scale(scale, scale);
  paintScene(context, scene, { images, crisp: true });
  const picture = context.canvas.transferToImageBitmap();
  postMessage(picture, { transfer: [picture] });
};
