// What was copied here, for this program, wherever it is open: everything, which HTML has no place for.
import { fromBase64, toBase64 } from '../../../core/base64.ts';
import type { Media } from '../../../core/document/document.ts';
import { applyAll } from '../../../core/document/op.ts';
import type { DrawingTable } from '../../../core/drawing/model.ts';
import type { RichText } from '../../../core/text/text.ts';
import type { Presentation } from '../../model.ts';
import { repair } from '../check.ts';
import type { Clip } from '../clip.ts';
import { fits } from '../fits.ts';

// `words`: the text is whole words, which get the spaces they need where they go.
export type Copied = { readonly clip: Clip } | { readonly text: RichText; readonly words?: true } | { readonly cells: DrawingTable; readonly clip: Clip };

export const CLIP_TYPE = 'application/x-tenoffice-slides+json';
const VERSION = 1;

export function writeClip(copied: Copied): string {
  if (!('clip' in copied)) return JSON.stringify({ tenoffice: VERSION, ...copied });
  const { clip } = copied, { content } = clip, media = Object.fromEntries(Object.entries(content.media).map(([id, file]) => [id, { ...file, data: toBase64(file.data) }]));
  return JSON.stringify({ tenoffice: VERSION, ...copied, clip: { ...clip, content: { ...content, media } } });
}

const isObject = (value: unknown): value is Readonly<Record<string, unknown>> => typeof value === 'object' && value !== null && !Array.isArray(value);
const TEXT = ['slides', '*', 'shapes', '*', 'text'], TABLE = ['slides', '*', 'shapes', '*', 'table'];

// Any page can put something on the clipboard that says it is of this type. Undefined if it is not what a presentation may have in it.
export function readClip(source: string): Copied | undefined {
  try {
    const value: unknown = JSON.parse(source);
    if (!isObject(value) || value['tenoffice'] !== VERSION) return undefined;
    const { text, words, cells, clip } = value;
    if (text !== undefined) return fits(TEXT, text) ? { text: text as RichText, ...(words === true && { words }) } : undefined;
    const read = clipOf(clip);
    if (!read) return undefined;
    return cells !== undefined && fits(TABLE, cells) ? { clip: read, cells: cells as DrawingTable } : { clip: read };
  } catch {
    return undefined;
  }
}

function clipOf(clip: unknown): Clip | undefined {
  if (!isObject(clip) || !isObject(clip['content']) || (clip['kind'] !== 'slides' && clip['kind'] !== 'drawings')) return undefined;
  const { kind, from } = clip, { kind: _, media, ...rest } = clip['content'];
  const files = Object.fromEntries(Object.entries(isObject(media) ? media : {}).map(([id, file]) => [id, { ...(file as Media), data: fromBase64(String((file as { readonly data?: unknown }).data)) }]));
  const parts: Readonly<Record<string, unknown>> = { ...rest, media: files };
  if (!fits([], parts)) return undefined;
  const content = { kind: 'slides', ...parts } as unknown as Presentation;
  return { kind, content: applyAll(content, repair(content)), ...(typeof from === 'string' && { from }) };
}
