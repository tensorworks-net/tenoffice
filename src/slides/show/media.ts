// The films and sounds of a show: which are to be heard and seen at a moment, and how far they are. Whoever plays them
// (see players.ts) has only to follow.
import { entryOf } from '../../core/entries.ts';
import type { Drawing, Picture } from '../../core/drawing/model.ts';
import { everyDrawing } from '../../core/drawing/edit/ids.ts';
import type { Presentation, Slide, TimeNode, Timing } from '../model.ts';
import { stateOf } from '../animate/scene.ts';
import type { MediaState } from '../animate/state.ts';
import { actsAt } from '../animate/timeline.ts';
import { remember } from '../resolve/remember.ts';
import { currentSlide, momentOf, timeOf, type ShowState } from './state.ts';

export interface Playing {
  readonly id: string;                     // the same for as long as it is the same one, across slides too
  readonly kind: 'video' | 'audio';
  readonly media?: string;                 // in the presentation's
  readonly url?: string;                   // or somewhere else
  readonly shape?: string;                 // the picture that it is shown by
  readonly poster?: string;                // the media of that picture, for as long as there is no other
  readonly at: number;                     // seconds into it. It may be shorter, and then it is over
  readonly cutOff?: number;                // so many seconds at its end are not played
  readonly fadeOut?: number;               // seconds before that end in which it dies away
  readonly isPaused: boolean;
  readonly loop: boolean;
  readonly volume: number;                 // 0 to 1
  readonly fullScreen?: boolean;
}

// One that goes on when the show has left its slide.
export interface Sound extends Pick<Playing, 'id' | 'media' | 'url' | 'loop' | 'volume'> {
  readonly began: number;
  readonly slides?: number;                // for so many more. Absent: until the next one, as the sound of a transition does
}

interface Player { readonly picture: Picture; readonly node?: TimeNode; readonly isTriggered: boolean }

const playersOf = remember((slide: Slide): ReadonlyMap<string, Player> => {
  const nodes = new Map<string, TimeNode>(), triggers = new Set<string>();
  const visit = (node: TimeNode): void => {
    if ((node.type === 'audio' || node.type === 'video') && node.target?.shape !== undefined) nodes.set(node.target.shape, node);
    if (node.nodeType === 'interactiveSeq') for (const { target } of node.start ?? []) if (target?.shape !== undefined) triggers.add(target.shape);
    node.children?.forEach(visit);
  };
  if (slide.timing?.root) visit(slide.timing.root);
  const result = new Map<string, Player>();
  for (const drawing of everyDrawing(slide.shapes)) {
    if (drawing.type === 'picture' && drawing.media) result.set(drawing.id, { picture: drawing, isTriggered: triggers.has(drawing.id), ...(nodes.has(drawing.id) && { node: nodes.get(drawing.id)! }) });
  }
  return result;
});

// Whether a click on a drawing starts and stops it, though no animation says so.
export const isPlayer = (slide: Slide, drawing: Drawing): boolean => { const player = playersOf(slide).get(drawing.id); return player !== undefined && !player.isTriggered; };

export function playing(presentation: Presentation, state: ShowState, now: number): readonly Playing[] {
  const slide = currentSlide(presentation, state), time = timeOf(state, now), stands = state.paused !== undefined;
  const from: Playing[] = (state.sounds ?? []).map(({ began, slides: _, ...sound }) => ({ ...sound, kind: 'audio', at: time - began, isPaused: stands }));
  if (!slide) return from;
  const players = playersOf(slide), media = players.size ? stateOf(presentation, slide, momentOf(presentation, state, now)).media : {};
  const own = [...players].flatMap(([shape, { picture, node, isTriggered }]): Playing[] => {
    const now = isTriggered ? entryOf(media, shape) : toggled(entryOf(media, shape), state, shape, time), { kind, media: id, url, start = 0, end, fadeIn = 0, fadeOut } = picture.media!;
    if (!now || (id === undefined && url === undefined)) return [];
    const { volume = 1, muted, fullScreen, narration } = node?.media ?? {};
    if (narration && presentation.show?.narration === false) return [];
    return [{
      id: `${slide.id} ${shape}`, kind, ...(id !== undefined ? { media: id } : { url: url! }), shape, poster: picture.image.media, at: start + now.at, isPaused: stands || !now.playing, loop: node?.repeat === 'indefinite',
      volume: muted ? 0 : volume * (now.at < fadeIn ? now.at / fadeIn : 1), ...(end && { cutOff: end }), ...(fadeOut && { fadeOut }), ...(fullScreen && { fullScreen }),
    }];
  });
  return [...from, ...own, ...soundsOfEffects(presentation, slide, state, now, stands)];
}

// Clicks on the picture itself, in files that do not say what they do: start, stop, go on.
function toggled(media: MediaState | undefined, { clicks }: ShowState, shape: string, now: number): MediaState | undefined {
  let result = media;
  for (const click of clicks) {
    if (click.shape !== shape) continue;
    const since = now - click.at;
    result = result?.playing ? { ...result, playing: false, at: Math.max(0, result.at - since) } : { playing: true, at: (result?.at ?? 0) + since };
  }
  return result;
}

function soundsOfEffects(presentation: Presentation, slide: Slide, state: ShowState, now: number, isPaused: boolean): Playing[] {
  if (!hasSounds(slide.timing)) return [];
  return [...actsAt(slide.timing, momentOf(presentation, state, now))].flatMap(({ node, target, since }, i): Playing[] => {
    const { media, url } = node.type === 'audio' ? target?.sound ?? {} : {};
    if (media === undefined && url === undefined) return [];
    return [{ id: `${slide.id} ${i} ${media ?? url}`, kind: 'audio', ...(media !== undefined ? { media } : { url: url! }), at: since, isPaused, loop: false, volume: node.media?.volume ?? 1 }];
  });
}
const hasSounds = (timing: Timing | undefined): boolean => timing?.root !== undefined && soundful(timing.root);
const soundful = remember((node: TimeNode): boolean => node.target?.sound !== undefined || [...node.children ?? [], ...node.followers ?? []].some(soundful));

// What goes on to be heard when a show leaves a slide for another one.
export function soundsAfter(presentation: Presentation, state: ShowState, to: Slide | undefined, now: number): readonly Sound[] {
  const slide = currentSlide(presentation, state), sound = to?.transition?.sound, time = timeOf(state, now);
  if (!to) return [];
  const before = (state.sounds ?? []).flatMap((one): Sound[] => (one.slides === undefined ? (sound ? [] : [one]) : one.slides > 1 ? [{ ...one, slides: one.slides - 1 }] : []));
  const left = slide ? playing(presentation, state, now).flatMap(({ id, media, url, shape, at, isPaused, loop, volume }): Sound[] => {
    const slides = shape === undefined ? 0 : playersOf(slide).get(shape)?.node?.media?.slides ?? 1;
    return isPaused || slides <= 1 ? [] : [{ id, loop, volume, began: time - at, slides: slides - 1, ...(media !== undefined && { media }), ...(url !== undefined && { url }) }];
  }) : [];
  return [...before, ...left, ...(sound && sound !== 'stop' ? [{ id: `${to.id} ${now}`, media: sound.media, loop: sound.loop ?? false, volume: 1, began: now }] : [])];
}
