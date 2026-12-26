// Copying and pasting on slides, loaded when something is selected that could be copied, for a copy event does not wait.
import type { Media } from '../../core/document/document.ts';
import { applyAll, chain, get, type Path } from '../../core/document/op.ts';
import { newGuid } from '../../core/drawing/edit/ids.ts';
import { pictureFrom } from '../../core/drawing/edit/media.ts';
import { blockOf } from '../../core/drawing/edit/table.ts';
import type { DrawingTable } from '../../core/drawing/model.ts';
import { drawingsFrom, withDrawings } from '../../core/edit/clipboard.ts';
import { isCaret, type TextSelection } from '../../core/text/edit/index.ts';
import type { Clipboard, Command } from '../../core/text/edit/input/index.ts';
import { isParagraph, plainText, type RichText } from '../../core/text/text.ts';
import { cellsOnly, pasteCells } from '../edit/cells.ts';
import { copyDrawings, copySlides, type Clip } from '../edit/clip.ts';
import { CLIP_TYPE, clipHtml, pasteHtml, pasteHtmlIntoText, pasteShared, piecesOfHtml, readClip, sharedDrawings, textHtml, textOfHtml, writeClip, type Copied, type HtmlOptions } from '../edit/clipboard/index.ts';
import { ownerOf, textsOf } from '../edit/context.ts';
import { insertDrawing } from '../edit/drawings.ts';
import { areWords, copyText, pasteIntoText, pastePicture, pasteText, stacked } from '../edit/paste-in.ts';
import { pasteDrawings, pasteSlides, type PasteOptions } from '../edit/paste.ts';
import type { SlideEnvironment } from '../layout/index.ts';
import type { Presentation } from '../model.ts';
import { areCells, cellsOf, isDrawn, isText, textOfCells, type PresentationSelection } from './selection.ts';
import { empty, write } from './text.ts';

type PresentationCommand = Command<Presentation, PresentationSelection>;

// Which presentation something was copied from. What is pasted there again keeps its links to slides.
const names = new WeakMap<object, string>();
function nameOf(editor: object): string {
  const name = names.get(editor) ?? newGuid();
  names.set(editor, name);
  return name;
}

// ---- copying ----

// Some browsers only take along the types that they know, and then what was copied here last is known by a mark in its HTML.
let last: { readonly mark: string; readonly copied: Copied } | undefined;

function clipboardOf(copied: Copied, html: string, text: string): Clipboard {
  const mark = newGuid();
  last = { mark, copied };
  return { [CLIP_TYPE]: writeClip(copied), 'text/html': html.replace('<head>', `<head><meta name="tenoffice" content="${mark}">`), 'text/plain': text };
}

export function copied(document: Presentation, selection: PresentationSelection, environment: SlideEnvironment, editor: object): Clipboard | undefined {
  const from = nameOf(editor);
  if (isText(selection)) return areCells(selection) ? ofCells(document, selection, environment, from) : ofText(document, selection);
  const clip = isDrawn(selection) ? copyDrawings(document, selection, from) : copySlides(document, selection, from);
  if (!clip) return undefined;
  const clipboard = clipboardOf({ clip }, clipHtml(clip, environment), plainOf(clip)), shared = clip.kind === 'drawings' ? sharedDrawings(clip) : undefined;
  return shared ? withDrawings(clipboard, shared) : clipboard;
}

function ofText(document: Presentation, selection: TextSelection): Clipboard | undefined {
  if (isCaret(selection)) return undefined;
  const text = copyText(document, selection);
  return clipboardOf({ text, ...(areWords(document, selection) && { words: true }) }, textHtml(document, selection.focus.path, text), plain(text));
}

// The cells are copied as a table that has no others.
function ofCells(document: Presentation, selection: TextSelection, environment: SlideEnvironment, from: string): Clipboard | undefined {
  const own = cellsOf(document, selection), block = own && blockOf(document, own), owner = ownerOf(document, selection.focus.path);
  if (!block || owner?.drawing.type !== 'table') return undefined;
  const { path } = owner, cells = cellsOnly(owner.drawing.table, block), clip = copyDrawings(applyAll(document, [{ path: [...path, 'table'], set: cells }]), { drawings: [{ path }] }, from);
  return clip && clipboardOf({ clip, cells }, clipHtml(clip, environment), tabbed(cells));
}

const plain = (text: RichText): string => plainText(text).replace(/\n$/, '').replaceAll('\v', '\n');
const tabbed = ({ rows }: DrawingTable): string => rows.map(({ cells }) => cells.map(({ text, merged }) => (merged ? '' : plain(text).replace(/[\t\n]+/g, ' '))).join('\t')).join('\n');
const plainOf = ({ content: { slides } }: Clip): string => slides.map(({ shapes }) => shapes.flatMap((shape, i) =>
  (shape.type === 'table' ? [tabbed(shape.table)] : Array.from(textsOf(shape, [i]), ({ text }) => plain(text)))).filter(Boolean).join('\n')).join('\n\n');

// ---- pasting ----

// Whose looks something gets that is pasted: those of where it goes, those that it had, or only its words come.
export type PasteLook = 'destination' | 'source' | 'text';

// `list`: the drawings of the slide that is seen, where all goes that is no text or for which there is none. By the time that the
// command is run the presentation may be another one than when it was asked for.
export async function pasted(clipboard: Clipboard, files: readonly File[], list: () => Path | undefined, editor: object, look: PasteLook = 'destination'): Promise<PresentationCommand | undefined> {
  if (look === 'text') return ofPlain(clipboard['text/plain'], list);
  const { [CLIP_TYPE]: source, 'text/html': html, 'text/plain': text } = clipboard, own = source ? readClip(source) : last && html?.includes(last.mark) ? last.copied : undefined;
  const looks = look === 'source';
  if (own) {
    const meant = looks && html && 'text' in own ? { ...own, text: looking(own.text, html) } : own;
    return (document, selection) => (looks && html && 'cells' in own && isText(selection) ? ofHtml(document, selection, html, list(), { looks })
      : ofOwn(document, selection, meant, list(), { into: nameOf(editor), formatting: look }));
  }
  const shared = await drawingsFrom(clipboard);
  if (shared) return (document) => onSlide(document, list(), (list) => pasteShared(document, list, shared));
  const pictures = files.filter(({ type }) => type.startsWith('image/'));
  if (pictures.length && (!html || await isPicture(html))) return ofPictures(await Promise.all(pictures.map(async (file) => pictureFrom(new Uint8Array(await file.arrayBuffer()), file.type, file.name))), list);
  if (html) return (document, selection) => ofHtml(document, selection, html, list(), { looks });
  return ofPlain(text, list);
}

const ofPlain = (text: string | undefined, list: () => Path | undefined): PresentationCommand | undefined => (text ? (document, selection) =>
  (isText(selection) ? write(document, selection, text.replace(/\r\n?/g, '\n')) : onSlide(document, list(), (list) => pasteText(document, list, text))) : undefined);

// A text with all that it looked like, which its HTML says. As before it is known whether its last paragraph ended there.
function looking({ blocks }: RichText, html: string): RichText {
  const read = textOfHtml(html, { looks: true }).blocks, last = read.at(-1), before = blocks.at(-1);
  return { blocks: isParagraph(last) && isParagraph(before) && before.open ? read.with(-1, { ...last, open: true }) : read };
}

// Somebody else may have deleted the slide meanwhile.
const onSlide = <T>(document: Presentation, list: Path | undefined, paste: (list: Path) => T): T | undefined => (list && get(document, list) ? paste(list) : undefined);

// A picture out of a browser comes with a page that only says where it was from.
const isPicture = async (html: string): Promise<boolean> => (await import('../../core/html/pictures.ts')).isOnlyPicture(html);

const ofPictures = (pictures: readonly Media[], list: () => Path | undefined): PresentationCommand => (document, selection) => onSlide(document, list(), (list) =>
  chain<Presentation, PresentationSelection>(document, selection, ...pictures.map((media) => (document: Presentation, selection: PresentationSelection) =>
    pastePicture(document, list, media, isDrawn(selection) ? { selection } : {}))));

function ofOwn(document: Presentation, selection: PresentationSelection, own: Copied, list: Path | undefined, options: PasteOptions): ReturnType<PresentationCommand> {
  if ('text' in own) {
    if (!isText(selection)) return onSlide(document, list, (list) => boxes(document, list, own.text));
    return own.text.blocks.length ? chain<Presentation, TextSelection>(document, selection, ...(areCells(selection) ? [(document: Presentation, selection: TextSelection) => write(document, selection, '')] : []),
      (document, selection) => pasteIntoText(document, selection, { fragment: own.text, words: own.words === true })) : undefined;
  }
  const { clip } = own, cells = 'cells' in own && isText(selection) ? cellsOf(document, selection) : undefined;
  if (cells && 'cells' in own) return into(pasteCells(document, cells, own.cells));
  if (clip.kind === 'drawings') return onSlide(document, list, (list) => pasteDrawings(document, list, clip, options));
  const after = 'slides' in selection ? selection : { slides: list?.[0] === 'slides' ? [{ path: list.slice(0, 2) }] : [] };
  return pasteSlides(document, after, clip, options);
}

const into = ({ ops, selection }: ReturnType<typeof pasteCells>): ReturnType<PresentationCommand> => ({ ops, selection: textOfCells(selection) });

// Words that were copied out of a paragraph have no end of it. In a box of their own they are given one.
function boxes(document: Presentation, list: Path, { blocks }: RichText): ReturnType<PresentationCommand> {
  const last = blocks.at(-1), text = { blocks: isParagraph(last) && last.open ? blocks.with(-1, { type: 'paragraph', props: last.props, content: last.content }) : blocks };
  return chain<Presentation, PresentationSelection>(document, { drawings: [] }, ...stacked(document, [{ text }]).map((drawing) => (document: Presentation) => insertDrawing(document, list, drawing)));
}

function ofHtml(document: Presentation, selection: PresentationSelection, html: string, list: Path | undefined, options: HtmlOptions): ReturnType<PresentationCommand> {
  if (!isText(selection)) return onSlide(document, list, (list) => pasteHtml(document, list, html, options));
  // A table goes into the cells of a table one by one, which spreadsheets have nothing else to give than.
  const cells = cellsOf(document, selection), pieces = cells ? piecesOfHtml(html, options) : [], [only] = pieces;
  if (cells && only && pieces.length === 1 && 'table' in only) return into(pasteCells(document, cells, only.table));
  return chain<Presentation, TextSelection>(document, selection, (document, selection) => (areCells(selection) ? empty(document, selection) : { ops: [], selection }),
    (document, selection) => pasteHtmlIntoText(document, selection, html, options));
}
