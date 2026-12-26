// What keys, typing, the pointer and the clipboard do to a Word document that has been laid out, as commands without a browser in
// them.
import { chain } from '../../core/document/op.ts';
import type { DrawingSelection } from '../../core/drawing/edit/places.ts';
import { needsPainters } from '../../core/drawing/paint/load.ts';
import { PIXELS_PER_POINT } from '../../core/paint/show.ts';
import type { PagePoint } from '../../core/paint/stack.ts';
import { isCaret, selectAll, selectOf, type TextEdit, type TextSelection } from '../../core/text/edit/index.ts';
import { fieldOf, typeOver, type Clipboard, type Commands, type EditorInputOptions } from '../../core/text/edit/input/index.ts';
import { PAGE_BREAK } from '../../core/text/text.ts';
import { doInput } from '../edit/input.ts';
import { inputRule } from '../edit/input-rules.ts';
import { tab } from '../edit/keys.ts';
import { deleteSelection, typeText } from '../edit/text.ts';
import type { WordLayout } from '../layout/layout.ts';
import { lineEdges, lineStarts } from '../layout/positions.ts';
import type { WordDocument } from '../model.ts';
import { areaOf, moveTo, pointTo, sideOf } from './moving.ts';
import type { WordPointer } from './pointer.ts';
import { isDrawn, textAt, type WordSelection } from './selection.ts';

export interface WordInputOptions extends Omit<EditorInputOptions<WordDocument, WordSelection>, 'through'> {
  readonly layout: () => WordLayout;       // of the document as it is now
  readonly pointAt: (event: MouseEvent) => PagePoint | undefined;
  readonly zoom?: () => number;            // CSS pixels for a point: what drawings are taken by is as large at any. Default: 96 / 72
  readonly refused?: () => void;           // something was not done, for it is in a content control that is locked, or the document is protected
  readonly through?: (document: WordDocument, selection: TextSelection, edit: TextEdit) => TextEdit; // `tracked`: what is done to drawings is not recorded, but for deleting them
}

// What is done to drawings, loaded when there are some, or somebody wants to draw one.
export class Drawn {
  readonly #options: Pick<WordInputOptions, 'layout' | 'zoom'>;
  #loading: Promise<WordPointer> | undefined;
  keys: typeof import('./drawings.ts') | undefined;
  pointer: WordPointer | undefined;

  constructor(options: Pick<WordInputOptions, 'layout' | 'zoom'>) { this.#options = options; }

  load(): Promise<WordPointer> {
    return (this.#loading ??= Promise.all([import('./drawings.ts'), import('./pointer.ts')]).then(([keys, { WordPointer }]) => {
      this.keys = keys;
      return (this.pointer = new WordPointer(this.#options.layout, this.#options.zoom ?? (() => PIXELS_PER_POINT)));
    }).catch((problem: unknown) => {
      this.#loading = undefined;           // without a network the next time tries again
      throw problem;
    }));
  }
}

const NO_TEXT = { text: '', from: 0, to: 0 };

export function wordCommands({ editor, layout, pointAt }: WordInputOptions, drawn: Drawn): Commands<WordDocument, WordSelection> {
  const moved = (selection: WordSelection | undefined) => selection && { ops: [], selection };
  let column: { readonly x?: number; readonly selection: TextSelection } | undefined; // that the caret keeps to from line to line
  let begun: unknown;                      // what the pointer had selected where it was pressed, kept through what others change

  let isDrawing = false;                   // what is dragged is a drawing

  // What copies is loaded when there is something that could be copied, for a copy event does not wait.
  let copied: ((document: WordDocument, selection: TextSelection) => Clipboard | undefined) | undefined, copying: Promise<void> | undefined;
  const loadCopy = (): void => {
    copying ??= Promise.all([import('../edit/clipboard/copy.ts'), import('../edit/clipboard/exchange.ts')]).then(async ([{ copy }, { clipboardWriter }]) => {
      const write = await clipboardWriter();
      copied = (document, selection) => { const fragment = copy(document, selection); return fragment && write(fragment); };
    }).catch(() => { copying = undefined; });
  };
  let sharing: typeof import('../edit/clipboard/drawings.ts') | undefined; // loaded for drawings, which slides and sheets take as well
  const loadSharing = (): void => { if (!sharing) import('../edit/clipboard/drawings.ts').then((all) => { sharing = all; }).catch(() => {}); };

  // Writing while a drawing is selected is writing in it.
  const typeIn = (document: WordDocument, selection: DrawingSelection, text: string): TextEdit | undefined => {
    const into = drawn.keys?.writeIn(layout(), selection);
    return into && chain<WordDocument, TextSelection>(document, into.selection, () => into, (document, selection) => typeText(document, selection, text));
  };

  return {
    field(document, selection) {
      if (!drawn.pointer && needsPainters(document, {})) drawn.load().catch(() => {}); // there are drawings, or something as rare
      if (isDrawn(selection) || !isCaret(selection)) loadCopy();
      if (isDrawn(selection)) { loadSharing(); return NO_TEXT; }
      // Of a layout that is not up to date yet nobody knows where the lines end.
      return fieldOf(document, selection, undefined, layout().document === document ? (path, from, to) => lineStarts(layout(), path, from, to) : undefined);
    },
    type: (document, selection, typing) => (isDrawn(selection) ? typeIn(document, selection, typing.text) : typeOver(document, selection, typing, typeText)),
    typed: (document, selection) => (isDrawn(selection) ? undefined : inputRule(document, selection)),
    input(document, selection, input) {
      if (isDrawn(selection)) return drawn.keys?.inputDrawing(layout(), selection, input);
      if (input.does !== 'delete' || input.unit !== 'line' || !isCaret(selection)) return doInput(document, selection, input);
      const { path, offset } = selection.focus, line = lineEdges(layout(), selection.focus, sideOf(selection)), edge = input.direction < 0 ? line?.start : line?.end;
      if (!edge || edge.offset === offset) return doInput(document, selection, { ...input, unit: 'letter' }); // as on a Mac, on to the next line
      return deleteSelection(document, selectOf({ path, from: Math.min(offset, edge.offset), to: Math.max(offset, edge.offset) }));
    },
    key: (document, selection, event) => (isDrawn(selection) ? drawn.keys?.turnDrawing(document, selection, event) : undefined),
    press(document, selection, press) {
      if (press.does === 'escape' && drawn.pointer?.drawings.cancel()) return moved({ ...selection });
      if (isDrawn(selection)) return drawn.keys?.pressDrawing(layout(), selection, press);
      if (press.does === 'move') {
        const next = moveTo(layout(), selection, press, column?.selection === selection ? column.x : undefined);
        column = next;
        return moved(next.selection);
      }
      switch (press.does) {
        case 'tab': return tab(document, selection, press.back);
        case 'enter': return press.held === 'command' ? typeText(document, selection, PAGE_BREAK) : undefined;
        case 'all': return moved(selectAll(document, selection));
        case 'drawings': return moved(drawn.keys?.firstDrawing(document, selection));
        case 'escape': return moved(drawn.keys?.shapeAround(selection));
        default: return undefined;
      }
    },
    point(document, selection, pointer) {
      const { event, phase, clicks } = pointer, place = pointAt(event);
      const edit = phase === 'down' || isDrawing ? drawn.pointer?.point(document, selection, pointer, place) : undefined;
      if (phase === 'down') isDrawing = edit !== undefined;
      if (isDrawing || !place || phase === 'up') return edit;
      const from = phase === 'drag' ? editor.restore(begun) : event.shiftKey ? selection : undefined, text = from && !isDrawn(from) ? from : undefined, next = pointTo(layout(), place, clicks, text);
      if (phase === 'down') begun = next && editor.keep(text ?? next);
      return moved(next);
    },
    grabs: (document, selection, at) => drawn.pointer?.grabs(document, selection, pointAt(at)) ?? false,
    pinch: (document, selection, { phase, from, to }) => drawn.pointer?.pinch(document, selection, phase, from.map(pointAt), to.map(pointAt)),
    cancel: (_, selection) => (drawn.pointer?.drawings.cancel() ? moved(selection && { ...selection }) : undefined),
    copy(document, selection) {
      const all = copied?.(document, textAt(selection, 1));
      return all && sharing && isDrawn(selection) ? sharing.shareDrawings(all, document, selection, (path) => areaOf(layout(), path)?.matrix.slice(4) as [number, number] | undefined) : all;
    },
    async paste(clipboard, files) {
      const picture = files.find(({ type }) => type.startsWith('image/'));
      if (picture && !clipboard['text/html'] && !clipboard['text/rtf']) {
        const [{ insertPicture }, { pictureFrom }] = await Promise.all([import('../edit/objects/index.ts'), import('../../core/drawing/edit/media.ts')]);
        const media = pictureFrom(new Uint8Array(await picture.arrayBuffer()), picture.type, picture.name);
        return (document, selection) => insertPicture(document, textAt(selection), media);
      }
      const [{ fromClipboard, isOwn }, { paste }] = await Promise.all([import('../edit/clipboard/exchange.ts'), import('../edit/clipboard/paste.ts')]);
      const clip = isOwn(clipboard) ? undefined : await (await import('../../core/edit/clipboard.ts')).drawingsFrom(clipboard);
      if (clip) {
        const { pasteDrawings } = await import('../edit/clipboard/drawings.ts');
        return (document, selection) => pasteDrawings(document, textAt(selection), clip);
      }
      const fragment = await fromClipboard(clipboard);
      return fragment === undefined ? undefined : (document, selection) => paste(document, textAt(selection), fragment);
    },
  };
}
