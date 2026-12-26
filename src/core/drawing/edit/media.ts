// Pictures and other files that a document brings along: `media`, on the document itself.
import type { Media } from '../../document/document.ts';
import { entryOf } from '../../entries.ts';
import { equal } from '../../equal.ts';
import { naturalSize, sniff } from '../../image/sniff.ts';
import type { Draft } from './draft.ts';
import { newNumber } from './ids.ts';

const EXTENSION = /\.\w{1,5}$/;
const NAMES: Readonly<Record<string, string>> = { 'image/jpeg': 'jpg', 'image/vnd.ms-photo': 'wdp', 'image/svg+xml': 'svg', 'image/x-emf': 'emf', 'image/x-wmf': 'wmf', 'audio/mpeg': 'mp3', 'audio/x-wav': 'wav', 'audio/mp4': 'm4a', 'video/quicktime': 'mov' };

// Puts a file in, and gives its id. If the document has the same file already, that is used.
export function addMedia(draft: Draft<unknown>, media: Media): string {
  const all = draft.get<Readonly<Record<string, Media>>>(['media']) ?? {};
  for (const [id, known] of Object.entries(all)) if (known.type === media.type && known.data.length === media.data.length && equal(known.data, media.data) && equal(known.relationships, media.relationships)) return id;
  // The parts of diagrams and charts have names by which others tell them apart.
  const part = /\.(?:diagram(Data|Layout|Style|Colors)|chart(color)style)\+xml$/.exec(media.type)?.slice(1).find(Boolean)?.toLowerCase().replace(/^color$/, 'colors'), kind = part ?? (media.type.slice(0, media.type.indexOf('/')) || 'file'), extension = part ? 'xml' : entryOf(NAMES, media.type) ?? EXTENSION.exec(media.name ?? '')?.[0].slice(1) ?? /\/([a-z0-9]+)$/.exec(media.type)?.[1] ?? 'bin';
  const id = `${kind}${newNumber()}.${extension}`;
  draft.set(['media', id], media);
  return id;
}

// A picture from a file someone has chosen or pasted. What its bytes are counts, not what its name says.
export function pictureFrom(data: Uint8Array, type = 'application/octet-stream', name?: string): Media {
  return { type: sniff(data)?.type ?? type, data, ...(name && { name }) };
}

// How large a picture is meant to be shown, in points; undefined if its file does not say.
export function sizeOf(media: Media | undefined): { readonly width: number; readonly height: number } | undefined {
  const info = media && sniff(media.data);
  return info && info.width > 0 && info.height > 0 ? naturalSize(info) : undefined;
}
