// The viewer in Chromium. The scenes of scenes.ts have to look as they do on the canvas we have in Node; documents of the
// corpus have to open without anything thrown, and to show something.
//
//   ./dev long node test/viewer.browser.ts             the scenes, and a few documents of each application
//   ./dev node test/viewer.browser.ts scenes           only those
//   ./dev node test/viewer.browser.ts <file or name>…  only these documents
import { join } from 'node:path';
import type { Page as Tab } from 'playwright';
import { paintScene } from '../src/core/paint/canvas.ts';
import { openBrowser } from '../tools/browser.ts';
import { likeness, type Pixels } from '../tools/compare/pictures.ts';
import { referencePicture } from '../tools/compare/reference.ts';
import { sample } from '../tools/compare/sample.ts';
import { LAB } from '../tools/corpus/source.ts';
import { APPS, findDocuments } from '../tools/documents.ts';
import { canvas, decodeImage, paintOptions } from '../tools/environment.ts';
import { serve } from '../tools/viewer/server.ts';
import { sceneImages, SCENES } from './scenes.ts';

const PATIENCE = 60_000;                   // milliseconds for a document
const ALIKE = 0.85;                        // text is drawn a little bolder in one than in the other

const viewer = await serve(), browser = await openBrowser();
let failures = 0;

async function look(query: string, what: string, check: (tab: Tab) => Promise<string | undefined>): Promise<void> {
  const tab = await browser.newPage();
  const errors: string[] = [];
  tab.on('pageerror', (error) => errors.push(error.message));
  await tab.goto(`${viewer.url}/?${query}`);
  await tab.waitForFunction(() => ['ready', 'failed'].includes(document.body.dataset.status ?? ''), undefined, { timeout: PATIENCE })
    .catch(() => errors.push(`Nothing after ${PATIENCE / 1000} seconds`));
  const status = await tab.locator('#status').textContent();
  const failed = await tab.evaluate(() => document.body.dataset.status === 'failed');
  const problem = errors[0] ?? (failed ? status : await check(tab)) ?? errors[0];
  if (problem) failures++;
  console.log(`${problem ? 'FAILED' : 'ok    '}  ${what.padEnd(50)}  ${problem ?? status}`);
  await tab.close();
}

async function pixelsOf(tab: Tab): Promise<Pixels> {
  const { width, height, data } = await tab.evaluate(() => {
    const { width, height } = document.querySelector('canvas')!;
    const { data } = document.querySelector('canvas')!.getContext('2d')!.getImageData(0, 0, width, height);
    return { width, height, data: Array.from(new Uint32Array(data.buffer)) };
  });
  return { width, height, data: new Uint8ClampedArray(Uint32Array.from(data).buffer) };
}

const isBlank = ({ data }: Pixels): boolean => data.every((value, i) => value === data[i % 4]);

const chosen = process.argv.slice(2), onlyScenes = chosen[0] === 'scenes';
if (!chosen.length || onlyScenes) {
  const images = await sceneImages({ decode: decodeImage });
  for (const [i, [name, page]] of Object.entries(SCENES).entries()) {
    const asInNode = async (tab: Tab) => {
      const theirs = await pixelsOf(tab);
      const { context } = canvas(theirs.width, theirs.height, 'transparent');
      context.scale(96 / 72, 96 / 72);
      paintScene(context, page.scene, { ...paintOptions, images, crisp: true });
      const alike = likeness(theirs, context.getImageData(0, 0, theirs.width, theirs.height));
      console.log(`        ${alike.toFixed(3)} alike`);
      return alike < ALIKE ? 'It does not look like that in Node' : undefined;
    };
    await look(`scenes&page=${i + 1}`, `scene ${name}`, asInNode);
    // The fonts of the page are not there in a worker.
    if (!['text', 'effects', 'groups'].includes(name)) await look(`scenes&worker&page=${i + 1}`, `scene ${name}, in a worker`, asInNode);
  }
}

const FORMATS = { word: ['docx'], sheets: ['xlsx'], slides: ['pptx'] };
const files = onlyScenes ? []
  : chosen.length ? (await Promise.all(chosen.map((wanted) => findDocuments(wanted)))).flatMap(([file]) => file ?? [])
  : (await Promise.all(APPS.map((app) => sample(app, 5, FORMATS[app])))).flat().map(({ path, sha256 }) => ({ path: join(LAB, 'corpus', path), sha256 }));
for (const { path, sha256 } of files) {
  await look(`file=${encodeURIComponent(sha256 ?? path)}`, path.split('/').at(-1)!, async (tab) => {
    const theirs = sha256 ? await referencePicture(sha256, 0) : undefined;
    if (isBlank(await pixelsOf(tab)) && !(theirs && isBlank(theirs))) return 'Nothing is drawn';
    if (await tab.evaluate(() => document.body.dataset.pages) === '1') return undefined;
    await tab.locator('#next').click();
    return tab.waitForFunction(() => document.body.dataset.page === '2', undefined, { timeout: PATIENCE }).then(() => undefined, () => 'The second page does not come');
  });
}

await browser.close();
await viewer.close();
console.log(failures ? `${failures} failed` : 'All is well');
process.exitCode = failures ? 1 : 0;
