// What keys, typing, the pointer and the clipboard do to a Word document that has been laid out, as commands without a browser in
// them.
import { chain, type Edit, type Path } from '../../core/document/op.ts';
import type { DrawingSelection } from '../../core/drawing/edit/places.ts';
import type { GripLook } from '../../core/drawing/edit/pointer/index.ts';
import { needsPainters } from '../../core/drawing/paint/load.ts';
import { PIXELS_PER_POINT } from '../../core/paint/show.ts';
import type { MathChange } from '../../core/math/edit/rows.ts';
import type { Scene } from '../../core/paint/scene.ts';
import type { PagePoint } from '../../core/paint/stack.ts';
import { Equations, insertEquation, isEquationKey, type EquationCommands } from '../../core/math/edit/insert.ts';
import { isCaret, selectAll, selectOf, type TextEdit, type TextSelection } from '../../core/text/edit/index.ts';
import { fieldOf, typeOver, type Clipboard, type Command, type Commands, type EditorInputOptions, type Pointer, type Press } from '../../core/text/edit/input/index.ts';
import type { Revision } from '../../core/text/properties.ts';
import { PAGE_BREAK } from '../../core/text/text.ts';
import { isOwnEquation } from '../edit/equations.ts';
import { doInput } from '../edit/input.ts';
import { inputRule } from '../edit/input-rules.ts';
import { tab } from '../edit/keys.ts';
import { deleteSelection, nothing, typeText } from '../edit/text.ts';
import { insertEmbed } from '../edit/whole.ts';
import type { WordLayout } from '../layout/layout.ts';
import { lineEdges, lineStarts, placedParagraph } from '../layout/positions.ts';
import type { WordDocument } from '../model.ts';
import { areaOf, moveTo, pointTo, sideOf } from './moving.ts';
import type { WordPointer } from './pointer.ts';
import { chartAround, isDrawn, textAt, type WordSelection } from './selection.ts';

export interface WordInputOptions extends Omit<EditorInputOptions<WordDocument, WordSelection>, 'through'> {
  readonly layout: () => WordLayout;       // of the document as it is now
  readonly pointAt: (event: MouseEvent) => PagePoint | undefined;
  readonly zoom?: () => number;            // CSS pixels for a point: what drawings are taken by is as large at any. Default: 96 / 72
  readonly refused?: () => void;           // something was not done, for it is in a content control that is locked, or the document is protected
  readonly recording?: () => Revision | undefined; // who tracks changes, while one does: for those within equations, all others go `through` that
  readonly through?: (document: WordDocument, selection: TextSelection, edit: TextEdit) => TextEdit; // `tracked`: what is done to drawings is not recorded, but for deleting them
}

// What is done to drawings, loaded when there are some, or somebody wants to draw one.
export class Drawn {
  readonly #options: Pick<WordInputOptions, 'layout' | 'zoom' | 'editor'>;
  #loading: Promise<WordPointer> | undefined;
  keys: typeof import('./drawings.ts') | undefined;
  pointer: WordPointer | undefined;

  constructor(options: Pick<WordInputOptions, 'layout' | 'zoom' | 'editor'>) { this.#options = options; }

  load(): Promise<WordPointer> {
    return (this.#loading ??= Promise.all([import('./drawings.ts'), import('./pointer.ts')]).then(([keys, { WordPointer }]) => {
      this.keys = keys;
      return (this.pointer = new WordPointer(this.#options, this.#options.zoom ?? (() => PIXELS_PER_POINT)));
    }).catch((problem: unknown) => {
      this.#loading = undefined;           // without a network the next time tries again
      throw problem;
    }));
  }
}

// The ends of selected text for whoever touches the screen. What they are is loaded when the first finger comes.
export class Fingers {
  readonly #options: Pick<WordInputOptions, 'layout' | 'zoom'>;
  #knobs: typeof import('./knobs.ts') | undefined;
  #isFinger = false;                       // the last that has gone down was one
  isHolding = false;                       // a knob, which goes from letter to letter even if there was a tap just before
  #lift: readonly [x: number, y: number] = [0, 0]; // from the finger on a knob to the letters that it is for

  constructor(options: Pick<WordInputOptions, 'layout' | 'zoom'>) { this.#options = options; }

  get #zoom(): number { return this.#options.zoom?.() ?? PIXELS_PER_POINT; }

  grabs(selection: WordSelection | undefined, place: PagePoint | undefined): boolean {
    this.#isFinger = true;
    if (!this.#knobs) import('./knobs.ts').then((all) => { this.#knobs = all; }).catch(() => {}); // without them a finger still selects words
    return place !== undefined && selection !== undefined && this.#knobs?.knobAt(this.#options.layout(), selection, place, this.#zoom) !== undefined;
  }

  // What is selected with the end that is taken now as its focus, if it is one that has been pressed.
  press(selection: WordSelection | undefined, place: PagePoint | undefined, touch: Pointer<unknown>['touch']): TextSelection | undefined {
    this.#isFinger = touch !== undefined;
    const held = touch === 'drag' && place && selection ? this.#knobs?.knobAt(this.#options.layout(), selection, place, this.#zoom) : undefined;
    this.#lift = held?.lift ?? [0, 0];
    this.isHolding = held !== undefined;
    return held?.knob.selection;
  }
  lifted(place: PagePoint | undefined): PagePoint | undefined { return place && { ...place, x: place.x + this.#lift[0], y: place.y + this.#lift[1] }; }

  marks(selection: WordSelection, page: number, look: GripLook): Scene {
    const zoom = this.#zoom;
    return this.#isFinger && this.#knobs ? this.#knobs.paintKnobs(this.#knobs.knobsOf(this.#options.layout(), selection, zoom), page, { zoom, ...look }) : [];
  }
}

const NO_TEXT = { text: '', from: 0, to: 0 };

export function wordCommands({ editor, layout, pointAt, recording }: WordInputOptions, drawn: Drawn, equations = new Equations(), fingers = new Fingers({ layout })): Commands<WordDocument, WordSelection> & EquationCommands<WordDocument, WordSelection> {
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

  // What is written in an equation is recorded there, unless that is new itself.
  const recorded = (document: WordDocument) => (path: Path, change: MathChange): MathChange => {
    const who = recording?.();
    return who && !isOwnEquation(document, path, who) ? equations.now!.tracking(who, change) : change;
  };
  // In a chart there are none.
  const newEquation = (document: WordDocument, selection: WordSelection): Edit<WordSelection> | undefined => {
    const into = isDrawn(selection) ? drawn.keys?.writeIn(layout(), selection) : { ops: [], selection }, insert = (document: WordDocument, selection: TextSelection) => insertEquation(document, selection, { display: 'centerGroup', insert: insertEmbed });
    return into && !chartAround(into.selection) ? chain<WordDocument, TextSelection>(document, into.selection, () => into, insert) : undefined;
  };

  // Writing while a drawing is selected is writing in it.
  const typeIn = (document: WordDocument, selection: DrawingSelection, text: string): TextEdit | undefined => {
    const into = drawn.pointer?.open(document, selection) ?? drawn.keys?.writeIn(layout(), selection);
    return into && chain<WordDocument, TextSelection>(document, into.selection, () => into, (document, selection) => typeText(document, selection, text));
  };

  // The keys for the part of a chart that is selected.
  const pressPart = (document: WordDocument, selection: DrawingSelection, press: Press): Edit<WordSelection> | undefined => drawn.pointer && (
    drawn.pointer.charts.press(document, selection, press) ?? (press.does === 'enter' || press.does === 'edit' ? drawn.pointer.open(document, selection) : undefined));

  return {
    field(document, selection) {
      if (!drawn.pointer && needsPainters(document, {})) drawn.load().catch(() => {}); // there are drawings, or something as rare
      if (isDrawn(selection) || !isCaret(selection)) loadCopy();
      if (isDrawn(selection)) {
        loadSharing();
        drawn.pointer?.charts.parts(document, selection); // which loads what they take
        return NO_TEXT;
      }
      if (selection.equation || layout().context.environment.inEquations) equations.prepare();
      const inEquation = equations.now?.field(document, selection);
      if (inEquation) return inEquation;
      // Of a layout that is not up to date yet nobody knows where the lines end.
      return fieldOf(document, selection, undefined, layout().document === document ? (path, from, to) => lineStarts(layout(), path, from, to) : undefined);
    },
    ready: (_, selection) => (isDrawn(selection) ? undefined : equations.ready(selection)),
    type: (document, selection, typing) => (isDrawn(selection) ? typeIn(document, selection, typing.text)
      : equations.type(document, selection, typing, recorded(document)) ?? typeOver(document, selection, typing, typeText)),
    typed: (document, selection) => (isDrawn(selection) || chartAround(selection) ? undefined : inputRule(document, selection)),
    input(document, selection, input) {
      const made = input.does === 'enter' ? drawn.pointer?.finish(document, selection) : undefined;
      if (made) return made;
      if (isDrawn(selection)) {
        const press: Press | undefined = input.does === 'enter' ? { does: 'edit' } : input.does === 'delete' ? { does: 'delete', back: false } : undefined;
        return (press && pressPart(document, selection, press)) ?? drawn.keys?.inputDrawing(layout(), selection, input);
      }
      const inEquation = equations.now?.input(document, selection, input, recorded(document));
      if (inEquation) return inEquation;
      if (input.does !== 'delete' || input.unit !== 'line' || !isCaret(selection)) return doInput(document, selection, input);
      const { path, offset } = selection.focus, line = lineEdges(layout(), selection.focus, sideOf(selection)), edge = input.direction < 0 ? line?.start : line?.end;
      if (!edge || edge.offset === offset) return doInput(document, selection, { ...input, unit: 'letter' }); // as on a Mac, on to the next line
      return deleteSelection(document, selectOf({ path, from: Math.min(offset, edge.offset), to: Math.max(offset, edge.offset) }));
    },
    newEquation,
    onEquation: (...changes) => (document, selection) => (isDrawn(selection) ? undefined : equations.now?.inEquation(document, selection, changes, recorded(document))),
    key(document, selection, event) {
      if (event.altKey) equations.prepare(); // for what comes next may be =
      if (isEquationKey(event)) return newEquation(document, selection);
      return isDrawn(selection) ? drawn.keys?.turnDrawing(document, selection, event) : undefined;
    },
    press(document, selection, press) {
      if (press.does === 'escape' && drawn.pointer?.charts.cancel()) return moved({ ...selection });
      if (isDrawn(selection)) return pressPart(document, selection, press) ?? drawn.keys?.pressDrawing(layout(), selection, press);
      const inEquation = equations.now?.press(document, selection, press, (at) => placedParagraph(layout(), at));
      if (inEquation) return inEquation;
      if (chartAround(selection) && (press.does === 'tab' || press.does === 'enter')) return undefined; // of these a title has none
      if (press.does === 'move') {
        const next = moveTo(layout(), selection, press, column?.selection === selection ? column.x : undefined);
        column = next;
        const isStep = (press.to === 'left' || press.to === 'right') && !press.reach && !press.extend;
        return moved((isStep && equations.now?.entered(document, selection, next.selection)) || next.selection);
      }
      switch (press.does) {
        case 'tab': {
          const edit = tab(document, selection, press.back);
          return edit.ops.length ? chain(document, selection, () => edit, (document, selection) => inputRule(document, selection) ?? nothing(selection)) : edit; // '1.' and Tab make a list
        }
        case 'enter': return press.held === 'command' ? typeText(document, selection, PAGE_BREAK) : undefined;
        case 'all': return moved(selectAll(document, selection));
        case 'drawings': return moved(drawn.keys?.firstDrawing(document, selection));
        case 'escape': return moved(drawn.keys?.shapeAround(selection));
        default: return undefined;
      }
    },
    point(document, selection, pointer) {
      const { event, phase, clicks, touch } = pointer, at = pointAt(event), end = phase === 'down' ? fingers.press(selection, at, touch) : undefined, place = fingers.lifted(at);
      if (end) {
        isDrawing = false;
        begun = editor.keep(end);
        return moved(end);
      }
      const edit = phase === 'down' || isDrawing ? drawn.pointer?.point(document, selection, pointer, place) : undefined;
      if (phase === 'down') isDrawing = edit !== undefined;
      if (isDrawing || !place || phase === 'up') return edit;
      const from = phase === 'drag' ? editor.restore(begun) : event.shiftKey ? selection : undefined, text = from && !isDrawn(from) ? from : undefined, next = pointTo(layout(), place, fingers.isHolding ? 1 : clicks, text, undefined, equations.now);
      if (phase === 'down') begun = next && editor.keep(text ?? next);
      return moved(next);
    },
    over: (_document, _selection, at) => drawn.pointer?.over(pointAt(at)) ?? false,
    grabs(document, selection, at) {
      const place = pointAt(at), isDrawing = drawn.pointer?.grabs(document, selection, place) ?? false; // both are told that it is a finger
      return fingers.grabs(selection, place) || isDrawing;
    },
    pinch: (document, selection, { phase, from, to }) => drawn.pointer?.pinch(document, selection, phase, from.map(pointAt), to.map(pointAt)),
    cancel: (_, selection) => (drawn.pointer?.drawings.cancel() ? moved(selection && { ...selection }) : undefined),
    copy(document, selection) {
      const inEquation = isDrawn(selection) ? undefined : equations.now?.copy(document, selection);
      if (inEquation) return inEquation;
      const all = copied?.(document, textAt(selection, 1));
      return all && sharing && isDrawn(selection) ? sharing.shareDrawings(all, document, selection, (path) => areaOf(layout(), path)?.matrix.slice(4) as [number, number] | undefined) : all;
    },
    async paste(clipboard, files) {
      const command = await pasted(clipboard, files);
      return (document, selection) => (isDrawn(selection) ? undefined : equations.now?.paste(document, selection, clipboard['text/plain'] ?? '', recorded(document))) ?? command?.(document, selection);
    },
  };

  async function pasted(clipboard: Clipboard, files: readonly File[]): Promise<Command<WordDocument, WordSelection> | undefined> {
    const picture = files.find(({ type }) => type.startsWith('image/'));
    if (picture && !clipboard['text/rtf'] && await isPicture(clipboard['text/html'])) {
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
    return (document, selection) => {
      if (!isDrawn(selection) && chartAround(selection)) return typeText(document, selection, (clipboard['text/plain'] ?? '').replace(/\r\n?/g, '\n')); // which has no room for more
      return fragment === undefined ? undefined : paste(document, textAt(selection), fragment);
    };
  }
}

// Beside a picture that is copied in a browser there is a page that only shows it.
const isPicture = async (html: string | undefined): Promise<boolean> => !html || (await import('../../core/html/pictures.ts')).isOnlyPicture(html);
