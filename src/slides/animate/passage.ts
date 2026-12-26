// The passage from one slide of a show to the next, in the state that each is in then.
import { rectPath, solid, type Scene } from '../../core/paint/scene.ts';
import type { SlideEnvironment } from '../layout/index.ts';
import type { Presentation, Slide } from '../model.ts';
import { remember } from '../resolve/remember.ts';
import { paintMorph } from './morph.ts';
import { paintSlideAt, stepsOf } from './scene.ts';
import { paintTransition, transitionSeconds } from './transition.ts';

// The passage to a slide, `seconds` after it began. `from` is the slide before, as it was at its end; without one it comes out of black.
// `left`: the step of its animations that it was left at. Default: the last.
export function paintPassage(presentation: Presentation, from: Slide | undefined, to: Slide, seconds: number, environment: SlideEnvironment, left = Infinity): Scene {
  const { transition = { type: 'none' } } = to, length = transitionSeconds(transition), share = length > 0 ? Math.min(1, Math.max(0, seconds / length)) : 1;
  if (transition.type === 'morph' && from && share > 0 && share < 1) return paintMorph(presentation, from, to, share, environment);
  return paintTransition(transition, share, paintStill(presentation, from, left, environment), paintStill(presentation, to, undefined, environment), presentation, environment.passages);
}

// A slide as it is when all of a step has played, or, without one, before anything has begun. It is one group, cut at the edges
// of the slide and the same for as long as that lasts, before, during and after a passage, so that it is painted only once.
// Without a slide all is black.
export function paintStill(presentation: Presentation, slide: Slide | undefined, step: number | undefined, environment: SlideEnvironment): Scene {
  const steps = slide ? stepsOf(presentation, slide)[0]!.steps : [], last = Math.min(step ?? 0, Math.max(0, steps.length - 1));
  return still(presentation, slide, last, step === undefined ? 0 : steps[last]?.seconds ?? 0, environment);
}
const still = remember((presentation: Presentation, slide: Slide | undefined, step: number, seconds: number, environment: SlideEnvironment): Scene => {
  const { width, height } = presentation, page = rectPath({ x: 0, y: 0, width, height });
  return [{ type: 'group', items: slide ? paintSlideAt(presentation, slide, step, seconds, environment) : [{ type: 'path', path: page, fill: solid([0, 0, 0, 1]) }], clip: page }];
});
