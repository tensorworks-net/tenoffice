// Drawings on the clipboard for the other kinds of documents: a shape that was copied from a sheet can be pasted into a text or onto a
// slide, and is a shape there. Each application puts them there beside its own form, which says more, and takes them if there is none
// of its own.
import { toBase64 } from '../base64.ts';
import type { Media } from '../document/document.ts';
import type { Draft } from '../drawing/edit/draft.ts';
import { newGuid } from '../drawing/edit/ids.ts';
import { addMedia } from '../drawing/edit/media.ts';
import type { Drawing } from '../drawing/model.ts';
import { entryOf, setEntry } from '../entries.ts';
import type { Clipboard } from '../text/edit/input/clipboard.ts';

// They say themselves how large their letters are, for the usual size is another one elsewhere. Colors and fonts of the theme are those
// of the theme where they go, as in Office. Charts have their values and no cells, and a table of their own to be edited in.
export interface DrawingClip {
  readonly drawings: readonly Drawing[];   // with frames, as they were beside each other
  readonly media: Readonly<Record<string, Media>>; // the files that they need
}

export const DRAWINGS_TYPE = 'application/x-tenoffice-drawings+json';
export const VERSION = 1;

// Drawings of a document as such a clip: without what leads to its cells and to its parts that are kept as they were.
export function clipOf(drawings: readonly Drawing[], all: Readonly<Record<string, Media>>): DrawingClip {
  const media: Record<string, Media> = {};
  const need = (id: string): string => {
    const file = entryOf(media, id) ? undefined : entryOf(all, id);
    if (!file) return id;
    setEntry(media, id, file);
    for (const { target, external } of file.relationships ?? []) if (!external) need(target);
    return id;
  };
  return { drawings: withMedia(alone(drawings, false), need), media };
}

export function writeDrawings({ drawings, media }: DrawingClip): string {
  const files = Object.fromEntries(Object.entries(media).map(([id, file]) => [id, { ...file, data: toBase64(file.data) }]));
  return JSON.stringify({ tenoffice: VERSION, drawings, media: files });
}

// Some browsers only take along the types that they know, and then what was copied here last is known by a mark in its HTML.
let last: { readonly mark: string; readonly clip: DrawingClip } | undefined;

// The clip among what else goes onto the clipboard.
export function withDrawings(clipboard: Clipboard, clip: DrawingClip): Clipboard {
  last = { mark: `<!--tenoffice-drawings ${newGuid()}-->`, clip };
  return { ...clipboard, [DRAWINGS_TYPE]: writeDrawings(clip), 'text/html': last.mark + (clipboard['text/html'] ?? '') };
}

// The same object as was given to `withDrawings` if nothing else has been copied since.
export async function drawingsFrom(clipboard: Clipboard): Promise<DrawingClip | undefined> {
  if (last && clipboard['text/html']?.includes(last.mark)) return last.clip;
  const source = clipboard[DRAWINGS_TYPE];
  return source ? (await import('./clipboard-read.ts')).readDrawings(source) : undefined;
}

// The drawings for a document whose draft gets their files: to be put in with `insert` of core/drawing/edit, which gives them new ids.
export function bringDrawings(draft: Draft<unknown>, { drawings, media }: DrawingClip): readonly Drawing[] {
  const brought = new Map<string, string>();
  const bring = (id: string): string => {
    const file = entryOf(media, id), known = brought.get(id);
    if (known !== undefined || !file) return known ?? id;
    brought.set(id, id);                   // should it lead to itself
    const { relationships, name, ...rest } = file, others = relationships?.map((one) => (one.external ? one : { ...one, target: bring(one.target) }));
    const now = addMedia(draft, { ...rest, ...(name && !name.startsWith('/') && { name }), ...(others && { relationships: others }) }); // the name of a part may be taken
    brought.set(id, now);
    return now;
  };
  return withMedia(drawings, bring);
}

// ---- going through them ----

type Properties = Readonly<Record<string, unknown>>;

// Goes through all of a value. `change` says what each property is to be; undefined takes it out.
function mapped(value: unknown, change: (key: string, value: unknown, holder: Properties) => unknown): unknown {
  if (Array.isArray(value)) return value.map((item) => mapped(item, change));
  if (typeof value !== 'object' || value === null || ArrayBuffer.isView(value)) return value;
  const result: Record<string, unknown> = {}, holder = value as Properties;
  for (const [key, old] of Object.entries(holder)) {
    const now = change(key, old, holder);
    if (now !== undefined) setEntry(result, key, mapped(now, change));
  }
  return result;
}

const alone = (drawings: unknown, inChart: boolean): unknown => mapped(drawings, (key, value, holder) => {
  if (key === 'extra' || (key === 'parts' && inChart)) return undefined;
  if (key === 'formula' && (inChart || holder['type'] === 'shape')) return undefined;
  if (key !== 'chart' || holder['type'] !== 'chart') return value;
  const { workbook: _, pivot: __, ...chart } = alone(value, true) as Properties;
  return { ...chart, workbook: { edited: true } };
});

// Files have different names in different kinds of drawings, but no text is ever one.
const withMedia = (drawings: unknown, name: (id: string) => string): readonly Drawing[] =>
  mapped(drawings, (key, value) => (key !== 'text' && typeof value === 'string' ? name(value) : value)) as readonly Drawing[];
