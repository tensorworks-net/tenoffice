// Slide shows, for whoever presents and whoever watches:
//
//   let state = startShow(presentation, now());
//   state = click(presentation, state, pointAt(presentation, state, x, y, now(), environment), now());
//   state = tick(presentation, state, now());                        // what goes on by itself
//   paintScene(context, paintShow(presentation, state, now(), environment), { images });
//
// The state is plain data. Sent to another window, or to the others in a meeting (`ToldShow`), it shows the same there. For whoever speaks
// there are `paintNext`, `notesOf` and `progressOf`; `rehearse` prepares what comes with the next click.
export {
  arrivalOf, back, blank, currentSlide, goTo, isSettled, next, pause, point, progressOf, restsFor, resume, runCustomShow, slidesOfShow, startShow, stepsOfSlide, tick,
  type ShowClick, type ShowOptions, type ShowPlace, type ShowPointer, type ShowProgress, type ShowState,
} from './state.ts';
export { click, follow, pointAt, type ShowSpot } from './point.ts';
export { playing, playingBeside, withFilms, type Playing, type Sound } from './media.ts';
export { paintNext, paintShow, rehearse } from './paint.ts';
export { notesOf } from '../resolve/index.ts';
export { Players } from './players.ts';
export { isToldShow, shifted, type ToldShow } from './told.ts';
