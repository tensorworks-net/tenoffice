// What moves, played on the slide that is worked on: its transition, or its animations one after the other.
import { imagesIn, loadImages, type Images } from '../../core/paint/images.ts';
import { paintScene } from '../../core/paint/canvas.ts';
import type { Scene } from '../../core/paint/scene.ts';
import { paintPassage } from '../../slides/animate/passage.ts';
import { transitionSeconds } from '../../slides/animate/transition.ts';
import { isSettled, next, restsFor, startShow, stepsOfSlide, tick } from '../../slides/show/state.ts';
import { paintShow } from '../../slides/show/paint.ts';
import { h } from '../kit/dom.ts';
import type { SlidesUi } from './ui.ts';

const stops = new WeakMap<SlidesUi, () => void>();
const now = (): number => performance.now() / 1000;

// Paints over the slide until there is nothing more, or something else is done.
async function play(ui: SlidesUi, all: readonly Scene[], sceneAt: (seconds: number) => Scene | undefined): Promise<void> {
  stops.get(ui)?.();
  const { view, document: deck } = ui, { width, height } = view.page.getBoundingClientRect(), ratio = Math.min(2, devicePixelRatio), { fonts } = view.environment;
  const canvas = h('canvas', { 'aria-hidden': 'true', width: Math.round(width * ratio), height: Math.round(height * ratio), style: { position: 'absolute', inset: '0', width: '100%', height: '100%', 'pointer-events': 'none' } }), context = canvas.getContext('2d')!, zoom = canvas.width / deck.width;
  let images: Images = new Map(), frame = 0, isOver = false;
  const stop = (): void => {
    isOver = true;
    cancelAnimationFrame(frame);
    canvas.remove();
    off();
    ui.view.bench.removeEventListener('pointerdown', stop);
    stops.delete(ui);
  };
  const off = ui.editor.on(stop);
  stops.set(ui, stop);
  view.bench.addEventListener('pointerdown', stop, { once: true });
  for (const scene of all) images = new Map([...images, ...await loadImages(deck.media, imagesIn(scene), { fonts })]);
  if (isOver) return;
  const start = now(), paint = (): void => {
    const scene = sceneAt(now() - start);
    if (!scene) { stop(); return; }
    context.reset();
    context.setTransform(zoom, 0, 0, zoom, 0, 0);
    paintScene(context, scene, { fonts, images, moving: true });
    if (!canvas.isConnected) view.page.append(canvas);
    frame = requestAnimationFrame(paint);
  };
  paint();
}

export function previewTransition(ui: SlidesUi): Promise<void> {
  const { document: deck, index, slide, view: { environment } } = ui, before = deck.slides[index - 1], seconds = slide?.transition ? transitionSeconds(slide.transition) : 0;
  if (!slide || !seconds) return Promise.resolve();
  const shown = { ...environment, prompts: false }, at = (time: number): Scene => paintPassage(deck, before, slide, time, shown);
  return play(ui, [at(0), at(seconds)], (time) => (time > seconds ? undefined : at(time)));
}

// A click comes as soon as what the one before it began has ended.
export function previewAnimations(ui: SlidesUi): Promise<void> {
  const { slide, view: { environment } } = ui;
  if (!slide) return Promise.resolve();
  const { transition: _, ...still } = slide, deck = { ...ui.document, slides: [still] }, shown = { ...environment, prompts: false }, steps = stepsOfSlide(deck, still).length;
  let state = startShow(deck, 0), clicks = 0, rested = 0;
  return play(ui, [paintShow(deck, state, 1e6, shown)], (time) => {
    state = tick(deck, state, time);
    if (isSettled(deck, state, time) || restsFor(deck, state, time) === Infinity) {
      rested ||= time;
      if (time - rested > 0.35) {
        if (clicks >= steps) return undefined;
        clicks++;
        rested = 0;
        const after = next(deck, state, time);
        if (after.slide !== state.slide) return undefined;
        state = after;
      }
    } else rested = 0;
    return paintShow(deck, state, time, shown);
  });
}
