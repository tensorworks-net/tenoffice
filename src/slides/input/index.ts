// Working on a slide that is shown in a browser: keys, input methods, the pointer and the clipboard, all of it done by the
// commands of slides/edit on what slides/layout has laid out. An application only has to say which slide it is and where:
//
//   const editor = editPresentation<PresentationSelection>(presentation);
//   const input = slideInput({
//     editor,
//     sheet: () => ['slides', index],
//     environment: () => environment,                                // for the slide to say what goes where: { ...environment, prompts: true }
//     pointAt: (event) => [x, y],                                    // in points, from the corner of the slide
//     changed() {
//       …                                   // paint `input.shown.document`, `input.marks()` over it, and a caret at `input.caret`
//       input.place(…);                     // where the caret is
//     },
//   });
//   const stop = input.listen(element);
//
// What is selected is text (`isText`) or drawings (`isDrawn`), or none of them: { drawings: [] }. Commands for buttons are made to
// work on either by `onText`, `onDrawn` and `onCells`: `input.run(onDrawn((document, selection) => setLook(document, selection, …)))`.
// What has to follow a change, such as text that is fitted anew, is added to each of them. For the list of the slides beside it there is overview/.
import type { ChartSelection } from '../../core/chart/edit/context.ts';
import type { ChartCommand } from '../../core/chart/edit/pointer/selected.ts';
import type { DrawingPointer, GripLook } from '../../core/drawing/edit/pointer/index.ts';
import type { Editing } from '../../core/edit/editing.ts';
import type { EquationCommands } from '../../core/math/edit/insert.ts';
import type { Scene } from '../../core/paint/scene.ts';
import type { Command } from '../../core/text/edit/input/index.ts';
import type { Point } from '../../core/drawing/edit/transform.ts';
import { settled } from '../edit/settle.ts';
import { fitting, type SlideCaret } from '../layout/index.ts';
import type { Presentation } from '../model.ts';
import { Desk, slideCommands, type SlideInputOptions } from './commands.ts';
import { caretOf } from './moving.ts';
import { PastingInput } from './pasting.ts';
import type { SlideShown } from './pointer.ts';
import { isText, type PresentationSelection } from './selection.ts';

export type { PasteLook } from './clipboard.ts';
export type { SlideInputOptions } from './commands.ts';
export { caretOf, moveTo, selectedRects, type Moved, type SlideView } from './moving.ts';
export type { SlideShown } from './pointer.ts';
export type { ChartCommand } from '../../core/chart/edit/pointer/selected.ts';
export { areCells, cellsOf, drawnIn, isDrawn, isText, onCells, onDrawn, onText, type PresentationSelection } from './selection.ts';

const NOTHING: PresentationSelection = { drawings: [] };

export class SlideInput extends PastingInput implements EquationCommands<Presentation, PresentationSelection> {
  readonly #editor: Editing<Presentation, PresentationSelection>;
  readonly #desk: Desk;
  #now: SlideShown | undefined;
  readonly newEquation: EquationCommands<Presentation, PresentationSelection>['newEquation']; // where nobody writes, in a text box of its own
  readonly onEquation: EquationCommands<Presentation, PresentationSelection>['onEquation'];

  constructor(options: SlideInputOptions) {
    const desk = new Desk(options), { editor, through, changed } = options, commands = slideCommands(options, desk);
    super({
      ...options,
      changed: () => {
        editor.selection ??= NOTHING;      // what was selected is gone
        changed?.();
      },
      through: (document, selection, edit) => settled(document, through?.(document, selection, edit) ?? edit, fitting(options.environment())),
    }, commands);
    ({ newEquation: this.newEquation, onEquation: this.onEquation } = commands);
    editor.selection ??= NOTHING;
    this.#editor = editor;
    this.#desk = desk;
  }

  // What is to be painted: the presentation of the editor, but while something is dragged as it would be then. The same object as long as
  // nothing has changed.
  get shown(): SlideShown {
    const { document, selection = NOTHING } = this.#editor, dragged = this.#desk.pointer.shown(document, selection);
    if (dragged) return dragged;
    return this.#now?.document === document && this.#now.selection === selection ? this.#now : (this.#now = { document, selection });
  }

  // What is painted over the slide: the text and the cells that are selected, and what drawings are taken by.
  marks(look?: GripLook): Scene {
    const { document, selection } = this.#editor;
    return selection ? this.#desk.pointer.marks(document, selection, look) : [];
  }

  // Undefined: nobody is writing, or something is selected. While selected text is dragged, where it would go.
  get caret(): SlideCaret | undefined {
    const { document, selection } = this.#editor, view = this.#desk.view(document), { goal } = this.#desk.pointer, at = goal ? { anchor: goal, focus: goal } : selection;
    return view && at && isText(at) ? caretOf(view, at) : undefined;
  }

  // For CSS, over a point of the slide. Undefined: over nothing.
  cursor(at: Point): string | undefined { return this.#desk.pointer.cursor(this.#editor.document, this.#editor.selection, at); }

  // The chart that is selected, with the part of it that was clicked, if one was: `{ path, element }`, as core/chart/edit wants it.
  get chart(): ChartSelection | undefined {
    const { document, selection } = this.#editor;
    return selection && this.#desk.pointer.chart(document, selection);
  }
  // Commands for buttons on that: `input.run(input.onChart((document, chart) => setLegend(document, chart, { position: 'right' })))`.
  onChart(command: ChartCommand<Presentation>): Command<Presentation, PresentationSelection> {
    return (document, selection) => this.#desk.pointer.onChart(document, selection, command);
  }

  // `input.drawings().draw(tool)`: the next drag draws something new. `….edit(mode)`: the points of a shape, or the crop of a picture.
  drawings(): DrawingPointer<Presentation> { return this.#desk.pointer.drawings; }
}

export const slideInput = (options: SlideInputOptions): SlideInput => new SlideInput(options);
