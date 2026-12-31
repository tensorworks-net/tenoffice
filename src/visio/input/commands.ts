// What keys, typing, the pointer and the clipboard do to a drawing, as commands without a browser in them.
import { chain, samePath, type Path } from '../../core/document/op.ts';
import type { Point } from '../../core/drawing/edit/transform.ts';
import { caret, isCaret, selectAll, typeText, type TextSelection } from '../../core/text/edit/index.ts';
import { fieldOf, isMac, typeOver, type Commands, type Input, type KeyPress, type Press } from '../../core/text/edit/input/index.ts';
import { moveShapes } from '../edit/arrange.ts';
import { duplicateShapes } from '../edit/clip.ts';
import { pickedIn, selectShapes, type ShapeSelection } from '../edit/context.ts';
import { deleteShapes, groupShapes, ungroupShapes } from '../edit/shapes.ts';
import { openText, setTextLook } from '../edit/text.ts';
import type { VisioEnvironment } from '../layout/index.ts';
import type { VisioDocument } from '../model.ts';
import type { PastePlace } from './clipboard.ts';
import { moveTo } from './moving.ts';
import { selectableOn } from './places.ts';
import type { ChartPointer } from './pointer.ts';
import { canWriteText, isText, NOTHING, shapesIn, type ChartEdit, type ChartSelection } from './selection.ts';
import { allTexts, doInput, format } from './text.ts';

export interface CommandOptions extends PastePlace {
  readonly environment: () => VisioEnvironment;
  readonly pointAt: (event: MouseEvent) => Point;
  readonly step?: (drawing: VisioDocument) => number; // how far an arrow moves what is selected, in points. Default: a pixel
  readonly remove?: (drawing: VisioDocument, selection: ShapeSelection) => ChartEdit; // default `deleteShapes`
  readonly away?: () => boolean;           // what Escape does first: a tool is put away. False: there was none
}

type ClipboardCode = typeof import('./clipboard.ts');
const NOT_WRITING = { text: '', from: 0, to: 0, quiet: true } as const;
const FAR = 10;                            // times as far with Shift

// Paths are in page order, with gaps for hidden, locked or deleted shapes.
// Find the surrounding top-level shape without rebuilding strings on each Tab.
function indexOfShape(paths: readonly Path[], selected: Path): number {
  const target = selected[3];
  if (typeof target !== 'number') return -1;
  let from = 0, to = paths.length;
  while (from < to) {
    const index = (from + to) >>> 1, path = paths[index]!, shape = path[3] as number;
    if (shape === target) return samePath(path, selected.slice(0, 4)) ? index : -1;
    if (shape < target) from = index + 1; else to = index;
  }
  return -1;
}

export function chartCommands(options: CommandOptions, pointer: ChartPointer): Commands<VisioDocument, ChartSelection> {
  const { environment, pointAt, page } = options, to = (selection: ChartSelection | undefined): ChartEdit | undefined => selection && { ops: [], selection };
  let column: { readonly x?: number; readonly selection: TextSelection } | undefined; // that the caret keeps to from line to line
  let code: ClipboardCode | undefined, loading: Promise<ClipboardCode> | undefined;
  const load = (): Promise<ClipboardCode> => (loading ??= import('./clipboard.ts').then((all) => (code = all)).catch((problem: unknown) => { loading = undefined; throw problem; })); // without a network the next time tries again
  const all = (drawing: VisioDocument): readonly Path[] => selectableOn(drawing, page());

  function open(drawing: VisioDocument, selection: ShapeSelection): ChartEdit | undefined {
    const [only, ...more] = selection.shapes;
    return only && !more.length ? openText(drawing, only.path) : undefined;
  }

  function pressText(drawing: VisioDocument, selection: TextSelection, press: Press): ChartEdit | undefined {
    switch (press.does) {
      case 'move': {
        const next = moveTo(drawing, environment(), selection, press, column?.selection === selection ? column.x : undefined);
        column = next;
        return to(next?.selection);
      }
      case 'tab': return press.back ? to(selection) : typeText(drawing, selection, '\t');
      case 'all': return to(selectAll(drawing, selection));
      case 'enter': case 'escape': case 'edit': case 'drawings': return to(shapesIn(selection)); // out of the text: its shape is selected
      default: return undefined;
    }
  }

  function pressShapes(drawing: VisioDocument, selection: ShapeSelection, press: Press): ChartEdit | undefined {
    const { shapes } = selection, [first] = shapes;
    switch (press.does) {
      case 'delete': return first ? options.remove?.(drawing, selection) ?? deleteShapes(drawing, selection) : undefined;
      case 'enter': case 'edit': return open(drawing, selection);
      case 'all': return to({ shapes: all(drawing).map((path) => ({ path })) });
      case 'escape': return first ? to(first.path.length > 4 ? selectShapes(first.path.slice(0, -2)) : NOTHING) : undefined; // out of the group, and then of all
      case 'tab': case 'drawings': {
        if (press.does === 'tab' && !first) return undefined;
        const paths = all(drawing), at = first ? indexOfShape(paths, first.path) : -1, isBack = press.does === 'tab' && press.back;
        const next = paths[at < 0 ? 0 : (at + (isBack ? -1 : 1) + paths.length) % paths.length];
        return next && to(selectShapes(next));
      }
      case 'move': {
        if (!first || !['left', 'right', 'up', 'down'].includes(press.to)) return undefined;
        const by = (options.step?.(drawing) ?? 0.75) * (press.extend ? FAR : 1);
        return moveShapes(drawing, selection, press.to === 'left' ? [-by, 0] : press.to === 'right' ? [by, 0] : press.to === 'up' ? [0, -by] : [0, by]);
      }
      default: return undefined;
    }
  }

  function inputShapes(drawing: VisioDocument, selection: ShapeSelection, input: Input): ChartEdit | undefined {
    if (!selection.shapes.length) return undefined;
    switch (input.does) {
      case 'enter': case 'lineBreak': return open(drawing, selection);
      case 'delete': return pressShapes(drawing, selection, { does: 'delete', back: true });
      case 'cut': return options.remove?.(drawing, selection) ?? deleteShapes(drawing, selection);
      default: {
        const texts = allTexts(drawing, selection), edit = texts && format(drawing, texts.selection, input, texts.context);
        if (edit) return { ops: edit.ops, selection };
        return input.does === 'align' ? setTextLook(drawing, selection, { paragraph: { align: input.to } }) : undefined;
      }
    }
  }

  // The keys that every such program has for this, for while shapes are selected the browser has no use for them.
  function shortcut(drawing: VisioDocument, selection: ShapeSelection, { key, shiftKey, ctrlKey, altKey, metaKey }: KeyPress): ChartEdit | undefined {
    if (altKey || !(isMac() ? metaKey && !ctrlKey : ctrlKey && !metaKey)) return undefined;
    const letter = key.toLowerCase();
    if (letter === 'd' && !shiftKey) return duplicateShapes(drawing, selection);
    return letter === 'g' ? (shiftKey ? ungroupShapes(drawing, selection) : groupShapes(drawing, selection)) : undefined;
  }

  return {
    field(drawing, selection) {
      if (isText(selection) ? !isCaret(selection) : selection.shapes.length) load().catch(() => {});
      return isText(selection) && canWriteText(drawing, selection) ? fieldOf(drawing, selection) : NOT_WRITING;
    },
    type(drawing, selection, typing) {
      if (isText(selection)) return canWriteText(drawing, selection) ? typeOver(drawing, selection, typing, typeText) : to(NOTHING);
      // What is typed takes the place of what was written there
      const opened = typing.text ? open(drawing, selection) : undefined;
      return opened && chain<VisioDocument, ChartSelection>(drawing, opened.selection, () => opened, (drawing, selection) => (isText(selection) ? typeText(drawing, selectAll(drawing, caret(selection.focus.path, 0)), typing.text) : { ops: [], selection }));
    },
    input(drawing, selection, input) {
      if (!isText(selection)) return inputShapes(drawing, selection, input);
      return canWriteText(drawing, selection) ? doInput(drawing, selection, input) : to(NOTHING);
    },
    key: (drawing, selection, event) => (isText(selection) || !pickedIn(drawing, selection).length ? undefined : shortcut(drawing, selection, event)),
    press(drawing, selection, press) {
      if (press.does === 'escape' && (pointer.cancel() || options.away?.())) return to({ ...selection });
      if (!isText(selection)) return pressShapes(drawing, selection, press);
      return canWriteText(drawing, selection) ? pressText(drawing, selection, press) : to(NOTHING);
    },
    point: (drawing, selection, pressed) => pointer.point(drawing, selection, pressed, pointAt(pressed.event)),
    over: (drawing, selection, at) => pointer.over(drawing, selection, pointAt(at)),
    grabs: (drawing, selection, at) => pointer.grabs(drawing, selection, pointAt(at)),
    cancel: (_, selection) => (pointer.cancel() ? to(selection && { ...selection }) : undefined),
    copy: (drawing, selection) => code?.copied(drawing, selection, environment()),
    async paste(clipboard, files) {
      const insert = await (await load()).pasted(clipboard, files, options);
      return insert && ((drawing, selection) => isText(selection) && !canWriteText(drawing, selection) ? to(NOTHING) : insert(drawing, selection));
    },
  };
}
