// A show that others follow on machines of their own: what they are told of it, and what that is there. Their clocks say another time, so
// what is told says when it was so, and how far the two are apart is known from when it comes.
import { between, either, listOf, objectOf, only, TEXT, whole } from '../../core/edit/shapes/shape.ts';
import type { ShowSettings } from '../model.ts';
import type { Sound } from './media.ts';
import type { ShowClick, ShowPointer, ShowState } from './state.ts';

// Plain data.
export interface ToldShow {
  readonly state: ShowState;
  readonly now: number;                    // by the clock that the times in it are of
}

const TIME = between(-1e12, 1e12), COUNT = whole(0, 1e9), SHARE = between(0, 1e6);
const SLIDES = either(objectOf<{ readonly from: number; readonly to: number }>({ from: COUNT, to: COUNT }, {}), objectOf<{ readonly show: string }>({ show: TEXT }, {})) as ReturnType<typeof objectOf<ShowSettings['slides'] & {}>>;
const STATE = objectOf<ShowState>({ began: TIME, clicks: listOf(objectOf<ShowClick>({ at: TIME }, { shape: TEXT })), started: TIME, seed: TIME, viewed: listOf(TEXT) }, {
  slide: TEXT, from: objectOf<ShowState['from'] & {}>({ slide: TEXT, step: COUNT }, {}), slides: SLIDES, position: COUNT, viewedPosition: COUNT, screen: only('black', 'white'), paused: TIME,
  returns: objectOf<ShowState['returns'] & {}>({}, { slide: TEXT, slides: SLIDES, position: COUNT }), pointer: objectOf<ShowPointer>({ x: TIME, y: TIME }, {}),
  sounds: listOf(objectOf<Sound>({ id: TEXT, volume: between(0, 1), began: TIME }, { media: TEXT, url: TEXT, from: SHARE, cutOff: SHARE, fadeOut: SHARE, slides: COUNT })),
});
const TOLD = objectOf<ToldShow>({ state: STATE, now: TIME }, {});

// Whether something that has come from elsewhere is one.
export const isToldShow = (value: unknown): value is ToldShow => TOLD.is(value);

// The same show by a clock that is so many seconds ahead of the one it was told by.
export function shifted(state: ShowState, by: number): ShowState {
  const { began, started, clicks, sounds, paused } = state;
  return {
    ...state, began: began + by, started: started + by, clicks: clicks.map((click) => ({ ...click, at: click.at + by })),
    ...(sounds && { sounds: sounds.map((sound) => ({ ...sound, began: sound.began + by })) }), ...(paused !== undefined && { paused: paused + by }),
  };
}
