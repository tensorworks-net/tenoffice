// Drawings that come in from elsewhere to be put on a page of another: a file of Visio's or Excalidraw's, Excalidraw's text as it copies
// it, or a flowchart as it is written for Mermaid.
import { applyAll, type Path } from '../../core/document/op.ts';
import type { Presets } from '../../core/drawing/geometry/presets.ts';
import type { Point } from '../../core/drawing/edit/transform.ts';
import { DocumentError } from '../../core/error.ts';
import type { Rect } from '../../core/paint/scene.ts';
import { pasteShapes } from '../edit/clip.ts';
import type { Made } from '../edit/shapes.ts';
import type { VisioDocument } from '../model.ts';
import { standingOn } from './places.ts';

export type Incoming = (drawing: VisioDocument, page: Path, at: Point) => Made; // `at`: where its middle goes

export interface FlowOptions { readonly presets?: Presets | undefined }

export async function incomingFlow(text: string, options: FlowOptions = {}): Promise<Incoming> {
  const [{ readMermaid }, { insertFlowchart }] = await Promise.all([import('../mermaid/read.ts'), import('../mermaid/draw.ts')]), chart = readMermaid(text);
  return (drawing, page, at) => insertFlowchart(drawing, page, chart, { at, ...options });
}
const incomingDrawing = (read: VisioDocument): Incoming | undefined => (read.pages.some(({ shapes }) => shapes.length) ? (drawing, page, at) => pasteShapes(drawing, page, read, { at }) : undefined);

// What is pasted as text. What only looks like a drawing is a text.
export async function incomingText(text: string, options?: FlowOptions): Promise<Incoming | undefined> {
  try {
    if (/^\s*\{/.test(text) && /"type"\s*:\s*"excalidraw/.test(text)) return incomingDrawing((await import('../excalidraw/read.ts')).readDrawing(new TextEncoder().encode(text)));
    if (!/^\s*(?:```|---|%%|graph\b|flowchart\b)/i.test(text)) return undefined;
    const { isMermaid, readMermaid } = await import('../mermaid/read.ts');
    return isMermaid(text) && readMermaid(text).links.length ? await incomingFlow(text, options) : undefined; // `graph paper` is none
  } catch (error) {
    if (error instanceof DocumentError) return undefined;
    throw error;
  }
}

const WRITTEN = /\.(?:mmd|mermaid|md|markdown|txt)$/i;
export const INCOMING = '.excalidraw,.vsdx,.vsdm,.vstx,.vstm,.vsd,.vst,.vdx,.vtx,.mmd,.mermaid'; // for a dialog in which a file is chosen

// A file: the first page of it that has something. Throws a DocumentError if it is none of these.
export async function incomingFile(data: Uint8Array, name: string, options?: FlowOptions): Promise<Incoming> {
  if (WRITTEN.test(name)) return incomingFlow(new TextDecoder().decode(data), options);
  const read = await (await import('../files.ts')).read(data, { name }), first = read.pages.findIndex(({ shapes, background }) => shapes.length && !background);
  const put = incomingDrawing({ ...read, pages: read.pages.slice(Math.max(0, first), Math.max(0, first) + 1) });
  if (!put) throw new DocumentError('unsupported', 'There is nothing in this drawing');
  return put;
}

const BESIDE = 36;                         // points
const around = (boxes: readonly Rect[]): Rect | undefined => {
  if (!boxes.length) return undefined;
  const x = Math.min(...boxes.map((box) => box.x)), y = Math.min(...boxes.map((box) => box.y));
  return { x, y, width: Math.max(...boxes.map((box) => box.x + box.width)) - x, height: Math.max(...boxes.map((box) => box.y + box.height)) - y };
};
// Where that has landed.
export const boxOfMade = (drawing: VisioDocument, page: Path, ids: ReadonlySet<string>): Rect | undefined => around(standingOn(drawing, page).filter(({ view }) => ids.has(view.id)).map(({ box }) => box));

// In the middle of what is seen, or beside all that is there already if it would lie on it.
export function putBeside(put: Incoming, drawing: VisioDocument, page: Path, at: Point): Made {
  const first = put(drawing, page, at), after = applyAll(drawing, first.ops), there = standingOn(drawing, page).map(({ box }) => box), box = boxOfMade(after, page, new Set(first.ids)), all = around(there);
  if (!box || !all || !there.some((one) => one.x < box.x + box.width && box.x < one.x + one.width && one.y < box.y + box.height && box.y < one.y + one.height)) return first;
  return put(drawing, page, [all.x + all.width + BESIDE + box.width / 2, at[1]]);
}
