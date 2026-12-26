// The first slide of a deck as an editor shows it, where films play when they are clicked on, with nothing but the package's
// public modules.
import { canvasFonts } from '@tensorworks-net/tenoffice/core/fonts';
import { imagesIn, loadImages, paintScene } from '@tensorworks-net/tenoffice/core/paint';
import { read } from '@tensorworks-net/tenoffice/slides';
import { loadPainters, paintSlide } from '@tensorworks-net/tenoffice/slides/layout';
import { Players, playingBeside, withFilms, type ShowClick } from '@tensorworks-net/tenoffice/slides/show';

const fonts = canvasFonts(new OffscreenCanvas(1, 1).getContext('2d')!), now = (): number => performance.now() / 1000;
const deck = await read(new Uint8Array(await (await fetch('/deck')).arrayBuffer())), environment = { fonts, ...await loadPainters(deck) }, players = new Players();
const canvas = document.body.appendChild(Object.assign(document.createElement('canvas'), { width: 960, height: 540 })), context = canvas.getContext('2d')!, slide = deck.slides[0]!;
let clicks: readonly ShowClick[] = [];

const sceneNow = () => paintSlide(deck, withFilms(slide, playingBeside(slide, clicks, now())), environment);
const images = await loadImages(deck.media, imagesIn(sceneNow()), { fonts });
function paint(): void {
  players.follow(deck, playingBeside(slide, clicks, now()));
  context.reset();
  paintScene(context, sceneNow(), { fonts, images: players.with(images) });
  if (clicks.length) requestAnimationFrame(paint);
}
paint();
canvas.onclick = () => {
  const shape = slide.shapes.at(-1)!.id;
  clicks = [...clicks, { at: now(), shape }];
  paint();
};
Object.assign(globalThis, { isReady: true });
