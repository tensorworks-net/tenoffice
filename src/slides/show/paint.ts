// What a show looks like at a moment, and what comes with the next click.
import type { Scene } from '../../core/paint/scene.ts';
import { rectPath, solid } from '../../core/paint/scene.ts';
import type { Drawing } from '../../core/drawing/model.ts';
import { paintPassage } from '../animate/passage.ts';
import { paintState, stateOf } from '../animate/scene.ts';
import { transitionSeconds } from '../animate/transition.ts';
import type { SlideEnvironment } from '../layout/environment.ts';
import { paintSlide } from '../layout/paint.ts';
import type { Presentation, Slide } from '../model.ts';
import { remember } from '../resolve/remember.ts';
import { playing } from './media.ts';
import { currentSlide, momentOf, next, passageOf, timeOf, type ShowState } from './state.ts';

export function paintShow(presentation: Presentation, state: ShowState, now: number, environment: SlideEnvironment): Scene {
  const slide = currentSlide(presentation, state), time = timeOf(state, now);
  if (!slide || state.screen) return [{ type: 'path', path: rectPath({ x: 0, y: 0, width: presentation.width, height: presentation.height }), fill: solid(state.screen === 'white' ? [255, 255, 255, 1] : [0, 0, 0, 1]) }];
  const transition = passageOf(presentation, state, slide), since = time - state.began, shown = withFilms(slide, filmsOn(presentation, state, time));
  if (transition && since < transitionSeconds(transition)) return paintPassage(presentation, presentation.slides.find(({ id }) => id === state.from?.slide), shown, since, environment, state.from?.step);
  return paintNow(presentation, shown, state, time, environment);
}

const paintNow = (presentation: Presentation, slide: Slide, state: ShowState, now: number, environment: SlideEnvironment): Scene =>
  (presentation.show?.animation === false || !slide.timing?.root ? paintSlide(presentation, slide, environment) : paintState(presentation, slide, stateOf(presentation, slide, momentOf(presentation, state, now), environment), environment));

// What the next click brings, when all of it has come to rest: the present slide with one more animation, or the next one
// as it begins. Nothing at the end.
export function paintNext(presentation: Presentation, state: ShowState, environment: SlideEnvironment): Scene | undefined {
  const { began } = state, now = Math.max(began, ...state.clicks.map(({ at }) => at)) + 1e4, { screen: _, paused: __, ...going } = state, after = next(presentation, going, now), slide = currentSlide(presentation, after);
  return slide && paintNow(presentation, slide, after, now + 1e4, environment);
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
