// An unsupported image can have its own relationship to a picture of it (MS-VSDX 2.2.6.1).
// Keep the original in the drawing so a package written again can still use it.
import type { Media } from '../../core/document/document.ts';
import { entryOf } from '../../core/entries.ts';
import { sniff } from '../../core/image/sniff.ts';

const TYPES = new Set(['image/bmp', 'image/x-emf', 'image/emf', 'image/gif', 'image/jpeg', 'image/png', 'image/tiff']);
const supported = (file: Media): boolean => TYPES.has(sniff(file.data)?.type ?? file.type);

type Files = Readonly<Record<string, Media>>;
const pictures = new WeakMap<Files, Map<string, string>>();

// Cached paint keys can retain these ids without keeping a previous drawing's pictures.
export function pictureIds(media: Files): Map<string, string> {
  let ids = pictures.get(media);
  if (!ids) pictures.set(media, ids = new Map());
  return ids;
}

export function displayedPicture(media: Files, id: string | undefined): string | undefined {
  if (id === undefined) return undefined;
  const original = entryOf(media, id);
  if (!original?.relationships?.length) return id;
  const ids = pictureIds(media), known = ids.get(id);
  if (known !== undefined) return known;
  let shown = id;
  if (!supported(original)) for (const { type, target, external, anchor } of original.relationships) {
    if (type !== 'image' || external || anchor || target === id) continue;
    const file = entryOf(media, target);
    if (file && supported(file)) { shown = target; break; }
  }
  ids.set(id, shown);
  return shown;
}
