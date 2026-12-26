// The list of the slides, beside the one that is worked on or as an overview: slides are chosen there, moved, copied, deleted and
// added, by keys and the pointer.
//
//   const overview = overviewInput({
//     editor,                                                       // the same as for the slide
//     current: () => index,                                         // the slide that is seen
//     slideAt: (event) => ({ index, isBehind }),                    // under the pointer, and whether in its second half
//     changed() { … },                                              // mark `overview.chosen`, show the last of them, and a line at `overview.goal`
//   });
//   const stop = overview.listen(element);
import { chain, type Path } from '../../../core/document/op.ts';
import type { Editor } from '../../../core/edit/editor.ts';
import { EditorInput, isMac, type Commands, type EditorInputOptions, type Press } from '../../../core/text/edit/input/index.ts';
import { newGuid } from '../../../core/drawing/edit/ids.ts';
import { selectSlides, type SlideSelection } from '../../edit/context.ts';
import { settled } from '../../edit/settle.ts';
import { addSlide, duplicateSlides, moveSlides, removeSlides } from '../../edit/slides.ts';
import type { SlideEnvironment } from '../../layout/index.ts';
import type { Presentation } from '../../model.ts';
import type { PresentationSelection } from '../selection.ts';

export interface OverviewOptions extends EditorInputOptions<Presentation, PresentationSelection> {
  readonly current: () => number;
  readonly slideAt: (event: MouseEvent) => { readonly index: number; readonly isBehind: boolean } | undefined;
  readonly columns?: () => number;         // how many stand beside each other. Default: 1
  readonly environment: () => SlideEnvironment; // for pictures of what is copied
}

type SlidesEdit = ReturnType<Required<Commands<Presentation, PresentationSelection>>['press']>;

// What is being dragged, and to where: before which slide.
export interface Dragging { goal: number | undefined }

const indexesOf = ({ slides }: SlideSelection): number[] => slides.map(({ path }) => path[1] as number);
// The first of them is where a range began, the last where one is.
const range = (from: number, to: number): SlideSelection => selectSlides(...Array.from({ length: Math.abs(to - from) + 1 }, (_, i) => (to > from ? from + i : from - i)));

export function overviewCommands({ current, slideAt, columns = () => 1, environment }: Omit<OverviewOptions, 'editor'>, dragging: Dragging): Commands<Presentation, PresentationSelection> {
  const from = newGuid(), to = (selection: SlideSelection): SlidesEdit => ({ ops: [], selection });
  const chosenIn = (selection: PresentationSelection | undefined): SlideSelection => (selection && 'slides' in selection && selection.slides.length ? selection : selectSlides(current()));
  let clipboard: typeof import('../clipboard.ts') | undefined, loading: Promise<typeof import('../clipboard.ts')> | undefined;
  const load = (): Promise<typeof import('../clipboard.ts')> => (loading ??= import('../clipboard.ts').then((all) => (clipboard = all)).catch((problem: unknown) => {
    loading = undefined;                   // without a network the next time tries again
    throw problem;
  }));
  let pressed: { readonly index: number; readonly wasChosen: boolean; readonly isMoved: boolean } | undefined;

  const step = (press: Extract<Press, { readonly does: 'move' }>, at: number, count: number): number => {
    const STEPS = { left: -1, right: 1, up: -columns(), down: columns(), pageUp: -columns(), pageDown: columns(), home: -count, end: count } as const;
    const next = at + STEPS[press.to];
    return Math.abs(STEPS[press.to]) > 1 && press.to !== 'home' && press.to !== 'end' && (next < 0 || next >= count) ? at : Math.max(0, Math.min(count - 1, next));
  };

  return {
    field() {
      load().catch(() => {});
      return { text: '', from: 0, to: 0 };
    },
    type: () => undefined,
    input(document, selection, input) {
      if (input.does === 'enter') return addSlide(document, chosenIn(selection));
      return input.does === 'delete' || input.does === 'cut' ? removeSlides(document, chosenIn(selection)) : undefined;
    },
    key(document, selection, { key, shiftKey, ctrlKey, altKey, metaKey }) {
      return key.toLowerCase() === 'd' && !shiftKey && !altKey && (isMac() ? metaKey : ctrlKey) ? duplicateSlides(document, chosenIn(selection)) : undefined;
    },
    press(document, selection, press) {
      const chosen = chosenIn(selection), all = indexesOf(chosen), at = all.at(-1)!, count = document.slides.length;
      if (!count) return undefined;
      switch (press.does) {
        case 'move': {
          if (!press.reach || press.extend) return to(press.extend ? range(all[0]!, step(press, at, count)) : selectSlides(step(press, at, count)));
          // With Ctrl the slides go there themselves.
          const [first, last] = [Math.min(...all), Math.max(...all)], isBack = ['left', 'up', 'pageUp', 'home'].includes(press.to), goal = step(press, isBack ? first : last, count);
          return goal === (isBack ? first : last) ? to(chosen) : moveSlides(document, chosen, isBack ? goal : goal + 1);
        }
        case 'delete': return removeSlides(document, chosen);
        case 'all': return to(range(0, count - 1));
        case 'escape':
          if (!pressed) return undefined;
          pressed = dragging.goal = undefined;
          return to({ ...chosen });
        default: return undefined;
      }
    },
    point(document, selection, { event, phase, down }) {
      const over = slideAt(event), chosen = chosenIn(selection), all = indexesOf(chosen);
      if (phase === 'down') {
        pressed = dragging.goal = undefined;
        if (!over) return undefined;
        const { index } = over, wasChosen = selection !== undefined && 'slides' in selection && all.includes(index);
        pressed = { index, wasChosen, isMoved: false };
        if (event.shiftKey) return to(range(all[0]!, index));
        if (event.ctrlKey || event.metaKey) return to(wasChosen ? chosen : selectSlides(...all, index));
        return to(wasChosen ? chosen : selectSlides(index));
      }
      if (!pressed) return undefined;
      pressed = { ...pressed, isMoved: pressed.isMoved || Math.hypot(event.clientX - down.clientX, event.clientY - down.clientY) >= 4 };
      const { index, wasChosen, isMoved } = pressed, copies = isMac() ? event.altKey : event.ctrlKey;
      if (phase === 'drag') {
        dragging.goal = isMoved && over ? over.index + (over.isBehind ? 1 : 0) : undefined;
        return to({ ...chosen });
      }
      const { goal } = dragging;
      pressed = dragging.goal = undefined;
      if (isMoved) return goal === undefined ? to({ ...chosen }) : copies ? copyTo(document, chosen, goal) : moveSlides(document, chosen, goal);
      if (!wasChosen || event.shiftKey) return to(chosen);
      if (!(event.ctrlKey || event.metaKey)) return to(selectSlides(index));
      return to(all.length > 1 ? selectSlides(...all.filter((other) => other !== index)) : chosen);
    },
    copy: (document, selection) => clipboard?.copied(document, chosenIn(selection), environment(), from),
    async paste(items, files) {
      const list = (): Path => ['slides', current(), 'shapes'];
      return (await load()).pasted(items, files, list, from);
    },
  };
}

// Copies are put in behind the last of them, and go on from there.
const copyTo = (document: Presentation, selection: SlideSelection, goal: number): SlidesEdit => chain<Presentation, SlideSelection>(document, selection, duplicateSlides, (document, copies) => {
  const first = Math.min(...indexesOf(copies));
  return moveSlides(document, copies, goal > first ? goal + copies.slides.length : goal);
});

export class OverviewInput extends EditorInput<Presentation, PresentationSelection> {
  readonly #editor: Editor<Presentation, PresentationSelection>;
  readonly #dragging: Dragging;
  readonly #current: () => number;

  constructor(options: OverviewOptions) {
    const dragging: Dragging = { goal: undefined }, { through } = options;
    super({ ...options, through: (document, selection, edit) => settled(document, through?.(document, selection, edit) ?? edit) }, overviewCommands(options, dragging));
    this.#editor = options.editor;
    this.#dragging = dragging;
    this.#current = options.current;
  }

  // The slides that are chosen, the one that is to be seen last.
  get chosen(): readonly number[] {
    const { selection } = this.#editor;
    return selection && 'slides' in selection ? indexesOf(selection) : [this.#current()];
  }
  // Before which slide those that are dragged would go now.
  get goal(): number | undefined { return this.#dragging.goal; }
}

export const overviewInput = (options: OverviewOptions): OverviewInput => new OverviewInput(options);
