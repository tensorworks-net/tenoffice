// What everybody needs who makes a document of a file of Pages, Numbers or Keynote: its objects, styles and formats, and its pictures,
// which become media of the document when something shows them.
import { entryOf, setEntry } from '../entries.ts';
import type { Media, ReadOptions } from '../document/document.ts';
import { sniff } from '../image/sniff.ts';
import { Allowance } from '../limits.ts';
import { IwaPackage } from './archive.ts';
import { customFormats, type ValueFormat } from './format.ts';
import type { Message } from './message.ts';
import { Styles } from './style.ts';

const FILES = 11006;
const TYPES: ReadonlyMap<string, string> = new Map([
  ['mov', 'video/quicktime'], ['m4v', 'video/mp4'], ['mp4', 'video/mp4'], ['m4a', 'audio/mp4'], ['mp3', 'audio/mpeg'], ['aif', 'audio/aiff'], ['wav', 'audio/wav'], ['pdf', 'application/pdf'],
  ['svg', 'image/svg+xml'], ['heic', 'image/heic'], ['webp', 'image/webp'], ['avif', 'image/avif'],
]);
const SHOWN = /^image\/(?!heic)/;

export class Reading {
  readonly file: IwaPackage;
  readonly styles: Styles;
  readonly formatOf: (format: Message | undefined) => ValueFormat | undefined;
  readonly media: Record<string, Media> = {};
  readonly missing = new Set<string>();    // what was met and is not read, in the words of a warning
  #ids: Map<number, string | undefined> | undefined; // of media, by the file's numbers
  #drawn = 0;
  readonly paragraphs: Allowance;          // one is only a letter of the file

  constructor(data: Uint8Array, options: ReadOptions) {
    this.paragraphs = new Allowance('elements', options);
    this.file = new IwaPackage(data);
    this.styles = new Styles(this.file);
    this.formatOf = customFormats(this.file);
  }

  #names(): ReadonlyMap<number, string> {
    const names = new Map<number, string>();
    for (const [, list] of this.file.ofType(FILES)) for (const entry of list.messages(4)) {
      const name = entry.text(4) || entry.text(3), id = entry.number(1);
      if (name && id !== undefined) names.set(id, name);
    }
    return names;
  }
  #known: ReadonlyMap<number, string> | undefined;

  // The medium of a number. The pictures of themes are not in the files, but only on Apple's computers.
  mediaOf = (id: number | undefined): string | undefined => {
    if (id === undefined) return undefined;
    const ids = (this.#ids ??= new Map());
    if (ids.has(id)) return ids.get(id);
    const name = (this.#known ??= this.#names()).get(id), data = name === undefined ? undefined : this.file.file(`Data/${name}`);
    let key: string | undefined;
    if (name !== undefined && data?.length) {
      setEntry(this.media, name, { type: sniff(data)?.type ?? TYPES.get(/\.(\w+)$/.exec(name)?.[1]?.toLowerCase() ?? '') ?? 'application/octet-stream', data, name });
      key = name;
    }
    ids.set(id, key);
    return key;
  };
  // Only if it can be shown as a picture.
  pictureOf = (id: number | undefined): string | undefined => {
    const media = this.mediaOf(id);
    return media !== undefined && SHOWN.test(entryOf(this.media, media)!.type) ? media : undefined;
  };

  // Drawings have an id that no other one in the document has.
  nextId(): string { return String(++this.#drawn + 1); }
}
