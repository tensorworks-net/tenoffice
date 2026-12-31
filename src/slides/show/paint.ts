// What a show looks like at a moment, and what comes with the next click.
import { everyDrawing } from '../../core/drawing/edit/ids.ts';
import { rectPath, solid, type PathItem, type Scene } from '../../core/paint/scene.ts';
import type { Rgba } from '../../core/color.ts';
import { chance } from '../animate/chance.ts';
import { paintPassage, paintStill } from '../animate/passage.ts';
import { paintState, stateOf, stepsOf } from '../animate/scene.ts';
import type { Moment } from '../animate/timeline.ts';
import { transitionSeconds } from '../animate/transition.ts';
import type { SlideEnvironment } from '../layout/environment.ts';
import { paintSlide } from '../layout/paint.ts';
import type { Presentation, Slide } from '../model.ts';
import { slideById } from '../resolve/positions.ts';
import { remember } from '../resolve/remember.ts';
import { playing, withFilms, type Playing } from './media.ts';
import { arrivalOf, currentSlide, momentOf, next, passageOf, stepsOfSlide, timeOf, type ShowPointer, type ShowState } from './state.ts';

export function paintShow(presentation: Presentation, state: ShowState, now: number, environment: SlideEnvironment): Scene {
  const slide = currentSlide(presentation, state), time = timeOf(state, now);
  if (!slide || state.screen) return [filled(presentation, state.screen === 'white' ? [255, 255, 255, 1] : [0, 0, 0, 1])];
  const transition = passageOf(presentation, state, slide), since = time - state.began, films = playing(presentation, state, time), shown = withFilms(slide, films), large = films.find(({ fullScreen }) => fullScreen);
  const scene = large ? fullScreen(presentation, shown, large) : transition && since < transitionSeconds(transition)
    ? paintPassage(presentation, slideById(presentation.slides, state.from?.slide), transition.type === 'random' ? passingBy(shown, KINDS[Math.floor(chance(state.seed) * KINDS.length)]!) : shown, since, environment, state.from?.step)
    : paintNow(presentation, shown, state, time, environment);
  return state.pointer ? [...scene, light(state.pointer, presentation.height / 40)] : scene;
}

const filled = ({ width, height }: Presentation, color: Rgba): PathItem => ({ type: 'path', path: rectPath({ x: 0, y: 0, width, height }), fill: solid(color) });

// A film as large as the slide allows, for as long as it plays.
function fullScreen(presentation: Presentation, slide: Slide, { shape, media, url }: Playing): Scene {
  const own = [...everyDrawing(slide.shapes)].find(({ id }) => id === shape), { width, height } = own?.frame ?? presentation, scale = Math.min(presentation.width / width, presentation.height / height);
  const box = { width: width * scale, height: height * scale };
  return [filled(presentation, [0, 0, 0, 1]), { type: 'image', image: media ?? url!, bounds: { x: (presentation.width - box.width) / 2, y: (presentation.height - box.height) / 2, ...box } }];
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
const SHARES = [0.03, 0.04, 0.12, 0.2, 0.3, 0.31, 0.4, 0.5, 0.6, 0.61, 0.7, 0.8, 0.88, 0.95, 0.96];
export function* rehearse(presentation: Presentation, state: ShowState, environment: SlideEnvironment): Generator<Scene, void, undefined> {
  const { after, now } = onward(presentation, state), slide = currentSlide(presentation, after);
  if (!slide) return;
  const frames = function* (from: number, seconds: number): Generator<Scene> {
    // A canvas keeps a thing that it sees again, and once more for each time that it becomes twice or half as large. By these
    // moments all have been seen, those too that come late or go early.
    if (seconds > 0) for (const share of SHARES) yield paintShow(presentation, after, from + Math.min(seconds, LONG) * share, environment);
  };
  const isNew = after.seed !== state.seed, begins = isNew ? arrivalOf(presentation, after, slide) : now;
  if (isNew) {
    const scene = paintNow(presentation, slide, after, begins, environment);
    for (const item of scene) yield [item];
    if (scene.length === 1) yield scene;   // a slide at rest: what is seen again is kept
    yield* frames(after.began, begins - after.began);
  }
  yield* frames(begins, stepsOfSlide(presentation, slide)[momentOf(presentation, after, begins).step]?.seconds ?? 0);
}
