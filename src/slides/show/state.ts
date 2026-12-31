// Where a slide show is, and what leads on from there. A show is plain data and functions of it: they can be told to
// another window or another person as they are, and need no screen and no clock to be tried. Every function is given the
// time, in seconds of any clock that all who follow the show share: `Date.now() / 1000`, say.
import { entryOf, setEntry } from '../../core/entries.ts';
import type { ShowSettings, Presentation, Slide, Transition } from '../model.ts';
import { stepsOf } from '../animate/scene.ts';
import { transitionSeconds } from '../animate/transition.ts';
import type { Moment, Progress, Sequence, Step } from '../animate/timeline.ts';
import { slideById, slidePosition } from '../resolve/positions.ts';
import { remember } from '../resolve/remember.ts';
import { bookmarksIn, soundsAfter, type Reached, type Sound } from './media.ts';

export interface ShowState {
  readonly slide?: string;                 // its id. Absent at the end, where the screen is black
  readonly began: number;                  // when it began to come in
  readonly clicks: readonly ShowClick[];   // on it since then
  readonly from?: Left;                    // what it came from, for the transition
  readonly slides?: ShowSettings['slides']; // only these. Absent: all
  readonly position?: number;             // index in a custom show, where the same slide can occur more than once
  readonly started: number;                // the show itself
  readonly seed: number;                   // for what is left to chance: another one for every slide that is gone to
  readonly viewed: readonly string[];      // the slides before, the last one last
  readonly viewedPosition?: number;       // position of the last slide viewed, if it had one
  readonly returns?: Pick<ShowState, 'slide' | 'slides' | 'position'>; // where a custom show leads back to
  readonly sounds?: readonly Sound[];      // of transitions, and from slides before, that go on
  readonly screen?: 'black' | 'white';     // instead of the slide, until something is pressed
  readonly paused?: number;                // since when time stands still
  readonly pointer?: ShowPointer;          // what the speaker points at
}
export interface ShowPointer { readonly x: number; readonly y: number } // on the slide, in points
// Each began the next step: of the slide's own animations, or of those that a click on a shape plays.
export interface ShowClick {
  readonly at: number;
  readonly shape?: string;                 // its id, or a bookmark that its film got to (see animate/timeline.ts)
}
interface Left {
  readonly slide: string;
  readonly step: number;
}

// Where a link or a key can lead, besides to a slide by its id.
export type ShowPlace = 'next' | 'previous' | 'first' | 'last' | 'viewed' | 'end';

// ---- slides ----

const HOURS = 1e5; // all animations are over by then, but those without an end

export const currentSlide = ({ slides }: Presentation, { slide }: ShowState): Slide | undefined => slideById(slides, slide);

// The slides that come one after the other. Hidden ones are shown only when a link or a person goes to them.
export const slidesOfShow = (presentation: Presentation, which: ShowSettings['slides'] = presentation.show?.slides): readonly Slide[] => shownSlides(presentation, which);
const shownSlides = remember(({ slides, customShows = [] }: Presentation, which: ShowSettings['slides']): readonly Slide[] => {
  const custom = which && 'show' in which ? customShows.find(({ id }) => id === which.show) : undefined, byId = custom && new Map(slides.map((slide) => [slide.id, slide]));
  const all = custom ? custom.slides.flatMap((id) => byId!.get(id) ?? []) : which && 'from' in which ? slides.slice(Math.max(0, which.from - 1), which.to) : slides;
  return all.filter(({ hidden }) => !hidden);
});

// `delta` slides on from the present one, which need not be one of the show's.
function beside(presentation: Presentation, { slide, position }: ShowState, list: readonly Slide[], delta: 1 | -1): number {
  if (slide === undefined) return delta < 0 ? list.length - 1 : -1;
  // An edit may have changed the order, and a direct link gives only a slide id.
  const at = position !== undefined && list[position]?.id === slide ? position : slidePosition(list, slide);
  if (at >= 0) return at + delta;
  const all = presentation.slides;
  for (let i = slidePosition(all, slide) + delta; i >= 0 && i < all.length; i += delta) {
    const other = slidePosition(list, all[i]);
    if (other >= 0) return other;
  }
  return -1;
}

// ---- time ----

const NOTHING: Step = { seconds: 0, shapes: [] };
export const stepsOfSlide = (presentation: Presentation, slide: Slide | undefined): readonly Step[] => (slide && presentation.show?.animation !== false ? stepsOf(presentation, slide)[0]!.steps : [NOTHING]);

// While a show stands still it is always the moment when that began.
export const timeOf = ({ paused }: ShowState, now: number): number => (paused === undefined ? now : Math.min(now, paused));
export const passageOf = ({ show }: Presentation, { slide, from }: ShowState, { transition }: Partial<Slide> = {}): Transition | undefined => (slide !== undefined && from !== undefined && show?.animation !== false ? transition : undefined);
// When the slide is there and its animations begin.
export function arrivalOf(presentation: Presentation, state: ShowState, slide = currentSlide(presentation, state)): number {
  const transition = passageOf(presentation, state, slide);
  return state.began + (transition ? transitionSeconds(transition) : 0);
}

const progress = (begins: readonly number[], now: number): Progress => ({ step: begins.length - 1, seconds: now - begins.at(-1)!, before: begins.map((at) => now - at) });

export function momentOf(presentation: Presentation, state: ShowState, now: number): Moment {
  const time = timeOf(state, now), arrival = arrivalOf(presentation, state), triggered: Record<string, Progress> = {};
  for (const shape of new Set(state.clicks.flatMap((click) => click.shape ?? []))) setEntry(triggered, shape, progress([arrival, ...state.clicks.flatMap((click) => (click.shape === shape ? click.at : []))], time));
  return { ...progress([arrival, ...state.clicks.flatMap(({ at, shape }) => (shape === undefined ? at : []))], time), triggered, seed: state.seed };
}
const stepOf = ({ clicks }: ShowState): number => clicks.filter(({ shape }) => shape === undefined).length;

// ---- going on ----

export interface ShowOptions {
  readonly at?: string;                    // the slide to begin with. Default: the first
  readonly slides?: ShowSettings['slides']; // default: what the presentation says
}

export function startShow(presentation: Presentation, now: number, { at, slides = presentation.show?.slides }: ShowOptions = {}): ShowState {
  const nowhere: ShowState = { began: now, clicks: [], started: now, seed: now, viewed: [], ...(slides && { slides }) };
  return arrive(presentation, nowhere, at ?? slidesOfShow(presentation, slides)[0]?.id, now, { from: '' });
}

// One click on: the next animation, or the next slide. What is still on its way is there at once. Behind the last slide the
// screen is black, and there it stays.
export function next(presentation: Presentation, state: ShowState, now: number): ShowState {
  if (state.screen || state.paused !== undefined) return resume(state, now);
  const slide = currentSlide(presentation, state);
  if (!slide) return state;
  if (now < arrivalOf(presentation, state, slide)) return { ...state, began: state.began - (arrivalOf(presentation, state, slide) - now) };
  if (stepOf(state) < stepsOfSlide(presentation, slide).length - 1) return { ...state, clicks: [...state.clicks, { at: now }] };
  return goTo(presentation, state, 'next', now);
}

// One click back: before the last animation, or to the end of the slide before.
export function back(presentation: Presentation, state: ShowState, now: number): ShowState {
  if (state.screen) return resume(state, now);
  const last = state.clicks.findLastIndex(({ shape }) => shape === undefined);
  if (last >= 0) return { ...state, clicks: state.clicks.toSpliced(last, 1) };
  const list = slidesOfShow(presentation, state.slides), position = beside(presentation, state, list, -1), before = list[position];
  return before ? arrive(presentation, state, before.id, now, { atEnd: true, position }) : state;
}

export function goTo(presentation: Presentation, state: ShowState, to: ShowPlace | { readonly slide: string }, now: number): ShowState {
  if (typeof to === 'object') return slideById(presentation.slides, to.slide) ? arrive(presentation, state, to.slide, now) : state;
  const list = slidesOfShow(presentation, state.slides);
  const at = (position: number): ShowState => arrive(presentation, state, list[position]?.id, now, { position });
  switch (to) {
    case 'previous': { const before = beside(presentation, state, list, -1); return list[before] ? at(before) : state; }
    case 'first': return at(0);
    case 'last': return at(list.length - 1);
    case 'viewed': { const slide = state.viewed.at(-1); return slide === undefined ? state : arrive(presentation, state, slide, now, { position: state.viewedPosition }); }
    case 'end': return arrive(presentation, state, undefined, now);
    case 'next': {
      const after = beside(presentation, state, list, 1);
      if (list[after]) return at(after);
      if (state.returns) {
        const { returns, slides: _, ...rest } = state;
        return arrive(presentation, { ...rest, ...(returns.slides && { slides: returns.slides }) }, returns.slide, now, { position: returns.position });
      }
      return arrive(presentation, state, presentation.show?.loop || presentation.show?.type === 'kiosk' ? list[0]?.id : undefined, now);
    }
  }
}

// Runs the presentation's custom show with this id, and comes back here behind it if that is wanted.
export function runCustomShow(presentation: Presentation, state: ShowState, id: string, now: number, comesBack = false): ShowState {
  const slides = { show: id }, [first] = presentation.customShows?.some((show) => show.id === id) ? slidesOfShow(presentation, slides) : [];
  if (!first) return state;
  const { slide, position, slides: before } = state;
  const returns = { ...(slide !== undefined && { slide }), ...(before && { slides: before }), ...(position !== undefined && { position }) };
  return arrive(presentation, { ...state, slides, ...(comesBack && { returns }) }, first.id, now);
}

// On another slide, or behind the last one. Which slides are shown, since when and where they lead back to stays as it was,
// all else begins anew, and what stood still goes on.
function arrive(
  presentation: Presentation, state: ShowState, slide: string | undefined, now: number,
  { atEnd = false, from = state.slide, position }: { readonly atEnd?: boolean; readonly from?: string; readonly position?: number | undefined } = {},
): ShowState {
  const { slide: before, slides, started, seed, viewed, returns, pointer } = state, to = slideById(presentation.slides, slide);
  const steps = atEnd ? stepsOfSlide(presentation, to) : [], sounds = soundsAfter(presentation, resume(state, now), to, now);
  const remember = before !== undefined && before !== slide, viewedPosition = remember ? state.position : state.viewedPosition;
  return {
    began: now, started, seed: seed + 1, clicks: steps.slice(1).map(() => ({ at: now - HOURS })), viewed: remember ? [...viewed.slice(-99), before] : viewed,
    ...(slide !== undefined && slides && 'show' in slides && position !== undefined && { position }), ...(viewedPosition !== undefined && { viewedPosition }),
    ...(slide !== undefined && { slide }), ...(slides && { slides }), ...(returns && { returns }), ...(sounds.length && { sounds }), ...(pointer && { pointer }),
    ...(from !== undefined && !atEnd && { from: { slide: from, step: stepOf(state) } }),
  };
}

// ---- standing still ----

export const blank = (state: ShowState, screen: 'black' | 'white', now: number): ShowState => (state.screen === screen ? resume(state, now) : { ...pause(state, now), screen });
export const pause = (state: ShowState, now: number): ShowState => ({ ...state, paused: state.paused ?? now });
export function resume({ paused, screen: _, ...state }: ShowState, now: number): ShowState {
  const by = paused === undefined ? 0 : Math.max(0, now - paused);
  return by ? { ...state, began: state.began + by, clicks: state.clicks.map((click) => ({ ...click, at: click.at + by })), ...(state.sounds && { sounds: state.sounds.map((sound) => ({ ...sound, began: sound.began + by })) }) } : state;
}

// ---- by itself ----

// When the show goes on without anybody: Infinity if it does not. Before that all that is playing plays to its end.
function dueAt(presentation: Presentation, state: ShowState): number {
  const slide = currentSlide(presentation, state), after = slide?.transition?.after;
  if (!slide || after === undefined || presentation.show?.useTimings === false || state.paused !== undefined) return Infinity;
  const { clicks } = state, begun = clicks.findLast(({ shape }) => shape === undefined)?.at ?? arrivalOf(presentation, state, slide);
  return Math.max(arrivalOf(presentation, state, slide) + after, begun + (stepsOfSlide(presentation, slide)[stepOf(state)]?.seconds ?? 0));
}

// What has come of a show in the meantime: the very same state if nothing has. Clicks that nobody made are made up for once
// the slide's time is over.
export function tick(presentation: Presentation, state: ShowState, now: number): ShowState {
  let result = state;
  for (let i = 0; i < 1000; i++) {         // a window that was asleep has something to make up for
    const due = dueAt(presentation, result);
    if (due > now) break;
    const isShort = due <= result.began;   // a slide without any time of its own is still seen once
    result = next(presentation, result, isShort ? now : due);
    if (isShort) break;
  }
  const reached = bookmarksIn(presentation, result, now).filter((mark) => mark.at <= now && !isPassed(result, mark));
  return reached.length ? { ...result, clicks: [...result.clicks, ...reached.map(({ at, trigger }) => ({ at, shape: trigger }))] } : result;
}
// A film that is stopped and goes on gets to what is behind that for the first time.
const isPassed = ({ clicks }: ShowState, { trigger, at }: Reached): boolean => clicks.some((click) => click.shape === trigger && Math.abs(click.at - at) < 1e-3);

// How many seconds the screen stays as it is: 0 while anything moves, Infinity until somebody does something.
export function restsFor(presentation: Presentation, state: ShowState, now: number): number {
  if (state.paused !== undefined || !currentSlide(presentation, state)) return Infinity;
  const isOver = isSettled(presentation, state, now) && !present(presentation, state, now).some(({ steps, step }) => steps.some(({ endless }, i) => endless && i <= step));
  return isOver ? Math.max(0, Math.min(dueAt(presentation, state), ...bookmarksIn(presentation, state, now).flatMap((mark) => (isPassed(state, mark) ? [] : [mark.at]))) - now) : 0;
}

// Whether all has come to rest but what goes on without an end. Then there is time to prepare what comes next (`rehearse`).
export function isSettled(presentation: Presentation, state: ShowState, now: number): boolean {
  const slide = currentSlide(presentation, state);
  if (state.paused !== undefined || !slide) return true;
  return now >= arrivalOf(presentation, state, slide) && present(presentation, state, now).every(({ steps, step, seconds }) => seconds >= (steps[step > 0 ? 1 + (step - 1) % (steps.length - 1) : 0]?.seconds ?? 0));
}

// How far the slide's own animations are, and those of shapes that have been clicked, which can play again and again.
function present(presentation: Presentation, state: ShowState, now: number): readonly (Progress & Pick<Sequence, 'steps'>)[] {
  const slide = currentSlide(presentation, state), moment = momentOf(presentation, state, now);
  return !slide || presentation.show?.animation === false ? [] : stepsOf(presentation, slide).flatMap(({ trigger, steps }) => {
    const at = trigger === undefined ? moment : entryOf(moment.triggered!, trigger);
    return at ? [{ ...at, steps }] : [];
  });
}

// ---- for whoever speaks ----

export interface ShowProgress {
  readonly slide: number;                  // from 1, among all there are; 0 at the end
  readonly slides: number;
  readonly step: number;                   // of the slide's animations, as many as have been clicked on
  readonly steps: number;
  readonly seconds: number;                // since the show began
}
export function progressOf(presentation: Presentation, state: ShowState, now: number): ShowProgress {
  const { slides } = presentation, slide = currentSlide(presentation, state);
  return { slide: slidePosition(slides, state.slide) + 1, slides: slides.length, step: stepOf(state), steps: stepsOfSlide(presentation, slide).length - 1, seconds: now - state.started };
}

// Shows everybody where the speaker points, or no longer.
export function point({ pointer: _, ...state }: ShowState, pointer?: ShowPointer): ShowState {
  return pointer ? { ...state, pointer } : state;
}
