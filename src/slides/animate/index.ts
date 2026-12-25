// Slide shows: a slide's animations and the passage from one slide to the next, as scenes for any moment. Loaded apart from
// the rest of `tenoffice/slides`: who only looks at slides or edits them does without.
import type { Scene } from '../../core/paint/scene.ts';
import { paintSlide, type SlideEnvironment } from '../layout/index.ts';
import type { Presentation, Slide } from '../model.ts';
import { paintMorph } from './morph.ts';
import { paintSlideAt, stepsOf } from './scene.ts';
import { paintTransition, transitionSeconds } from './transition.ts';

export { paintSlideAt, paintState, slideAt, stepsOf } from './scene.ts';
export { paintTransition, transitionSeconds } from './transition.ts';
export { paintMorph } from './morph.ts';
export type { ColorShift, FontShift, Look, ShapeState, SlideState } from './state.ts';
export type { Moment, Sequence, Step } from './timeline.ts';

// The passage to a slide, `seconds` after it began. `from` is the slide before, as it was at its end; without one it comes out of black.
export function paintPassage(presentation: Presentation, from: Slide | undefined, to: Slide, seconds: number, environment: SlideEnvironment): Scene {
  const { transition = { type: 'none' } } = to, length = transitionSeconds(transition), share = length > 0 ? Math.min(1, Math.max(0, seconds / length)) : 1;
  if (transition.type === 'morph' && from && share > 0 && share < 1) return paintMorph(presentation, from, to, share, environment);
  const { width, height } = presentation;
  const black: Scene = [{ type: 'path', path: [['M', 0, 0], ['L', width, 0], ['L', width, height], ['L', 0, height], ['Z']], fill: { type: 'solid', color: [0, 0, 0, 1] } }];
  const last = from && stepsOf(from)[0]!.steps.length - 1;
  const before = from ? paintSlideAt(presentation, from, last!, stepsOf(from)[0]!.steps[last!]!.seconds, environment) : black;
  return paintTransition(transition, share, before, hasAnimations(to) ? paintSlideAt(presentation, to, 0, 0, environment) : paintSlide(presentation, to, environment), presentation);
}

const hasAnimations = ({ timing }: Slide): boolean => timing?.root !== undefined;
