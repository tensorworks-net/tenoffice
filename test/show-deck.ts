// A deck with everything that a show has, played by keys and clicks in a real browser: animations, transitions, a film, a
// sound, links, buttons, triggers, timings, a hidden slide and a custom show.
import { writeFile } from 'node:fs/promises';
import type { BrowserContext, Page } from 'playwright';
import { encodePng } from '../src/core/image/png.ts';
import type { Media } from '../src/core/document/document.ts';
import { animate, bullets, createPresentation, link, paragraph, picture, pictureFrom, shape, write, type Presentation } from '../src/slides/index.ts';
import { EFFECTS } from '../src/slides/edit/effects/index.ts';

// A tone of so many seconds.
export function tone(seconds: number): Media {
  const rate = 8000, count = rate * seconds, data = new Uint8Array(44 + count), view = new DataView(data.buffer), text = (at: number, said: string): void => { data.set(new TextEncoder().encode(said), at); };
  text(0, 'RIFF'); text(8, 'WAVEfmt '); text(36, 'data');
  view.setUint32(4, 36 + count, true); view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
  view.setUint32(24, rate, true); view.setUint32(28, rate, true); view.setUint16(32, 1, true); view.setUint16(34, 8, true); view.setUint32(40, count, true);
  for (let i = 0; i < count; i++) data[44 + i] = 128 + 60 * Math.sin((i / rate) * 2 * Math.PI * 440);
  return { type: 'audio/wav', data };
}

// Two seconds that go from red to blue, recorded by the browser itself.
const film = async (page: Page): Promise<Media> => ({ type: 'video/webm', data: Uint8Array.from(await page.evaluate(async () => {
  const canvas = Object.assign(document.createElement('canvas'), { width: 320, height: 180 }), context = canvas.getContext('2d')!, parts: Blob[] = [], recorder = new MediaRecorder(canvas.captureStream(25), { mimeType: 'video/webm;codecs=vp8' });
  recorder.ondataavailable = ({ data }) => parts.push(data);
  const over = new Promise((done) => { recorder.onstop = done; }), start = performance.now();
  recorder.start();
  for (let at = 0; at < 2; at = (performance.now() - start) / 1000) {
    context.fillStyle = `rgb(${255 * (1 - at / 2)} 0 ${127 * at})`;
    context.fillRect(0, 0, 320, 180);
    await new Promise(requestAnimationFrame);
  }
  recorder.stop();
  await over;
  return [...new Uint8Array(await new Blob(parts).arrayBuffer())];
})) });

const RED = { type: 'solid', color: { rgb: 'C00000' } } as const, FILM = { x: 480, y: 160, width: 320, height: 180 }, BUTTON = { x: 40, y: 480, width: 120, height: 40 };

function deckWith(moving: Media): Presentation {
  const poster = pictureFrom(encodePng({ width: 16, height: 9, data: new Uint8Array(16 * 9 * 4).fill(128) }));
  const plain = createPresentation({ slides: [
    { name: 'points', title: 'Points', content: animate(bullets(['One', 'Two']), { effect: EFFECTS.entrance.fade, pieces: { by: 'paragraph' }, duration: 0.6 }), notes: 'Say hello first.\nThen begin.' },
    { name: 'film', title: 'A film', content: picture(poster, { frame: FILM, plays: moving }), transition: { type: 'push', duration: 0.8 } },
    { name: 'sound', title: 'A sound', content: picture(poster, { frame: FILM, plays: tone(3) }), notes: 'Loud?' },
    { name: 'secret', title: 'Hidden', hidden: true },
    { name: 'links', title: 'Links', content: [paragraph([link('to the points', '#points')]), shape('actionButtonForwardNext', BUTTON, { fill: RED, link: { action: 'nextslide' } })], transition: { type: 'fade', duration: 0.5, onClick: false } },
    { name: 'timed', title: 'By itself', transition: { type: 'wipe', duration: 0.4, after: 1 } },
    { name: 'end', title: 'The end', content: shape('rect', BUTTON, { text: 'Again', link: { action: 'ppaction://customshow?id=0&return=true' } }) },
  ] });
  return { ...plain, customShows: [{ id: '0', name: 'Short', slides: [plain.slides[0]!.id, plain.slides[1]!.id] }] };
}

export async function showOfEverything(open: (file: Uint8Array) => Promise<Page>, fail: (what: string) => void, pictures?: string): Promise<void> {
  const studio = await open(await write(createPresentation({ slides: [{ title: '-' }] }))), page = await open(await write(deckWith(await film(studio))));
  await studio.close();
  await page.bringToFront();
  const start = performance.now(), log = (what: string): void => { if (process.env['VERBOSE']) console.log(((performance.now() - start) / 1000).toFixed(1), what); };
  const at = async (what: string, slide: number, clicks?: number): Promise<void> => {
    log(what);
    const now = await page.evaluate(() => ({ slide: playing.number, clicks: playing.state.clicks.length }));
    if (now.slide !== slide || (clicks !== undefined && now.clicks !== clicks)) fail(`${what}: at slide ${now.slide} after ${now.clicks} clicks, not ${slide}${clicks === undefined ? '' : ` after ${clicks}`}`);
  };
  const color = (x: number, y: number): Promise<number[]> => page.evaluate(([x, y]) => [...document.querySelector<HTMLCanvasElement>('#slide')!.getContext('2d')!.getImageData(x * 2, y * 2, 1, 1).data], [x, y] as const);
  const isLike = async (what: string, x: number, y: number, wanted: (color: readonly number[]) => boolean): Promise<void> => { const found = await color(x, y); log(what); if (!wanted(found)) fail(`${what}: ${found.join(' ')}`); };
  const wait = (seconds: number): Promise<void> => page.waitForTimeout(seconds * 1000), click = (x: number, y: number): Promise<void> => page.mouse.click(x, y);
  const heard = (): Promise<string> => page.evaluate(() => playing.heard);
  const picture = async (name: string): Promise<void> => { if (pictures) await writeFile(`${pictures}/${name}.jpg`, await page.screenshot({ type: 'jpeg', quality: 75 })); };

  await at('start', 1, 0);
  await wait(0.2);
  if (await page.textContent('#notes') !== 'Say hello first.\nThen begin.') fail(`notes: ${await page.textContent('#notes')}`);
  await wait(0.5);
  await picture('1-points');
  await page.keyboard.press(' ');
  await click(700, 400);
  await at('two clicks', 1, 2);
  await wait(0.7);
  await page.keyboard.press('ArrowRight');
  await wait(0.4);
  await picture('2-push');
  await at('push', 2, 0);
  await wait(1);

  await isLike('the picture of the film', 640, 250, ([r, g, b]) => r === 191 && g === 191 && b === 191);
  await click(640, 250);
  await wait(0.6);
  await at('film', 2, 1);
  const far = Number(/at ([\d.]+)/.exec(await heard())?.[1]); // it takes as long as this machine needs
  await isLike(`the film after ${far} seconds`, 640, 250, ([r = 0, g = 0]) => Math.abs(r - 255 * Math.max(0, 1 - far / 2)) < 60 && g < 60);
  await picture('3-film');
  await click(640, 250);
  await wait(0.3);
  const [stands, later] = [await color(640, 250), (await wait(0.4), await color(640, 250))];
  if (stands.join() !== later.join()) fail(`the film stands still: ${stands.join(' ')}, then ${later.join(' ')}`);
  await click(640, 250);
  await wait(1.6);
  await isLike('the film at its end', 640, 250, ([r = 0, , b = 0]) => b > 100 && r < 100);

  await page.keyboard.press('ArrowRight');
  await click(640, 250);
  await wait(0.4);
  if (!/^audio .*goes on/.test(await heard())) fail(`sound: ${await heard()}`);
  await page.keyboard.press('b');
  await wait(0.2);
  await isLike('black', 640, 250, ([r = 0, g = 0, b = 0]) => r + g + b === 0);
  if (!/stands/.test(await heard())) fail(`sound behind the black screen: ${await heard()}`);
  await page.keyboard.press('b');
  await page.keyboard.press('ArrowRight');
  await at('over the hidden slide', 5);
  if (await heard()) fail(`sound on the next slide: ${await heard()}`);

  await wait(0.7);
  await click(700, 300);
  await at('a click where none is wanted', 5);
  await page.mouse.move(100, 500);
  if (await page.evaluate(() => document.querySelector<HTMLCanvasElement>('#slide')!.style.cursor) !== 'pointer') fail('the button has no hand');
  await click(100, 500);
  await at('the button', 6);
  await wait(1.9);
  await at('by itself', 7);
  await picture('4-end');
  await click(100, 500);
  await at('the custom show', 1);
  for (let i = 0; i < 4; i++) { await page.keyboard.press('ArrowRight'); await wait(0.1); }
  await at('through the custom show', 2);
  await page.keyboard.press('ArrowRight');
  await at('back from the custom show', 7);
  await page.keyboard.type('4');
  await page.keyboard.press('Enter');
  await at('the hidden slide by its number', 4);
  await page.keyboard.press('Home');
  await at('home', 1, 0);
  await page.keyboard.press('End');
  await page.keyboard.press('ArrowRight');
  await at('the end', 0);
  console.log('the show of everything has been played');
}

// The audience's window and the speaker's, each of which is told only the state of the other.
export async function twoWindows(
  open: (file: Uint8Array, options: { isSpeaker: boolean; context: BrowserContext }) => Promise<Page>, context: BrowserContext, fail: (what: string) => void, pictures?: string,
): Promise<void> {
  const file = await write(deckWith({ type: 'video/webm', data: new Uint8Array() }));
  const audience = await open(file, { isSpeaker: false, context });
  await audience.keyboard.press('ArrowRight');
  const speaker = await open(file, { isSpeaker: true, context }); // comes later, and has to be told
  const wait = (seconds: number): Promise<void> => speaker.waitForTimeout(seconds * 1000);
  const where = (page: Page): Promise<string> => page.evaluate(() => `slide ${playing.number} step ${playing.state.clicks.length} ${playing.state.screen ?? ''}`.trim());
  const isLikewise = async (what: string, wanted: string): Promise<void> => {
    await wait(0.3);
    const both = [await where(audience), await where(speaker)];
    if (both.some((one) => one !== wanted)) fail(`${what}: the audience is at ${both[0]}, the speaker at ${both[1]}, not at ${wanted}`);
  };
  const color = (page: Page, x: number, y: number): Promise<number[]> => page.evaluate(([x, y]) => [...document.querySelector<HTMLCanvasElement>('#slide')!.getContext('2d')!.getImageData(x * 2, y * 2, 1, 1).data], [x, y] as const);
  const isRed = ([r = 0, g = 0, b = 0]: readonly number[]): boolean => r > 200 && g < 210 && b < 210;

  await isLikewise('a window that comes later', 'slide 1 step 1');
  if (!/^1 of 7, step 1 of 2, 0:0\d$/.test(await speaker.textContent('#clock') ?? '')) fail(`the clock: ${await speaker.textContent('#clock')}`);
  if (await speaker.textContent('#notes') !== 'Say hello first.\nThen begin.') fail(`notes: ${await speaker.textContent('#notes')}`);
  await speaker.keyboard.press('ArrowRight');
  await isLikewise('the speaker goes on', 'slide 1 step 2');
  await speaker.bringToFront();
  await speaker.keyboard.down('Control');
  await speaker.mouse.move(600, 300);
  await wait(0.3);
  if (!isRed(await color(audience, 600, 300)) || !isRed(await color(speaker, 600, 300))) fail(`the pointer: ${await color(audience, 600, 300)}, ${await color(speaker, 600, 300)}`);
  if (pictures) for (const [name, page] of Object.entries({ audience, speaker })) await writeFile(`${pictures}/${name}.jpg`, await page.screenshot({ type: 'jpeg', quality: 75 }));
  await speaker.keyboard.up('Control');
  await speaker.mouse.move(610, 300);
  await wait(0.3);
  if (isRed(await color(audience, 610, 300))) fail('the pointer is still there');
  await speaker.keyboard.press('b');
  await isLikewise('black', 'slide 1 step 2 black');
  await audience.keyboard.press('b');
  await isLikewise('the audience can do it as well', 'slide 1 step 2');
  await speaker.keyboard.type('6');
  await speaker.keyboard.press('Enter');
  await wait(1.8);
  await isLikewise('both go on by themselves', 'slide 7 step 0');
  console.log('two windows have shown the same');
}
