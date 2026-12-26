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
  readonly onPicture?: () => void;         // told that a film that stands has another picture now, to be painted
  readonly resolve?: (url: string) => string | undefined; // where to get what is not in the file. Default: nowhere, for whoever made the file would hear of it
}

interface Player {
  readonly element: HTMLMediaElement;
  readonly address?: string;               // of the file's own media, to be given back
  what: Playing;
  told: number;                            // when that was so
  still?: HTMLCanvasElement;               // its last picture, for as long as it looks for another place
  isHushed?: boolean;                      // the page may not be heard yet
}

const FAR = 1;                             // seconds that a player may be off: to put it right is seen and heard
const SOON = 0.2;                          // seconds after its beginning
const OFTEN = 40;                          // milliseconds: how finely sound comes and goes
const seconds = (): number => performance.now() / 1000;

// WebKit says so of a film that has not begun, and paints nothing.
const hasPicture = (element: HTMLMediaElement): element is HTMLVideoElement => element instanceof HTMLVideoElement && element.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA && element.videoWidth > 0 && element.currentTime > 0;
const painted = (source: HTMLVideoElement | HTMLCanvasElement): LoadedImage => ({ width: source.width, height: source.height, source, isFilm: true, media: { type: 'video/*', data: new Uint8Array() } });

const endOf = ({ element: { duration }, what: { cutOff = 0 } }: Player): number => (Number.isFinite(duration) ? duration : Infinity) - cutOff;

function keep(player: Player, { videoWidth: width, videoHeight: height }: HTMLVideoElement): void {
  player.still ??= document.createElement('canvas');
  Object.assign(player.still, { width, height }).getContext('2d')?.drawImage(player.element as HTMLVideoElement, 0, 0);
}

export class Players {
  readonly #players = new Map<string, Player>();
  readonly #options: PlayersOptions;
  #timer: ReturnType<typeof setInterval> | undefined;
  constructor(options: PlayersOptions = {}) { this.#options = options; }

  follow(presentation: Presentation, all: readonly Playing[]): void {
    const wanted = new Set(all.map(({ id }) => id));
    for (const [id, player] of this.#players) if (!wanted.has(id)) this.#end(id, player);
    for (const what of all) {
      const player = this.#players.get(what.id) ?? this.#open(presentation, what);
      if (!player) continue;
      this.#players.set(what.id, player);
      Object.assign(player, { what, told: seconds() });
      this.#set(player);
    }
    this.#watch();
  }

  // Whether a film goes on, and so has to be painted again and again.
  get isMoving(): boolean {
    return [...this.#players.values()].some(({ element, what }) => what.kind === 'video' && !element.paused && !element.ended);
  }

  // The pictures for painting with the present ones of films, each under the id of its media. Until a film has one, it is
  // the picture that stands for it.
  with(images: Images): Images {
    const films = [...this.#players.values()].flatMap((player): [string, LoadedImage][] => {
      const { element, still, what } = player;
      const id = what.media ?? what.url!, poster = what.poster === undefined ? undefined : images.get(what.poster);
      if (!(element instanceof HTMLVideoElement)) return [];
      if (!hasPicture(element)) return still ? [[id, painted(still)]] : poster ? [[id, poster]] : [];
      if (what.loop && element.currentTime - (what.from ?? 0) < SOON) keep(player, element); // whenever it begins again it has none for a moment
      const { videoWidth: width, videoHeight: height } = element;
      return [[id, painted(Object.assign(element, { width, height }))]];
    });
    return films.length ? new Map([...images, ...films]) : images;
  }

  stop(): void {
    for (const [id, player] of this.#players) this.#end(id, player);
    this.#watch();
  }

  // Fades, and ends that are not those of the file, are nothing that a browser does by itself.
  #watch(): void {
    const isNeeded = [...this.#players.values()].some(({ what: { isPaused, from, cutOff, fadeIn, fadeOut } }) => !isPaused && (from || cutOff || fadeIn || fadeOut));
    if (isNeeded === (this.#timer !== undefined)) return;
    if (isNeeded) this.#timer = setInterval(() => { for (const player of this.#players.values()) this.#set(player); }, OFTEN);
    else { clearInterval(this.#timer); this.#timer = undefined; }
  }

  #open({ media }: Presentation, what: Playing): Player | undefined {
    const file = what.media === undefined ? undefined : entryOf(media, what.media), source = file ? URL.createObjectURL(new Blob([file.data.slice()], { type: file.type })) : what.url && this.#options.resolve?.(what.url);
    if (!source) return undefined;
    const element = document.createElement(what.kind);
    Object.assign(element, { src: source, preload: 'auto', playsInline: true, muted: this.#options.isMuted ?? false });
    const player: Player = { element, what, told: seconds(), ...(file && { address: source }) };
    element.addEventListener('loadedmetadata', () => { this.#set(player); }); // now it is known how long it is
    for (const event of ['loadeddata', 'seeked'] as const) element.addEventListener(event, () => { if (what.kind === 'video' && element.paused) this.#options.onPicture?.(); });
    return player;
  }

  #set(player: Player): void {
    const { element, told, what: { at, isPaused, loop, volume, from = 0, cutOff = 0, fadeIn, fadeOut } } = player;
    const end = endOf(player), length = end - from, since = at - from + (isPaused ? 0 : seconds() - told), laps = loop && length > 0 && length < Infinity;
    const place = from + (laps ? since % length : since), isLate = place >= end && element.currentTime < end && !element.ended && place < end + FAR; // it may still get there
    element.loop = loop && !from && !cutOff;
    const much = isPaused && !element.played.length ? 0.05 : FAR, now = element.currentTime;
    if (place < end && (Math.abs(now - place) > much || now < from - 0.05 || now >= end || (element.ended && loop))) {
      if (hasPicture(element)) keep(player, element);
      element.currentTime = place;
    }
    const here = element.currentTime, fade = Math.min(fadeIn ? (here - from) / fadeIn : 1, fadeOut ? (end - here) / fadeOut : 1);
    element.volume = Math.min(1, Math.max(0, volume * Math.min(1, Math.max(0, fade))));
    if (player.isHushed && navigator.userActivation?.hasBeenActive) { player.isHushed = false; element.muted = this.#options.isMuted ?? false; }
    if (isPaused || (place >= end && !isLate)) element.pause();
    // A page may only be heard once somebody has clicked in it. Until then a film goes without its sound.
    else if (element.paused && !element.ended) element.play().catch((error: unknown) => {
      if (!(error instanceof DOMException) || error.name !== 'NotAllowedError' || element.muted) return;
      Object.assign(player, { isHushed: true });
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
