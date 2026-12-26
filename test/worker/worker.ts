// The worker of test/worker.browser.ts: what an application would have, and beside it everything there is, to see that
// it needs no page: laying out with the fonts of the browser, painting, a PDF, saving.
import { pagesOf, read, write } from '@tensorworks-net/tenoffice';
import { canvasFonts } from '@tensorworks-net/tenoffice/core/fonts';
import { showPage } from '@tensorworks-net/tenoffice/core/paint';
import { toPdf } from '@tensorworks-net/tenoffice/core/paint/pdf';
import { serve } from '@tensorworks-net/tenoffice/worker';

serve();

addEventListener('message', async ({ data }: MessageEvent<{ readonly everything?: Uint8Array; readonly name: string }>) => {
  if (!data.everything) return;
  const times: Record<string, number> = {};
  const timed = async <T>(what: string, work: () => T | Promise<T>): Promise<T> => {
    const start = performance.now(), result = await work();
    times[what] = Math.round(performance.now() - start);
    return result;
  };
  try {
    const document = await timed('read', () => read(data.everything!, { name: data.name })), fonts = canvasFonts();
    const pages = await timed('lay out', async () => [...await pagesOf(document, { fonts })]);
    const canvas = new OffscreenCanvas(1, 1);
    await timed('paint', async () => { for (const page of pages.slice(0, 20)) await showPage(canvas, page, { media: document.media, fonts }); });
    const { data: pixels } = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height);
    const pdf = await timed('pdf', () => toPdf(pages.slice(0, 20), {}));
    const saved = await timed('save', () => write(document as never));
    const isEmpty = !/"type":"(text|image)"|"color":(?!\[255,255,255,1\])/.test(JSON.stringify(pages.slice(0, 20).at(-1)?.scene)); // white is right then
    postMessage({ everything: { times, pages: pages.length, isPainted: isEmpty || pixels.some((value) => value !== 255), pdf: pdf.length, saved: saved.length } });
  } catch (error) {
    postMessage({ everything: { failed: String((error as Error).stack) } });
  }
});
