// The films and sounds of a show: which are to be heard and seen at a moment, and how far they are. Whoever plays them
// (see players.ts) has only to follow. Beside a show, where a slide is looked at or edited, only what people click on plays.
import { entryOf } from '../../core/entries.ts';
import type { Drawing, Picture } from '../../core/drawing/model.ts';
import { everyDrawing } from '../../core/drawing/edit/ids.ts';
import type { Presentation, Slide, TimeNode } from '../model.ts';
import { timingOf } from '../animate/inherited.ts';
import { stateOf } from '../animate/scene.ts';
import type { MediaState } from '../animate/state.ts';
import { actsAt, bookmarkOf } from '../animate/timeline.ts';
import { remember } from '../resolve/remember.ts';
import { currentSlide, momentOf, timeOf, type ShowClick, type ShowState } from './state.ts';

export interface Playing {
  readonly id: string;                     // the same for as long as it is the same one, across slides too
  readonly kind: 'video' | 'audio';
  readonly media?: string;                 // in the presentation's
  readonly url?: string;                   // or somewhere else
  readonly shape?: string;                 // the picture that it is shown by
  readonly poster?: string;                // the media of that picture, for as long as there is no other
  readonly at: number;                     // seconds into it. It may be shorter, and then it is over
  readonly from?: number;                  // where it begins, and begins again
  readonly cutOff?: number;                // so many seconds at its end are not played
  readonly fadeIn?: number;                // seconds in which it comes up
  readonly fadeOut?: number;               // seconds before that end in which it dies away
  readonly isPaused: boolean;
  readonly loop: boolean;
  readonly volume: number;                 // 0 to 1, between the fades
  readonly fullScreen?: boolean;           // for as long as it plays
}

// One that goes on when the show has left its slide.
export interface Sound extends Pick<Playing, 'id' | 'media' | 'url' | 'loop' | 'volume' | 'from' | 'cutOff' | 'fadeOut'> {
  readonly began: number;
  readonly slides?: number;                // for so many more. Absent: until the next one, as the sound of a transition does
}

interface Player { readonly picture: Picture; readonly node?: TimeNode; readonly isTriggered: boolean; readonly bookmarks: readonly string[] } // those that something waits for

const playersOf = remember((slide: Slide): ReadonlyMap<string, Player> => {
  const nodes = new Map<string, TimeNode>(), triggers = new Set<string>(), bookmarks = new Map<string, string[]>();
  const visit = (node: TimeNode): void => {
    if ((node.type === 'audio' || node.type === 'video') && node.target?.shape !== undefined) nodes.set(node.target.shape, node);
    if (node.nodeType === 'interactiveSeq') for (const { target: { shape, bookmark } = {} } of node.start ?? []) {
      if (shape === undefined) continue;
      if (bookmark === undefined) triggers.add(shape);
      else bookmarks.set(shape, [...bookmarks.get(shape) ?? [], bookmark]);
    }
    node.children?.forEach(visit);
  };
  if (slide.timing?.root) visit(slide.timing.root);
  const result = new Map<string, Player>();
  for (const drawing of everyDrawing(slide.shapes)) {
    if (drawing.type === 'picture' && drawing.media) result.set(drawing.id, { picture: drawing, isTriggered: triggers.has(drawing.id), bookmarks: bookmarks.get(drawing.id) ?? [], ...(nodes.has(drawing.id) && { node: nodes.get(drawing.id)! }) });
  }
  return result;
});

// Whether a click on a drawing starts and stops it, though no animation says so.
export const isPlayer = (slide: Slide, shape: string): boolean => { const player = playersOf(slide).get(shape); return player !== undefined && !player.isTriggered; };

export function playing(presentation: Presentation, state: ShowState, now: number): readonly Playing[] {
  const slide = currentSlide(presentation, state), time = timeOf(state, now), stands = state.paused !== undefined;
  const from: Playing[] = (state.sounds ?? []).map(({ began, slides: _, ...sound }) => ({ ...sound, kind: 'audio', at: time - began, isPaused: stands }));
  if (!slide) return from;
  const own = mediaOn(presentation, slide, state, now).flatMap(([player, media]) => (player.node?.media?.narration && presentation.show?.narration === false ? [] : played(slide, player, media, stands)));
  return [...from, ...own, ...soundsOfEffects(presentation, slide, state, now, stands)];
}

// Beside a show: `clicks` on the pictures of films and sounds start them and stop them again.
export const playingBeside = (slide: Slide, clicks: readonly ShowClick[], now: number): readonly Playing[] => [...playersOf(slide)].flatMap(([shape, player]) => {
  const media = toggled(undefined, clicks, shape, now);
  return media ? played(slide, player, media, false) : [];
});

function mediaOn(presentation: Presentation, slide: Slide, state: ShowState, now: number): (readonly [Player, MediaState])[] {
  const players = playersOf(slide), media = players.size ? stateOf(presentation, slide, momentOf(presentation, state, now)).media : {}, time = timeOf(state, now);
  return [...players].flatMap(([shape, player]) => {
    const own = player.isTriggered ? entryOf(media, shape) : toggled(entryOf(media, shape), state.clicks, shape, time);
    return own ? [[player, own] as const] : [];
  });
}

function played(slide: Slide, { picture, node }: Player, now: MediaState, stands: boolean): Playing[] {
  const { kind, media: id, url, start = 0, end, fadeIn, fadeOut } = picture.media!, { volume = 1, muted, fullScreen } = node?.media ?? {};
  if (id === undefined && url === undefined) return [];
  return [{
    id: `${slide.id} ${picture.id}`, kind, ...(id !== undefined ? { media: id } : { url: url! }), shape: picture.id, poster: picture.image.media, at: start + now.at, isPaused: stands || !now.playing,
    loop: node?.repeat === 'indefinite', volume: muted ? 0 : volume, ...(start && { from: start }), ...(end && { cutOff: end }), ...(fadeIn && { fadeIn }), ...(fadeOut && { fadeOut }),
    ...(fullScreen && !isOver(now) && { fullScreen }),
  }];
}
const isOver = ({ at, length = Infinity }: MediaState): boolean => at >= length;

// Clicks on the picture itself, in files that do not say what they do: start, stop, go on.
function toggled(media: MediaState | undefined, clicks: readonly ShowClick[], shape: string, now: number): MediaState | undefined {
  let result = media;
  for (const click of clicks) {
    if (click.shape !== shape) continue;
    const since = now - click.at;
    result = result?.playing ? { ...result, playing: false, at: Math.max(0, result.at - since) } : { ...result, playing: true, at: (result?.at ?? 0) + since, since };
  }
  return result;
}

// ---- bookmarks ----

export interface Reached { readonly trigger: string; readonly at: number }

// The bookmarks that something waits for, and when what is playing now gets there, or got there on its way.
export function bookmarksIn(presentation: Presentation, state: ShowState, now: number): readonly Reached[] {
  const slide = currentSlide(presentation, state), time = timeOf(state, now);
  if (!slide || state.paused !== undefined || ![...playersOf(slide).values()].some(({ bookmarks }) => bookmarks.length)) return [];
  return mediaOn(presentation, slide, state, now).flatMap(([{ picture, bookmarks }, { playing, at, since = 0, length = Infinity }]) => (!playing ? [] : bookmarks.flatMap((name) => {
    const { start = 0, bookmarks: all = [] } = picture.media!, place = (all.find((one) => one.name === name)?.at ?? -Infinity) - start;
    return place >= at - since - 1e-6 && place <= length ? [{ trigger: bookmarkOf(picture.id, name), at: time + place - at }] : [];
  })));
}

// ---- films in their pictures ----

// The slide with films instead of the pictures that stand for them. The image has the id of the film's media then, and whoever
// paints has its present picture under that (see players.ts).
export const withFilms = (slide: Slide, all: readonly Playing[]): Slide =>
  filmed(slide, JSON.stringify([...hiddenUntilPlayed(slide).map((shape) => [shape, null]), ...all.flatMap(({ kind, shape, media, url }) => (kind === 'video' && shape !== undefined ? [[shape, media ?? url]] : []))]));
const filmed = remember((slide: Slide, films: string): Slide => {
  const by = new Map(JSON.parse(films) as [string, string | null][]);
  return by.size ? { ...slide, shapes: replaced(slide.shapes, (drawing) => {
    const film = by.get(drawing.id), { crop: _, svg: __, changes: ___, ...image } = drawing.image;
    return film === undefined ? [drawing] : film === null ? [] : [{ ...drawing, image: { ...image, media: film } }];
  }) } : slide;
});
const replaced = (drawings: readonly Drawing[], change: (picture: Picture) => readonly Picture[]): readonly Drawing[] =>
  drawings.flatMap((drawing): readonly Drawing[] => (drawing.type === 'group' ? [{ ...drawing, children: replaced(drawing.children, change) }] : drawing.type === 'picture' ? change(drawing) : [drawing]));
const hiddenUntilPlayed = remember((slide: Slide): readonly string[] => [...playersOf(slide).values()].flatMap(({ picture, node }) => (node?.media?.showWhenStopped === false ? [picture.id] : [])));

// ---- sounds of effects and transitions ----

function soundsOfEffects(presentation: Presentation, slide: Slide, state: ShowState, now: number, isPaused: boolean): Playing[] {
  const timing = timingOf(slide, presentation);
  if (!timing?.root || !soundful(timing.root)) return [];
  return [...actsAt(timing, momentOf(presentation, state, now))].flatMap(({ node, target, since }, i): Playing[] => {
    const { media, url } = node.type === 'audio' ? target?.sound ?? {} : {};
    if (media === undefined && url === undefined) return [];
    return [{ id: `${slide.id} ${i} ${media ?? url}`, kind: 'audio', ...(media !== undefined ? { media } : { url: url! }), at: since, isPaused, loop: false, volume: node.media?.volume ?? 1 }];
  });
}
const soundful = remember((node: TimeNode): boolean => node.target?.sound !== undefined || [...node.children ?? [], ...node.followers ?? []].some(soundful));

// What goes on to be heard when a show leaves a slide for another one.
export function soundsAfter(presentation: Presentation, state: ShowState, to: Slide | undefined, now: number): readonly Sound[] {
  const slide = currentSlide(presentation, state), sound = to?.transition?.sound, time = timeOf(state, now);
  if (!to) return [];
  const before = (state.sounds ?? []).flatMap((one): Sound[] => (one.slides === undefined ? (sound ? [] : [one]) : one.slides > 1 ? [{ ...one, slides: one.slides - 1 }] : []));
  const left = slide ? playing(presentation, state, now).flatMap(({ id, media, url, shape, at, isPaused, loop, volume, from, cutOff, fadeOut }): Sound[] => {
    const slides = shape === undefined ? 0 : playersOf(slide).get(shape)?.node?.media?.slides ?? 1;
    return isPaused || slides <= 1 ? [] : [{ id, loop, volume, began: time - at, slides: slides - 1, ...(media !== undefined && { media }), ...(url !== undefined && { url }), ...(from && { from }), ...(cutOff && { cutOff }), ...(fadeOut && { fadeOut }) }];
  }) : [];
  return [...before, ...left, ...(sound && sound !== 'stop' ? [{ id: `${to.id} ${now}`, media: sound.media, loop: sound.loop ?? false, volume: 1, began: now }] : [])];
}
