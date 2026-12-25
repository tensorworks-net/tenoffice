// The passage from one slide of a show to the next, in the state that each is in then.
import { rectPath, solid, type Scene } from '../../core/paint/scene.ts';
import { paintSlide, type SlideEnvironment } from '../layout/index.ts';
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
  return paintTransition(transition, share, still(presentation, from, left, environment), still(presentation, to, 0, environment), presentation);
}

// A slide as it is when all of a step has played, or before the first one has begun: the same for every moment of the
// passage, and so a group that is painted only once. Without a slide all is black.
const still = remember((presentation: Presentation, slide: Slide | undefined, step: number, environment: SlideEnvironment): Scene => {
  const { width, height } = presentation, { steps } = slide ? stepsOf(slide)[0]! : { steps: [] }, last = Math.min(step, steps.length - 1);
  const items = !slide ? [{ type: 'path', path: rectPath({ x: 0, y: 0, width, height }), fill: solid([0, 0, 0, 1]) } as const]
    : slide.timing?.root ? paintSlideAt(presentation, slide, last, step ? steps[last]!.seconds : 0, environment) : paintSlide(presentation, slide, environment);
  return [{ type: 'group', items }];
});
