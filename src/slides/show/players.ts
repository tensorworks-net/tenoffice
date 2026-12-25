// The films and sounds of a show in a browser: an element for each, that follows what `playing` says.
//
//   players.follow(presentation, playing(presentation, state, now));   // whenever the state has changed
//   paintScene(context, scene, { images: players.with(images) });      // films are painted as pictures that change
import { entryOf } from '../../core/entries.ts';
import type { Images, LoadedImage } from '../../core/paint/images.ts';
import type { Presentation } from '../model.ts';
import type { Playing } from './media.ts';

export interface PlayersOptions {
  readonly isMuted?: boolean;              // for a second window, such as the presenter's own
  readonly resolve?: (url: string) => string | undefined; // where to get what is not in the file. Default: nowhere, for whoever made the file would hear of it
}

interface Player {
  readonly element: HTMLMediaElement;
  readonly address?: string;               // of the file's own media, to be given back
  what: Playing;
}

const FAR = 1;                             // seconds that a player may be off: to put it right is seen and heard

export class Players {
  readonly #players = new Map<string, Player>();
  readonly #options: PlayersOptions;
  constructor(options: PlayersOptions = {}) { this.#options = options; }

  follow(presentation: Presentation, all: readonly Playing[]): void {
    const wanted = new Set(all.map(({ id }) => id));
    for (const [id, player] of this.#players) if (!wanted.has(id)) this.#end(id, player);
    for (const what of all) {
      const player = this.#players.get(what.id) ?? this.#open(presentation, what);
      if (!player) continue;
      this.#players.set(what.id, player);
      player.what = what;
      this.#set(player);
    }
  }

  // Whether a film goes on, and so has to be painted again and again.
  get isMoving(): boolean {
    return [...this.#players.values()].some(({ element, what }) => what.kind === 'video' && !element.paused && !element.ended);
  }

  // The pictures for painting with the present ones of films, each under the id of its media. Until a film has one, it is
  // the picture that stands for it.
  with(images: Images): Images {
    const films = [...this.#players.values()].flatMap(({ element, what }): [string, LoadedImage][] => {
      const id = what.media ?? what.url!, still = what.poster === undefined ? undefined : images.get(what.poster);
      if (!(element instanceof HTMLVideoElement)) return [];
      const { videoWidth: width, videoHeight: height } = element;
      if (element.readyState < HTMLMediaElement.HAVE_CURRENT_DATA || !width) return still ? [[id, still]] : [];
      Object.assign(element, { width, height });
      return [[id, { width, height, source: element, isFilm: true, media: { type: 'video/*', data: new Uint8Array() } }]];
    });
    return films.length ? new Map([...images, ...films]) : images;
  }

  stop(): void {
    for (const [id, player] of this.#players) this.#end(id, player);
  }

  #open({ media }: Presentation, what: Playing): Player | undefined {
    const file = what.media === undefined ? undefined : entryOf(media, what.media), source = file ? URL.createObjectURL(new Blob([file.data.slice()], { type: file.type })) : what.url && this.#options.resolve?.(what.url);
    if (!source) return undefined;
    const element = document.createElement(what.kind);
    Object.assign(element, { src: source, preload: 'auto', playsInline: true, muted: this.#options.isMuted ?? false });
    return { element, what, ...(file && { address: source }) };
  }

  #set({ element, what: { at, isPaused, loop, volume, cutOff, fadeOut } }: Player): void {
    const { duration } = element, end = (Number.isFinite(duration) ? duration : Infinity) - (cutOff ?? 0), place = loop && end < Infinity ? at % end : at;
    element.loop = loop;
    element.volume = Math.min(1, Math.max(0, volume * (fadeOut && end - place < fadeOut ? (end - place) / fadeOut : 1)));
    if (Math.abs(element.currentTime - place) > (isPaused ? 0.05 : FAR) && place < end) element.currentTime = place;
    if (isPaused || place >= end) element.pause();
    // A page may only be heard once somebody has clicked in it. Until then a film goes without its sound.
    else if (element.paused) element.play().catch((error: unknown) => {
      if (!(error instanceof DOMException) || error.name !== 'NotAllowedError' || element.muted) return;
      element.muted = true;
      element.play().catch(() => {});
    });
  }

  #end(id: string, { element, address }: Player): void {
    element.pause();
    element.removeAttribute('src');
    element.load();
    if (address !== undefined) URL.revokeObjectURL(address);
    this.#players.delete(id);
  }
}
