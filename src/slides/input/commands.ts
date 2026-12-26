// What keys, typing, the pointer and the clipboard do to a presentation, as commands without a browser in them.
import { chain, get, type Path, type TextPosition } from '../../core/document/op.ts';
import { equationBox } from '../../core/drawing/edit/insert.ts';
import { drawingsIn, nextDrawing } from '../../core/drawing/edit/keys.ts';
import { group, ungroup } from '../../core/drawing/edit/lists.ts';
import { drawingAt, type DrawingSelection } from '../../core/drawing/edit/places.ts';
import { pressDrawings, turnDrawings } from '../../core/drawing/edit/press.ts';
import type { SnapOptions } from '../../core/drawing/edit/snap.ts';
import { cellPath } from '../../core/drawing/edit/table.ts';
import type { Point } from '../../core/drawing/edit/transform.ts';
import type { DiagramFrame, Drawing } from '../../core/drawing/model.ts';
import { Equations, insertEquation, isEquationKey, type EquationCommands } from '../../core/math/edit/insert.ts';
import { asGroup } from '../../core/drawing/paint/drawing.ts';
import { PIXELS_PER_POINT } from '../../core/paint/show.ts';
import { caret, deleteSelection, isCaret, selectAll, selectOf, typeText, type TextSelection } from '../../core/text/edit/index.ts';
import { fieldOf, isMac, typeOver, type EditorInputOptions, type Input, type KeyPress, type Press } from '../../core/text/edit/input/index.ts';
import { onSlides, sheetAt, TEXT, textsOfDrawings } from '../edit/context.ts';
import { duplicateDrawings, insertDrawing, removeDrawings } from '../edit/drawings.ts';
import { inputRule, type InputRule } from '../edit/input-rules.ts';
import { onTexts, openText } from '../edit/text.ts';
import { environmentFor } from '../layout/environment.ts';
import { inCharts, lineEdges, lineStarts, sizeOfSheet, type SlideEnvironment } from '../layout/index.ts';
import type { Presentation } from '../model.ts';
import { laid, moveTo, paragraphOf, type SlideView } from './moving.ts';
import type { SlideCommands } from './pasting.ts';
import { SlidePointer } from './pointer.ts';
import { areCells, drawnIn, isDrawn, isText, type PresentationSelection } from './selection.ts';
import { doInput, empty, format, tab, write, type Diagrams } from './text.ts';

export interface SlideInputOptions extends EditorInputOptions<Presentation, PresentationSelection> {
  readonly sheet: () => Path | undefined;  // what is worked on: ['slides', 3], or its notes, ['slides', 3, 'notes'], a layout, a master
  readonly environment: () => SlideEnvironment; // that it is painted in
  readonly pointAt: (event: MouseEvent) => Point | undefined; // in points, from the corner of the slide; there are places beside it as well
  readonly zoom?: () => number;            // CSS pixels for a point: what drawings are taken by is as large at any. Default: 96 / 72
  readonly rules?: readonly InputRule[];   // what typing turns into by itself. Default: INPUT_RULES of slides/edit; none: nothing
  readonly snap?: (document: Presentation) => SnapOptions | undefined; // default: to the slide, its guides and the other drawings; undefined: to nothing
}

type PresentationEdit = ReturnType<Required<SlideCommands>['press']>;

// What is there besides the editor while somebody works, and what is only loaded when it is wanted.
export class Desk {
  readonly #options: SlideInputOptions;
  readonly pointer: SlidePointer;
  readonly equations = new Equations();
  diagrams: Diagrams | undefined;
  clipboard: typeof import('./clipboard.ts') | undefined;
  #diagrams: Promise<void> | undefined;
  #clipboard: Promise<typeof import('./clipboard.ts')> | undefined;

  constructor(options: SlideInputOptions) {
    this.#options = options;
    const { editor, zoom = () => PIXELS_PER_POINT, snap } = options;
    this.pointer = new SlidePointer({ editor, zoom, equations: this.equations, view: (document) => this.view(document), ...(snap && { snap }) });
  }

  view(document: Presentation): SlideView | undefined {
    const path = this.#options.sheet(), sheet = path && sheetAt(document, path);
    return sheet && { sheet, environment: this.#options.environment(), ...(this.diagrams && { diagrams: this.diagrams }) };
  }
  list(): Path | undefined {
    const path = this.#options.sheet();
    return path && [...path, 'shapes'];
  }

  // Without a network the next time tries again.
  loadClipboard(): Promise<typeof import('./clipboard.ts')> {
    return (this.#clipboard ??= import('./clipboard.ts').then((all) => (this.clipboard = all)).catch((problem: unknown) => {
      this.#clipboard = undefined;
      throw problem;
    }));
  }
  loadDiagrams(): Promise<void> {
    return (this.#diagrams ??= import('./diagram.ts').then((all) => { this.diagrams = all; }).catch(() => { this.#diagrams = undefined; }));
  }
}

const NO_TEXT = { text: '', from: 0, to: 0 } as const, NOT_WRITING = { ...NO_TEXT, quiet: true } as const;

export function slideCommands({ editor, pointAt, rules }: Pick<SlideInputOptions, 'editor' | 'pointAt' | 'rules'>, desk: Desk): SlideCommands & EquationCommands<Presentation, PresentationSelection> {
  const { pointer } = desk, to = (selection: PresentationSelection | undefined) => selection && { ops: [], selection };
  let column: { readonly x?: number; readonly selection: TextSelection } | undefined; // that the caret keeps to from line to line

  const contextOf = (document: Presentation, selection: PresentationSelection) => {
    const view = desk.view(document), [first] = drawnIn(document, selection).drawings;
    if (view && isText(selection) && selection.focus.path.includes('chart')) return inCharts(view.environment);
    return view?.diagrams && first && drawingAt(document, first.path)?.type === 'diagram' ? view.diagrams.inDiagrams(view.environment) : TEXT;
  };

  const placing = (document: Presentation) => (at: TextPosition) => { const view = desk.view(document); return view && paragraphOf(view, at); };

  // To the end of what is written in a shape, into the first cell of a table, to the first point of a diagram.
  const open = (document: Presentation, selection: DrawingSelection): PresentationEdit => {
    const { drawings: [first, ...more] } = selection, drawing = first && !more.length ? drawingAt(document, first.path) : undefined;
    if (!first || !drawing) return undefined;
    if (drawing.type === 'table') return to(selectAll(document, caret([...cellPath(first.path, 0, 0), 'text'], 0)));
    if (drawing.type === 'diagram') return desk.diagrams && drawing.content?.points.length ? to(selectAll(document, caret([...first.path, 'content', 'points', 0, 'text'], 0))) : undefined;
    if (drawing.type === 'chart' || drawing.type === 'object') return pointer.write(document, selection);
    const opened = openText(document, first);
    return opened.selection && { ops: opened.ops, selection: opened.selection };
  };

  return {
    field(document, selection) {
      const view = desk.view(document), drawn = drawnIn(document, selection);
      if (view && hasDiagram(document, desk.list()!)) void desk.loadDiagrams();
      if (!isText(selection) ? !isDrawn(selection) || drawn.drawings.length : !isCaret(selection)) desk.loadClipboard().catch(() => {});
      if (isDrawn(selection)) pointer.charts.parts(document, selection); // which loads what they take
      if (!isText(selection)) return NOT_WRITING;
      if (areCells(selection)) return NO_TEXT;
      if (selection.equation || view?.environment.inEquations) desk.equations.prepare();
      const inEquation = desk.equations.now?.field(document, selection);
      if (inEquation) return inEquation;
      const linesOf = (path: Path, from: number, to: number): readonly number[] => (view ? lineStarts(view.sheet, path, from, to, view.environment) : []);
      const isShownAsIs = view && laid(view, selection.focus).path === selection.focus.path; // but in a diagram
      return fieldOf(document, selection, undefined, isShownAsIs ? linesOf : undefined);
    },
    ready(document, selection) {
      if (!isText(selection)) return undefined;
      const isInDiagram = !desk.diagrams && drawingAt(document, drawnIn(document, selection).drawings[0]?.path ?? [])?.type === 'diagram';
      return isInDiagram ? desk.loadDiagrams() : desk.equations.ready(selection);
    },
    type(document, selection, typing) {
      const inEquation = isText(selection) ? desk.equations.type(document, selection, typing) : undefined;
      if (inEquation) return inEquation;
      if (isText(selection)) return areCells(selection) ? (typing.text ? write(document, selection, typing.text) : undefined) : typeOver(document, selection, typing, typeText);
      const opened = isDrawn(selection) && typing.text ? open(document, selection) : undefined;
      return opened && chain<Presentation, PresentationSelection>(document, opened.selection, () => opened, (document, selection) => (isText(selection) ? write(document, selection, typing.text) : { ops: [], selection }));
    },
    typed: (document, selection) => (isText(selection) && isCaret(selection) ? inputRule(document, selection, contextOf(document, selection), rules) : undefined),
    input(document, selection, input) {
      const made = input.does === 'enter' ? pointer.finish(document, selection) : undefined;
      if (made) return made;
      if (!isText(selection)) return isDrawn(selection) ? inputDrawn(document, selection, input) : undefined;
      const inEquation = desk.equations.now?.input(document, selection, input);
      if (inEquation) return inEquation;
      const context = contextOf(document, selection);
      if (input.does !== 'delete' || input.unit !== 'line' || !isCaret(selection)) return doInput(document, selection, input, context, desk.diagrams);
      const view = desk.view(document), { path, offset } = selection.focus, edges = view && lineEdges(view.sheet, laid(view, selection.focus), view.environment), edge = input.direction < 0 ? edges?.start : edges?.end;
      if (!edge || edge.offset === offset || edge.path.join() !== path.join()) return doInput(document, selection, { ...input, unit: 'letter' }, context, desk.diagrams); // as on a Mac, on to the next line
      return deleteSelection(document, selectOf({ path, from: Math.min(offset, edge.offset), to: Math.max(offset, edge.offset) }));
    },
    key(document, selection, event) {
      if (event.altKey) desk.equations.prepare(); // for what comes next may be =
      if (isEquationKey(event)) return newEquation(document, selection);
      if (!isDrawn(selection) || !selection.drawings.length) return undefined;
      return turnDrawings(document, selection, event, optionsOf(document)) ?? shortcut(document, selection, event);
    },
    press(document, selection, press) {
      if (press.does === 'escape' && pointer.cancel()) return to({ ...selection });
      const made = press.does === 'enter' ? pointer.finish(document, selection) : undefined;
      if (made) return made;
      return isText(selection) ? pressText(document, selection, press) : isDrawn(selection) ? pressDrawn(document, selection, press) : undefined;
    },
    point: (document, selection, pressed) => pointer.point(document, selection, pressed, pointAt(pressed.event)),
    over: (_, __, at) => pointer.drawings.over(pointAt(at)),
    grabs: (document, selection, at) => pointer.grabs(document, selection, pointAt(at)),
    pinch: (document, selection, { phase, from, to }) => pointer.pinch(document, selection, phase, from.map(pointAt), to.map(pointAt)),
    cancel: (_, selection) => (pointer.leave() ? to(selection && { ...selection }) : undefined),
    copy: (document, selection) => (isText(selection) ? desk.equations.now?.copy(document, selection) : undefined) ?? desk.clipboard?.copied(document, selection, desk.view(document)!.environment, editor),
    newEquation,
    onEquation: (...changes) => (document, selection) => (isText(selection) ? desk.equations.now?.inEquation(document, selection, changes) : undefined),
    async paste(clipboard, files, look) {
      const command = await (await desk.loadClipboard()).pasted(clipboard, files, () => desk.list(), editor, look);
      return (document, selection) => (isText(selection) ? desk.equations.now?.paste(document, selection, clipboard['text/plain'] ?? '') : undefined) ?? command?.(document, selection);
    },
  };

  // Where somebody writes, in the shape that is selected, or else in a text box of its own. In charts and diagrams there are none.
  function newEquation(document: Presentation, selection: PresentationSelection): PresentationEdit {
    const view = desk.view(document), list = desk.list(), insert = (document: Presentation, selection: PresentationSelection) => (isText(selection) ? insertEquation(document, selection, { display: true }) : { ops: [], selection });
    if (!view || !list) return undefined;
    const { type } = drawingAt(document, drawnIn(document, selection).drawings[0]?.path ?? []) ?? {};
    if (isText(selection)) return areCells(selection) || type === 'chart' || type === 'diagram' ? undefined : insert(document, selection);
    const into = type === 'shape' && isDrawn(selection) ? open(document, selection) : undefined, { width, height } = sizeOfSheet(view.sheet);
    if (into) return chain<Presentation, PresentationSelection>(document, into.selection, () => into, insert);
    return chain<Presentation, PresentationSelection>(document, selection, (document) => insertDrawing(document, list, equationBox(width * 0.45, height * 0.45)),
      (document, selection) => (isDrawn(selection) ? open(document, selection) : undefined) ?? { ops: [], selection }, insert);
  }

  // A diagram that has been edited is drawn anew, and becomes the shapes that one sees.
  function shownBy(document: Presentation, diagram: DiagramFrame): readonly Drawing[] {
    const view = desk.view(document);
    return view ? asGroup(diagram, environmentFor(view.sheet, view.environment)).children : [];
  }

  function optionsOf(document: Presentation) { return onSlides(document, desk.view(document)?.environment.presets); }

  // ---- text ----

  function pressText(document: Presentation, selection: TextSelection, press: Press): PresentationEdit {
    const inEquation = desk.equations.now?.press(document, selection, press, placing(document));
    if (inEquation) return inEquation;
    switch (press.does) {
      case 'move': {
        const view = desk.view(document), next = view && moveTo(view, selection, press, column?.selection === selection ? column.x : undefined);
        column = next;
        const isStep = (press.to === 'left' || press.to === 'right') && !press.reach && !press.extend;
        return to((isStep && next && desk.equations.now?.entered(document, selection, next.selection)) || next?.selection);
      }
      case 'tab': return tab(document, selection, press.back, contextOf(document, selection), desk.diagrams);
      case 'enter': return press.held === 'command' ? nextText(document, selection) : undefined;
      case 'all': return to(selectAll(document, selection));
      case 'delete': return areCells(selection) ? empty(document, selection) : undefined;
      case 'escape': case 'edit': case 'drawings': return to(drawnIn(document, selection)); // out of the text: its shape is selected
      default: return undefined;
    }
  }

  // Into the next shape that has text, or a place for some.
  function nextText(document: Presentation, selection: TextSelection): PresentationEdit {
    const all = drawingsIn(document, desk.list() ?? []), own = drawnIn(document, selection).drawings[0]?.path[(desk.list() ?? []).length], at = all.findIndex((path) => path.at(-1) === own);
    const next = all.slice(at + 1).find((path) => { const drawing = drawingAt(document, path); return drawing?.type === 'shape' && (drawing.text || drawing.placeholder); });
    const { ops, selection: caret } = next ? openText(document, { path: next }) : { ops: [], selection: undefined };
    return caret && { ops, selection: caret };
  }

  // ---- drawings ----

  function pressDrawn(document: Presentation, selection: DrawingSelection, press: Press): PresentationEdit {
    const all = drawingsIn(document, desk.list() ?? []), isNone = !selection.drawings.length, inChart = pointer.charts.press(document, selection, press);
    if (inChart) return inChart;
    switch (press.does) {
      case 'delete': return isNone ? undefined : removeDrawings(document, selection);
      case 'enter': return open(document, selection);
      case 'all': return to({ drawings: all.map((path) => ({ path })) });
      case 'drawings': return to(nextDrawing(document, selection, all));
      case 'move': if (isNone) return undefined;
    }
    const edit = pressDrawings(document, selection, press, { ...optionsOf(document), all });
    if (edit) return edit;
    return press.does === 'escape' && !isNone ? to({ drawings: [] }) : press.does === 'edit' ? open(document, selection) : undefined;
  }

  function inputDrawn(document: Presentation, selection: DrawingSelection, input: Input): PresentationEdit {
    if (!selection.drawings.length) return undefined;
    switch (input.does) {
      case 'enter': case 'lineBreak': return pressDrawn(document, selection, { does: 'edit' });
      case 'delete': return pressDrawn(document, selection, { does: 'delete', back: true });
      case 'cut': return removeDrawings(document, selection);
      default: return { ops: onTexts(document, textsOfDrawings(document, selection), (text, context) => format(document, text, input, context) ?? { ops: [] }), selection };
    }
  }

  // The keys that every such program has for this, for while drawings are selected the browser has no use for them.
  function shortcut(document: Presentation, selection: DrawingSelection, { key, shiftKey, ctrlKey, altKey, metaKey }: KeyPress): PresentationEdit {
    if (altKey || !(isMac() ? metaKey && !ctrlKey : ctrlKey && !metaKey)) return undefined;
    const letter = key.toLowerCase();
    if (letter === 'd' && !shiftKey) return pointer.drawings.duplicate(document, selection);
    return letter === 'g' ? (shiftKey ? ungroup(document, selection, { shapesOf: (diagram) => shownBy(document, diagram) }) : group(document, selection, optionsOf(document))) : undefined;
  }
}

const hasDiagram = (document: Presentation, list: Path): boolean => (get(document, list) as readonly Drawing[] | undefined ?? []).some(({ type }) => type === 'diagram');
