// The pictures of a book, each a file in it. Readers have to know five kinds of them; others are turned into one of these.
import type { Media } from '../../core/document/document.ts';
import { entryOf } from '../../core/entries.ts';
import type { Fonts } from '../../core/fonts/fonts.ts';
import { readDataUrl } from '../../core/html/page.ts';
import { toDisplayable } from '../../core/image/displayable.ts';

const KINDS: Readonly<Record<string, string>> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/svg+xml': 'svg', 'image/webp': 'webp' };
const IN_DOCUMENT = 'media:';

export interface PictureFile {
  readonly name: string;                   // 'images/1.png'
  readonly type: string;
  readonly data: Uint8Array;
}

// What stands for one until it is known what file it becomes.
export const addressOf = (id: string): string => IN_DOCUMENT + id;

export class PictureFiles {
  readonly #media: Readonly<Record<string, Media>>;
  readonly #fonts: Fonts | undefined;
  readonly #files = new Map<string, PictureFile | undefined>(); // by address
  readonly all: PictureFile[] = [];
  missing = 0;                             // that could not be turned into anything

  constructor(media: Readonly<Record<string, Media>>, fonts: Fonts | undefined) { [this.#media, this.#fonts] = [media, fonts]; }

  async add(address: string): Promise<void> {
    if (this.#files.has(address)) return;
    const media = address.startsWith(IN_DOCUMENT) ? entryOf(this.#media, address.slice(IN_DOCUMENT.length)) : readDataUrl(address), file = media && await this.addMedia(media);
    if (!file) this.missing++;
    this.#files.set(address, file);
  }
  async addMedia(media: Media): Promise<PictureFile | undefined> {
    const shown = await toDisplayable(media, this.#fonts), extension = shown && 'data' in shown ? entryOf(KINDS, shown.type) : undefined;
    if (!shown || !('data' in shown) || !extension) return undefined;
    const file = { name: `images/${this.all.length + 1}.${extension}`, type: shown.type, data: shown.data };
    this.all.push(file);
    return file;
  }

  of(address: string | undefined): PictureFile | undefined { return address === undefined ? undefined : this.#files.get(address); }
}
