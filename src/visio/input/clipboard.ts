// Copying and pasting shapes and what is written in them, loaded when something is selected that could be copied, for a copy event does
// not wait. Shapes go with all that they need to other drawings of this library, and to other programs as a picture.
import { fromBase64, toBase64 } from '../../core/base64.ts';
import type { Media } from '../../core/document/document.ts';
import { applyAll, chain, get, type Path } from '../../core/document/op.ts';
import { Draft } from '../../core/drawing/edit/draft.ts';
import { newGuid } from '../../core/drawing/edit/ids.ts';
import { pictureFrom, sizeOf as naturalSize } from '../../core/drawing/edit/media.ts';
import { textNodes } from '../../core/drawing/edit/text-html.ts';
import type { Point } from '../../core/drawing/edit/transform.ts';
import type { Presets } from '../../core/drawing/geometry/presets.ts';
import { entryOf } from '../../core/entries.ts';
import { html, writeHtml } from '../../core/html/write.ts';
import type { XmlNode } from '../../core/package/xml.ts';
import { sceneBounds } from '../../core/paint/bounds.ts';
import type { Page } from '../../core/paint/scene.ts';
import { toSvg } from '../../core/paint/svg.ts';
import { sliceText } from '../../core/text/delta.ts';
import { insertFragment, isCaret, rangeOf, typeText, type TextSelection } from '../../core/text/edit/index.ts';
import type { Clipboard } from '../../core/text/edit/input/index.ts';
import { plainText, type RichText } from '../../core/text/text.ts';
import { repair } from '../edit/check.ts';
import { copyShapes, pasteShapes } from '../edit/clip.ts';
import type { ShapeSelection } from '../edit/context.ts';
import { fits } from '../edit/fits.ts';
import type { NewShape } from '../edit/make.ts';
import { everyShape } from '../edit/refs.ts';
import { insertPicture, insertShapes } from '../edit/shapes.ts';
import { TEXT } from '../edit/text.ts';
import { isBoard } from '../board.ts';
import { writeDrawing } from '../excalidraw/write.ts';
import { paintContents, type VisioEnvironment } from '../layout/index.ts';
import type { VisioDocument } from '../model.ts';
import { incomingText } from './incoming.ts';
import { standingOn } from './places.ts';
import { NOTHING, isText, type ChartCommand, type ChartEdit, type ChartSelection } from './selection.ts';

export const CLIP_TYPE = 'application/x-tenoffice-visio+json';
const VERSION = 1;

type Copied = { readonly shapes: VisioDocument } | { readonly text: RichText };
// Some browsers only take along the types that they know, and then what was copied here last is known by a mark in its HTML.
let last: { readonly mark: string; readonly copied: Copied; pasted: number } | undefined;

// ---- copying ----

export function copied(drawing: VisioDocument, selection: ChartSelection, environment: VisioEnvironment): Clipboard | undefined {
  if (isText(selection)) return ofText(drawing, selection);
  const clip = copyShapes(drawing, selection), isSketch = isBoard(drawing.pages[selection.shapes[0]?.path[1] as number]); // that goes to Excalidraw as it is there
  if (!clip) return undefined;
  const picture = pageOf(clip, environment), svg = toSvg(picture, { href: hrefOf(clip), fonts: environment.fonts }), words = [...everyShape(clip.pages[0]!.shapes)].flatMap(({ text }) => (text ? plain(text) : [])).filter(Boolean).join('\n');
  return clipboardOf({ shapes: clip }, [html('p', null, html('img', { src: `data:image/svg+xml;base64,${toBase64(new TextEncoder().encode(svg))}`, alt: words, width: Math.round(picture.width / 0.75), height: Math.round(picture.height / 0.75) }))], isSketch ? new TextDecoder().decode(writeDrawing(clip)) : words);
}

function clipboardOf(copied: Copied, nodes: readonly XmlNode[], text: string): Clipboard {
  const mark = newGuid();
  last = { mark, copied, pasted: 0 };
  return { [CLIP_TYPE]: writeClip(copied), 'text/html': `<!DOCTYPE html>${writeHtml(html('html', null, html('head', null, html('meta', { charset: 'utf-8' }), html('meta', { name: 'tenoffice', content: mark })), html('body', null, nodes)))}`, 'text/plain': text };
}

const NONE = { latin: '', eastAsian: '', complex: '' }, NO_FONTS = { major: NONE, minor: NONE }; // letters say theirs by name

function ofText(drawing: VisioDocument, selection: TextSelection): Clipboard | undefined {
  if (isCaret(selection)) return undefined;
  const { path, from, to } = rangeOf(drawing, selection), all = new Draft(drawing).get<RichText>(path);
  if (!all) return undefined;
  const text = sliceText(all, from, to);
  return clipboardOf({ text }, textNodes(text, { paragraph: (paragraph) => TEXT.paragraph(drawing, path, paragraph), character: (paragraph, props) => TEXT.character(drawing, path, paragraph, props), theme: NO_FONTS, colors: {} }, 'p'), plain(text));
}

const plain = (text: RichText): string => plainText(text).replace(/\n$/, '').replaceAll('\v', '\n');
const hrefOf = ({ media }: VisioDocument) => (id: string): string | undefined => { const found = entryOf(media, id); return found && `data:${found.type};base64,${toBase64(found.data)}`; };

// The shapes with no more around them than they need.
export function pageOf(drawing: VisioDocument, environment: VisioEnvironment, index = 0): Page {
  const scene = paintContents(drawing, drawing.pages[index]!, environment), { x, y, width, height } = sceneBounds(scene), left = Math.floor(x), top = Math.floor(y);
  return scene.length ? { width: Math.max(1, Math.ceil(x + width) - left), height: Math.max(1, Math.ceil(y + height) - top), scene: [{ type: 'group', items: scene, transform: [1, 0, 0, 1, -left, -top] }] } : { width: 1, height: 1, scene };
}

function writeClip(copied: Copied): string {
  if (!('shapes' in copied)) return JSON.stringify({ tenoffice: VERSION, ...copied });
  const { shapes } = copied, media = Object.fromEntries(Object.entries(shapes.media).map(([id, file]) => [id, { ...file, data: toBase64(file.data) }]));
  return JSON.stringify({ tenoffice: VERSION, shapes: { ...shapes, media } });
}

const isObject = (value: unknown): value is Readonly<Record<string, unknown>> => typeof value === 'object' && value !== null && !Array.isArray(value);

// Any page can put something on the clipboard that says it is of this type. Undefined if it is not what a drawing may have in it.
export function readClip(source: string): Copied | undefined {
  try {
    const value: unknown = JSON.parse(source);
    if (!isObject(value) || value['tenoffice'] !== VERSION) return undefined;
    const { text, shapes } = value;
    if (text !== undefined) return fits(['pages', '*', 'shapes', '*', 'text'], text) ? { text: text as RichText } : undefined;
    if (!isObject(shapes)) return undefined;
    const { kind: _, media, ...rest } = shapes, files = Object.fromEntries(Object.entries(isObject(media) ? media : {}).map(([id, file]) => [id, { ...(file as Media), data: fromBase64(String((file as { readonly data?: unknown }).data)) }]));
    const parts: Readonly<Record<string, unknown>> = { ...rest, media: files };
    if (!fits([], parts)) return undefined;
    const drawing = { kind: 'visio', ...parts } as unknown as VisioDocument;
    return { shapes: applyAll(drawing, repair(drawing)) };
  } catch {
    return undefined;
  }
}

// ---- pasting ----

export interface PastePlace {
  readonly page: () => Path;
  readonly at: () => Point;                // where something goes that comes from elsewhere: the middle of what is seen
  readonly isSeen: (point: Point) => boolean;
  readonly text?: () => Partial<NewShape>; // more of a text that comes in
  readonly presets?: () => Presets | undefined; // for outlines beyond the plainest
  readonly room?: () => { readonly width: number; readonly height: number }; // that a picture may take
}

const STEP = 14;                           // points: once more beside where it was, and again

// By the time that the command is run the drawing may be another one than when it was asked for.
export async function pasted(clipboard: Clipboard, files: readonly File[], place: PastePlace): Promise<ChartCommand | undefined> {
  const { [CLIP_TYPE]: source, 'text/html': page, 'text/plain': words } = clipboard, isLast = last !== undefined && page?.includes(last.mark), own = isLast ? last!.copied : source ? readClip(source) : undefined;
  if (own && 'text' in own) return (drawing, selection) => (isText(selection) ? insertFragment(drawing, selection, own.text) : newText(drawing, own.text, place));
  if (own) return shapesFrom(own.shapes, place, isLast ? ++last!.pasted : 1);
  const pictures = files.filter(({ type }) => type.startsWith('image/'));
  if (pictures.length) return ofPictures(await Promise.all(pictures.map(async (file) => pictureFrom(new Uint8Array(await file.arrayBuffer()), file.type, file.name))), place);
  const put = words ? await incomingText(words, { presets: place.presets?.() }) : undefined;
  if (put) return (drawing) => onPage(drawing, place, (page) => put(drawing, page, place.at()));
  const text = words?.replace(/\r\n?/g, '\n').replace(/\n$/, '');
  return text ? (drawing, selection) => (isText(selection) ? typeText(drawing, selection, text) : newText(drawing, text, place)) : undefined;
}

// Beside where they were, if that is to be seen, and otherwise into the middle.
const shapesFrom = (clip: VisioDocument, place: PastePlace, times: number): ChartCommand => (drawing) => onPage(drawing, place, (page) => {
  const beside = pasteShapes(drawing, page, clip, { by: [STEP * times, STEP * times] }), after = applyAll(drawing, beside.ops), box = boxOf(after, beside.selection);
  return !box || place.isSeen([box.x + box.width / 2, box.y + box.height / 2]) ? beside : pasteShapes(drawing, page, clip, { at: place.at() });
});

function boxOf(drawing: VisioDocument, { shapes }: ShapeSelection) {
  const boxes = shapes.flatMap(({ path }) => standing(drawing, path));
  if (!boxes.length) return undefined;
  const x = Math.min(...boxes.map((box) => box.x)), y = Math.min(...boxes.map((box) => box.y));
  return { x, y, width: Math.max(...boxes.map((box) => box.x + box.width)) - x, height: Math.max(...boxes.map((box) => box.y + box.height)) - y };
}
const standing = (drawing: VisioDocument, path: Path) => standingOn(drawing, path.slice(0, 2)).filter((one) => one.path.join('/') === path.join('/')).map(({ box }) => box);

const onPage = (drawing: VisioDocument, { page }: PastePlace, paste: (page: Path) => ChartEdit): ChartEdit | undefined => { const path = page(); return get(drawing, path) ? paste(path) : undefined; };

const newText = (drawing: VisioDocument, text: string | RichText, place: PastePlace): ChartEdit | undefined => onPage(drawing, place, (page) => {
  const [x, y] = place.at(), lines = (typeof text === 'string' ? text : plain(text)).split('\n'), width = Math.min(360, Math.max(108, 7 * Math.max(...lines.map(({ length }) => length)))), height = Math.max(24, 16 * lines.length);
  return insertShapes(drawing, page, [{ outline: 'text', x: x - width / 2, y: y - height / 2, width, height, ...place.text?.(), text }]);
});

export const ofPictures = (pictures: readonly Media[], place: PastePlace): ChartCommand => (drawing) => onPage(drawing, place, (page) => {
  const [x, y] = place.at(), room = place.room?.() ?? { width: 360, height: 360 };
  return chain<VisioDocument, ChartSelection>(drawing, NOTHING, ...pictures.map((media, i) => (drawing: VisioDocument): ChartEdit => {
    const { width, height } = naturalSize(media) ?? room, share = Math.min(1, room.width / width, room.height / height), wide = width * share, high = height * share;
    return insertPicture(drawing, page, media, { x: x - wide / 2 + i * STEP, y: y - high / 2 + i * STEP, width: wide, height: high });
  }));
});
