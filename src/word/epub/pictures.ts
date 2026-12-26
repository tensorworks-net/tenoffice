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

  constructor(media: Readonly<Record<string, Media>>, fonts: Fonts | undefined) { [this.#media, this.#fonts] = [media, fonts]; }

  async add(address: string): Promise<PictureFile | undefined> {
    if (!this.#files.has(address)) this.#files.set(address, await this.#make(address.startsWith(IN_DOCUMENT) ? entryOf(this.#media, address.slice(IN_DOCUMENT.length)) : readDataUrl(address)));
    return this.#files.get(address);
  }
  async #make(media: Media | undefined): Promise<PictureFile | undefined> {
    const shown = media && await toDisplayable(media, this.#fonts), extension = shown && 'data' in shown ? entryOf(KINDS, shown.type) : undefined;
    if (!shown || !('data' in shown) || !extension) return undefined;
    const same = this.all().find(({ data }) => data === shown.data);
    return same ?? { name: `images/${this.all().length + 1}.${extension}`, type: shown.type, data: shown.data };
  }

  of(address: string | undefined): PictureFile | undefined { return address === undefined ? undefined : this.#files.get(address); }
  all(): readonly PictureFile[] { return [...new Set([...this.#files.values()].filter((file) => file !== undefined))]; }
}
