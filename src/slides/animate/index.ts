// A slide's animations and the passage from one slide to the next, as scenes for any moment. Loaded apart from the rest of
// `tenoffice/slides`: who only looks at slides or edits them does without. A whole show of them is slides/show.
export { paintSlideAt, paintState, slideAt, stepsOf } from './scene.ts';
export { paintPassage, paintStill } from './passage.ts';
export { paintTransition, transitionSeconds } from './transition.ts';
export { paintMorph } from './morph.ts';
export type { ColorShift, FontShift, Look, MediaState, ShapeState, SlideState } from './state.ts';
export type { Moment, Progress, Sequence, Step } from './timeline.ts';
