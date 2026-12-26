// What a show looks like at a moment, and what comes with the next click.
import { rectPath, solid, type PathItem, type Scene } from '../../core/paint/scene.ts';
import type { Drawing } from '../../core/drawing/model.ts';
import { chance } from '../animate/chance.ts';
import { paintPassage, paintStill } from '../animate/passage.ts';
import { paintState, stateOf, stepsOf } from '../animate/scene.ts';
import type { Moment } from '../animate/timeline.ts';
import { transitionSeconds } from '../animate/transition.ts';
import type { SlideEnvironment } from '../layout/environment.ts';
import { paintSlide } from '../layout/paint.ts';
import type { Presentation, Slide } from '../model.ts';
import { remember } from '../resolve/remember.ts';
import { playing } from './media.ts';
import { arrivalOf, currentSlide, momentOf, next, passageOf, stepsOfSlide, timeOf, type ShowPointer, type ShowState } from './state.ts';

export function paintShow(presentation: Presentation, state: ShowState, now: number, environment: SlideEnvironment): Scene {
  const slide = currentSlide(presentation, state), time = timeOf(state, now);
  if (!slide || state.screen) return [{ type: 'path', path: rectPath({ x: 0, y: 0, width: presentation.width, height: presentation.height }), fill: solid(state.screen === 'white' ? [255, 255, 255, 1] : [0, 0, 0, 1]) }];
  const transition = passageOf(presentation, state, slide), since = time - state.began, shown = withFilms(slide, filmsOn(presentation, state, time));
  const scene = transition && since < transitionSeconds(transition)
    ? paintPassage(presentation, presentation.slides.find(({ id }) => id === state.from?.slide), transition.type === 'random' ? passingBy(shown, KINDS[Math.floor(chance(state.seed) * KINDS.length)]!) : shown, since, environment, state.from?.step)
    : paintNow(presentation, shown, state, time, environment);
  return state.pointer ? [...scene, light(state.pointer, presentation.height / 40)] : scene;
}

// The kinds among which a random transition is one: those that every PowerPoint has known.
const KINDS = ['blinds', 'checker', 'circle', 'comb', 'cover', 'diamond', 'dissolve', 'fade', 'plus', 'pull', 'push', 'randomBar', 'split', 'strips', 'wedge', 'wheel', 'wipe', 'zoom'] as const;
const passingBy = remember((slide: Slide, type: string): Slide => ({ ...slide, transition: { ...slide.transition, type } }));

// The spot of light that a speaker points with.
const RED = [230, 20, 20] as const;
const light = ({ x, y }: ShowPointer, radius: number): PathItem => ({
  type: 'path', path: rectPath({ x: x - radius, y: y - radius, width: 2 * radius, height: 2 * radius }),
  fill: { type: 'radial', center: [x, y], radius, stops: [{ at: 0, color: [255, 190, 190, 1] }, { at: 0.35, color: [...RED, 1] }, { at: 0.5, color: [...RED, 0.45] }, { at: 1, color: [...RED, 0] }] },
});

function paintNow(presentation: Presentation, slide: Slide, state: ShowState, now: number, environment: SlideEnvironment): Scene {
  if (presentation.show?.animation === false) return paintSlide(presentation, slide, environment);
  const moment = momentOf(presentation, state, now);
  return isAtRest(presentation, slide, moment) ? paintStill(presentation, slide, moment.step, environment)
    : paintState(presentation, slide, stateOf(presentation, slide, moment, environment), environment);
}

// Whether nothing moves, and nothing but the slide's own steps has made it what it is: neither clicks on shapes nor chance.
function isAtRest(presentation: Presentation, slide: Slide, { step, seconds, triggered = {} }: Moment): boolean {
  const { steps } = stepsOf(presentation, slide)[0]!;
  return !Object.keys(triggered).length && seconds >= (steps[Math.min(step, steps.length - 1)]?.seconds ?? 0) && !steps.some(({ endless }, i) => endless && i <= step) && !goesByChance(slide);
}
const goesByChance = remember((slide: Slide): boolean => slide.timing !== undefined && /\brand\(/.test(JSON.stringify(slide.timing)));

// ---- what comes next ----

// The show one click further, when all that plays now has come to rest.
function onward(presentation: Presentation, { screen: _, paused: __, ...state }: ShowState): { readonly after: ShowState; readonly now: number } {
  const now = Math.max(state.began, ...state.clicks.map(({ at }) => at)) + LONG;
  return { after: next(presentation, state, now), now };
}
const LONG = 1e4;                          // seconds: no animation takes longer

// What the next click brings, when all of it has come to rest: the present slide with one more animation, or the next one
// as it begins. Nothing at the end.
export function paintNext(presentation: Presentation, state: ShowState, environment: SlideEnvironment): Scene | undefined {
  const { after, now } = onward(presentation, state), slide = currentSlide(presentation, after);
  return slide && paintNow(presentation, slide, after, now + LONG, environment);
}

// What the next click needs for its frames, to be painted out of sight while the present picture stands still, on a canvas
// of the same size and in the same way (`moving`): then the canvas has all of it ready, and the click is answered at
// once. It comes in pieces, each worked out when it is asked for, so that whoever paints can stop between any two.
export function* rehearse(presentation: Presentation, state: ShowState, environment: SlideEnvironment): Generator<Scene, void, undefined> {
  const { after, now } = onward(presentation, state), slide = currentSlide(presentation, after);
  if (!slide) return;
  const frames = function* (from: number, seconds: number): Generator<Scene> {
    // A canvas keeps a thing that it sees again. By these moments all have been seen, those too that come late or go early.
    if (seconds > 0) for (const share of [0.3, 0.31, 0.6, 0.61, 0.95, 0.96]) yield paintShow(presentation, after, from + Math.min(seconds, LONG) * share, environment);
  };
  const isNew = after.slide !== state.slide, begins = isNew ? arrivalOf(presentation, after, slide) : now;
  if (isNew) {
    const scene = paintNow(presentation, slide, after, begins, environment);
    for (const item of scene) yield [item];
    if (scene.length === 1) yield scene;   // a slide at rest: what is seen again is kept
    yield* frames(after.began, begins - after.began);
  }
  yield* frames(begins, stepsOfSlide(presentation, slide)[momentOf(presentation, after, begins).step]?.seconds ?? 0);
}

// ---- films ----

// Films that have begun are to be seen instead of the pictures that stand for them. The image has the id of the film's
// media then, and whoever paints has its present picture under that (see players.ts).
const filmsOn = (presentation: Presentation, state: ShowState, now: number): string =>
  playing(presentation, state, now).flatMap(({ kind, shape, media, url }) => (kind === 'video' && shape !== undefined ? [`${shape} ${media ?? url}`] : [])).join('\n');

const withFilms = remember((slide: Slide, films: string): Slide => {
  if (!films) return slide;
  const by = new Map(films.split('\n').map((film) => [film.slice(0, film.indexOf(' ')), film.slice(film.indexOf(' ') + 1)]));
  const filmed = (drawing: Drawing): Drawing => {
    const film = by.get(drawing.id);
    if (drawing.type === 'group') return { ...drawing, children: drawing.children.map(filmed) };
    if (film === undefined || drawing.type !== 'picture') return drawing;
    const { crop: _, svg: __, changes: ___, ...image } = drawing.image;
    return { ...drawing, image: { ...image, media: film } };
  };
  return { ...slide, shapes: slide.shapes.map((drawing) => (drawing.type === 'group' || by.has(drawing.id) ? filmed(drawing) : drawing)) };
});
