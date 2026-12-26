// What stands in the document's lists for shapes and texts to refer to: links, embedded documents, videos, sounds and
// macros. The opposite of objects.ts and macros.ts.
import type { Media, OfficeDocument, Warning } from '../../core/document/document.ts';
import type { Drawing, MediaPlayback, ObjectFrame } from '../../core/drawing/model.ts';
import { entryOf } from '../../core/entries.ts';
import { pathOf } from '../../core/ole/addresses.ts';
import { bytes, concat, utf16, writeContainer, writeRecord } from '../../core/ole/records.ts';
import { isCfb, writeCfb } from '../../core/package/cfb.ts';
import { zlib } from '../../core/package/deflate.ts';
import type { Hyperlink } from '../../core/text/properties.ts';
import type { CustomShow } from '../model.ts';
import { macrosOf } from './macros.ts';
import { T } from './names.ts';
import { FOLLOWS, ICON, JUMPS, LINKED_JUMPS, packedAs, TO } from './objects.ts';
import type { Parts } from './write-file.ts';

export interface Target { readonly number: number; readonly position: number } // a slide: its id in the file, its place from 1

export interface ObjectContext {
  readonly parts: Parts;
  readonly media: Readonly<Record<string, Media>>;
  readonly shows: readonly CustomShow[];
  slide(id: string): Target | undefined;
  readonly warn: (warning: Warning) => void;
}

const string = (instance: number, text: string): Uint8Array => writeRecord(T.String, utf16(text), { instance });
const ACTION = { none: 0, macro: 1, program: 2, jump: 3, link: 4, ole: 5, media: 6, show: 7 } as const;
const NAME = 2, RETURN = 4, LINKED = { friendly: 0, target: 1, location: 3 } as const;

export class ObjectWriter {
  readonly #context: ObjectContext;
  readonly #listed: Uint8Array[] = [];
  readonly #sounds: Uint8Array[] = [];
  readonly #tips: Uint8Array[] = [];
  readonly #links = new Map<string, number>();
  readonly #known = new Map<string, number>();                 // sounds by their media
  readonly #warned = new Set<string>();
  #last = 0;

  constructor(context: ObjectContext) {
    this.#context = context;
  }

  #warn(message: string): void {
    if (this.#warned.has(message)) return;
    this.#warned.add(message);
    this.#context.warn({ message });
  }

  // ---- links and actions ----

  // The record for what a shape or some text does, on a click or when the pointer comes over it.
  action(link: Hyperlink, on: 'click' | 'hover' = 'click'): Uint8Array | undefined {
    const { action = '', url, anchor } = link, wanted = new URLSearchParams(action.split('?')[1] ?? '');
    const write = (kind: number, { reference = 0, verb = 0, jump = 0, flags = 0, to = 0xff, name }: Partial<Record<'reference' | 'verb' | 'jump' | 'flags' | 'to', number>> & { readonly name?: string }) =>
      writeContainer(T.Interactive, [writeRecord(T.InteractiveAtom, bytes('u4 u4 u1', 0, reference, kind, verb, jump, flags, to, 0, 0, 0)), ...(name === undefined ? [] : [string(NAME, name)])], on === 'hover' ? 1 : 0);
    const jump = JUMPS.indexOf(jumpOf(action));
    if (jump > 0) return write(ACTION.jump, { jump, to: Object.entries(LINKED_JUMPS).find(([, name]) => name === JUMPS[jump])?.[0] === undefined ? 0xff : jump - 1 });
    if (action.startsWith('ppaction://macro')) return write(ACTION.macro, { name: wanted.get('name') ?? '' });
    if (action.startsWith('ppaction://program')) return url ? write(ACTION.program, { name: pathOf(url) }) : undefined;
    if (action.startsWith('ppaction://ole')) return write(ACTION.ole, { verb: Number(wanted.get('verb')) & 255 });
    if (action.startsWith('ppaction://media')) return write(ACTION.media, {});
    if (action.startsWith('ppaction://customshow')) {
      const show = this.#context.shows.find(({ id }) => id === wanted.get('id'));
      return show && write(ACTION.show, { name: show.name, to: TO.customShow, flags: wanted.get('return') === 'true' ? RETURN : 0 });
    }
    const slide = !url && anchor !== undefined ? this.#context.slide(anchor) : undefined;
    if (slide) return write(ACTION.link, { reference: this.#link({ location: `${slide.number},${slide.position},Slide ${slide.position}`, friendly: `Slide ${slide.position}` }, link.tooltip), to: TO.slide });
    if (!url && anchor === undefined) return undefined;
    const [target = '', ...rest] = url?.startsWith('#') ? [url] : (url ?? '').split('#'), location = url === undefined ? anchor : rest.length ? rest.join('#') : undefined;
    const to = action.startsWith('ppaction://hlinkpres') ? TO.presentation : action.startsWith('ppaction://hlinkfile') ? TO.file : TO.url;
    return write(ACTION.link, { reference: this.#link({ ...(target && { target: pathOf(target) }), ...(location !== undefined && { location }), friendly: url ?? anchor! }, link.tooltip), to });
  }

  #link(names: Partial<Record<keyof typeof LINKED, string>>, tooltip: string | undefined): number {
    const key = JSON.stringify([names, tooltip]), known = this.#links.get(key);
    if (known !== undefined) return known;
    const id = ++this.#last, atom = writeRecord(T.ExHyperlinkAtom, bytes('u4', id));
    this.#links.set(key, id);
    this.#listed.push(writeContainer(T.ExHyperlink, [atom, ...(['friendly', 'target', 'location'] as const).flatMap((name) => (names[name] === undefined ? [] : [string(LINKED[name], names[name])]))]));
    if (tooltip) this.#tips.push(writeContainer(T.ExHyperlink9, [atom, string(0, tooltip), writeRecord(T.ExHyperlinkFlags, bytes('u4', 1))]));
    return id;
  }

  // ---- sounds ----

  // The number of a sound, or 0 for one that cannot be in the file: only WAV and AIFF can.
  sound(media: string, name?: string): number {
    const known = this.#known.get(media), medium = entryOf(this.#context.media, media);
    if (known !== undefined) return known;
    const extension = medium && SOUNDS.find(([type]) => type.test(medium.type))?.[1];
    if (!medium?.data?.length || !extension) {
      this.#warn('A sound was left out: a .ppt file can only have those of the types WAV and AIFF');
      return 0;
    }
    const id = this.#sounds.length + 1;
    this.#known.set(media, id);
    this.#sounds.push(writeContainer(T.Sound, [string(0, name ?? medium.name ?? `Sound ${id}`), string(1, extension), string(2, String(id)), writeRecord(T.SoundData, medium.data)]));
    return id;
  }

  // What a picture stands for. Undefined if old versions have no way to say it: the DrawingML beside the shape does.
  playback({ kind, media, url }: MediaPlayback): number | undefined {
    if (url === undefined && kind === 'video') this.#warn('A video in the file can only be played by programs that know the DrawingML in it; others show its picture');
    const sound = url === undefined && kind === 'audio' && media !== undefined ? this.sound(media) : 0;
    if (url === undefined && !sound) return undefined;
    const id = ++this.#last, atom = writeRecord(T.ExMedia, bytes('u4 u2 u2', id, 0, 0));
    if (url === undefined) this.#listed.push(writeContainer(T.ExWavEmbedded, [atom, writeRecord(T.ExWavEmbeddedAtom, bytes('u4', sound, 0), { version: 1, instance: 1 })]));
    else if (kind === 'video') this.#listed.push(writeContainer(/\.avi$/i.test(url) ? T.ExAviMovie : T.ExMciMovie, [writeContainer(T.ExVideo, [atom, string(0, pathOf(url))])]));
    else this.#listed.push(writeContainer(/\.midi?$/i.test(url) ? T.ExMidi : T.ExWavLink, [atom, string(0, pathOf(url))]));
    return id;
  }

  // Whether the lists say all there is of what a picture plays, and of a document in a shape: they do of one that was read from such lists.
  saysAll(drawing: Drawing): boolean {
    const { media } = this.#context;
    if (drawing.type === 'object') {
      const data = drawing.data === undefined || drawing.url !== undefined || drawing.instead ? undefined : entryOf(media, drawing.data)?.data;
      return data !== undefined && packedAs(data) !== undefined;
    }
    if (drawing.type !== 'picture' || !drawing.media) return true;
    const { kind, media: played, url, ...more } = drawing.media, medium = played === undefined ? undefined : entryOf(media, played);
    return !Object.values(more).some((value) => value !== undefined) && (url !== undefined || (kind === 'audio' && medium !== undefined && SOUNDS.some(([type]) => type.test(medium.type))));
  }

  // ---- embedded documents and macros ----

  object({ program = '', label, data, icon, follows }: Pick<ObjectFrame, 'program' | 'label' | 'data' | 'icon' | 'follows'>): number | undefined {
    const medium = data === undefined ? undefined : entryOf(this.#context.media, data);
    if (!medium?.data?.length) return undefined;
    const known = PROGRAMS.find(([name]) => name.test(program)), name = label || known?.[2], packed = packedAs(medium.data);
    const storage = () => compressed(isCfb(medium.data!) ? medium.data! : writeCfb({ clsid: known?.[3], entries: [['Package', medium.data!]] }));
    const id = ++this.#last, part = this.#context.parts.add(packed ? writeRecord(T.ExOleObjStg, packed, { instance: 1 }) : storage());
    this.#listed.push(writeContainer(T.ExOleEmbed, [
      writeRecord(T.ExOleEmbedAtom, bytes('u4 u4', FOLLOWS.indexOf(follows), 1)), writeRecord(T.ExOleObj, bytes('u4', icon ? ICON : 1, 0, id, known?.[1] ?? 0, part, 0), { version: 1 }),
      ...(name ? [string(1, name)] : []), ...(program ? [string(2, program)] : []), ...(name ? [string(3, name)] : []),
    ]));
    return id;
  }

  macros(kept: OfficeDocument['kept']): Uint8Array | undefined {
    const macros = macrosOf(kept);
    if (!macros) return undefined;
    return writeContainer(T.VbaInfo, [writeRecord(T.VbaInfoAtom, bytes('u4', this.#context.parts.add(compressed(macros)), 1, 2), { version: 2 })], 1);
  }

  // ---- the lists ----

  // What the document has of all this: each is there if there is something in it.
  list(): Uint8Array | undefined { return this.#listed.length ? writeContainer(T.ExObjList, [writeRecord(T.ExObjListAtom, bytes('u4', this.#last)), ...this.#listed]) : undefined; }
  sounds(): Uint8Array | undefined { return this.#sounds.length ? writeContainer(T.SoundCollection, [writeRecord(T.SoundCollectionAtom, bytes('u4', this.#sounds.length)), ...this.#sounds], 5) : undefined; }
  tips(): readonly Uint8Array[] { return this.#tips; }
}

const SOUNDS: readonly (readonly [type: RegExp, extension: string])[] = [[/^audio\/((x|vnd)[-.])?wave?$/, '.wav'], [/^audio\/(x-)?aiff?$/, '.aif']];

// 'ppaction://hlinkshowjump?jump=nextslide' is the same as 'nextslide'.
const jumpOf = (action: string): string => /^ppaction:\/\/hlinkshowjump\?jump=(\w+)$/.exec(action)?.[1] ?? action;

const compressed = (storage: Uint8Array): Uint8Array => writeRecord(T.ExOleObjStg, concat([bytes('u4', storage.length), zlib(storage)]), { instance: 1 });

// What kind of object it is to PowerPoint (ExOleObjSubTypeEnum), what it is called in menus, and the class of the
// compound file around those that are packages themselves.
const PROGRAMS: readonly (readonly [program: RegExp, type: number, name: string, clsid?: string])[] = [
  [/^Excel\.Sheet\.12/, 3, 'Worksheet', '00020830-0000-0000-C000-000000000046'], [/^Excel\.Sheet/, 3, 'Worksheet'], [/^Excel\.Chart/, 0xe, 'Chart'],
  [/^Word\.Document\.12/, 2, 'Document', 'F4754C9B-64F5-4B40-8AF4-679732AC0607'], [/^Word\.Document/, 2, 'Document'],
  [/^PowerPoint\.Show\.12/, 0, 'Presentation', 'CF4F55F4-8F87-4D47-80BB-5808164BB3F8'], [/^MSGraph\.Chart/, 4, 'Chart'], [/^OrgPlusWOPX|^OrgChart/, 5, 'Organization Chart'],
  [/^Equation/, 6, 'Equation'],
];
