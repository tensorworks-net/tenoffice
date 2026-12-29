// For tests: somebody at a drawing, whose hands do what a browser would tell, and another who changes it at the same time.
import type { Editor } from '../../core/edit/editor.ts';
import { get, type Edit } from '../../core/document/op.ts';
import type { Point } from '../../core/drawing/edit/transform.ts';
import type { Clipboard, KeyPress, Pointer, Press } from '../../core/text/edit/input/index.ts';
import { plainText, type RichText } from '../../core/text/text.ts';
import { editDrawing } from '../edit/editor.ts';
import { endsOf, frameOf } from '../edit/frames.ts';
import { viewAt } from '../edit/context.ts';
import { settled } from '../edit/settle.ts';
import { measuring, type VisioEnvironment } from '../layout/index.ts';
import type { VisioDocument } from '../model.ts';
import { sizeOf } from '../resolve/pages.ts';
import { chartCommands, type CommandOptions } from './commands.ts';
import { ChartPointer, type PointerOptions } from './pointer.ts';
import { isText, NOTHING, type ChartSelection } from './selection.ts';

export type Keys = Partial<Pick<MouseEvent, 'shiftKey' | 'ctrlKey' | 'altKey' | 'metaKey'>>;
const UP = { shiftKey: false, ctrlKey: false, altKey: false, metaKey: false }, PAGE = ['pages', 0];

export class Person {
  readonly editor: Editor<VisioDocument, ChartSelection>;
  readonly pointer: ChartPointer;
  readonly commands: Required<ReturnType<typeof chartCommands>>;
  readonly environment: VisioEnvironment;
  readonly #start: VisioDocument;

  constructor(drawing: VisioDocument, environment: VisioEnvironment, more: Partial<PointerOptions & CommandOptions> = {}) {
    this.editor = editDrawing<ChartSelection>(drawing);
    this.#start = drawing;
    this.environment = environment;
    this.editor.selection = NOTHING;
    const shared = { page: () => PAGE, environment: () => environment, ...more };
    this.pointer = new ChartPointer({ editor: this.editor, zoom: () => 1, snap: () => undefined, grows: () => true, ...shared } as PointerOptions);
    this.commands = chartCommands({ pointAt: ({ clientX, clientY }) => [clientX, clientY], at: () => [300, 300], isSeen: () => true, step: () => 1, ...shared } as CommandOptions, this.pointer) as Required<ReturnType<typeof chartCommands>>;
  }

  get drawing(): VisioDocument { return this.editor.document; }
  get selection(): ChartSelection { return this.editor.selection ?? NOTHING; } // what was selected may be gone
  get shown(): VisioDocument { return this.pointer.shown(this.drawing, this.selection)?.drawing ?? this.drawing; } // while something is dragged

  // False: the key is left to the browser.
  done(edit: Edit<ChartSelection> | undefined): boolean {
    if (edit?.ops.length) this.editor.apply(settled(this.drawing, edit, measuring(this.environment)).ops, { selection: edit.selection });
    else if (edit) this.editor.selection = edit.selection;
    return edit !== undefined;
  }
  press(press: Press): boolean { return this.done(this.commands.press(this.drawing, this.selection, press)); }
  key(key: string, keys: Keys = {}): boolean { return this.done(this.commands.key(this.drawing, this.selection, { key, code: '', ...UP, ...keys } as KeyPress)); }
  input(input: Parameters<typeof this.commands.input>[2]): boolean { return this.done(this.commands.input(this.drawing, this.selection, input)); }
  type(text: string): boolean {
    for (const letter of text) if (!this.done(this.commands.type(this.drawing, this.selection, { from: 0, to: 0, text: letter, select: [0, 0] }))) return false;
    return true;
  }

  // From one point to others, and let go of at the last.
  drag(points: readonly Point[], how: Keys & { readonly clicks?: number } = {}): void { this.hold(points, how)(); }
  click(at: Point, how: Keys & { readonly clicks?: number } = {}): void { this.drag([at], how); }
  doubleClick(at: Point): void { this.click(at); this.click(at, { clicks: 2 }); }
  over(at: Point): boolean { return this.commands.over(this.drawing, this.selection, { ...UP, clientX: at[0], clientY: at[1] } as MouseEvent) as boolean; }
  // The same with a finger. False: it moves the page.
  finger(points: readonly Point[], touch: NonNullable<Pointer<unknown>['touch']> = points.length > 1 ? 'drag' : 'tap', clicks = touch === 'hold' ? 2 : 1): boolean {
    const isOurs = this.commands.grabs(this.drawing, this.selection, { ...UP, clientX: points[0]![0], clientY: points[0]![1] } as MouseEvent);
    if (touch !== 'drag' || isOurs) this.hold(points, { touch, clicks })();
    return isOurs;
  }
  // The button is held until what comes back is called.
  hold(points: readonly Point[], { clicks = 1, touch, ...keys }: Keys & { readonly clicks?: number; readonly touch?: Pointer<unknown>['touch'] } = {}): () => void {
    const before = this.editor.selection, eventAt = ([clientX, clientY]: Point): MouseEvent => ({ ...UP, clientX, clientY, ...keys }) as MouseEvent, down = eventAt(points[0]!);
    const tell = (at: Point, phase: Pointer<ChartSelection>['phase']): void => { this.done(this.commands.point(this.drawing, this.selection, { event: eventAt(at), phase, clicks, down, before, ...(touch && { touch }) })); };
    tell(points[0]!, 'down');
    for (const at of points.slice(1)) tell(at, 'drag');
    return () => { tell(points.at(-1)!, 'up'); };
  }

  async copy(): Promise<Clipboard | undefined> {
    this.commands.field(this.drawing, this.selection);
    await import('./clipboard.ts');
    await Promise.resolve();
    return this.commands.copy(this.drawing, this.selection) as Clipboard | undefined;
  }
  async paste(clipboard: Clipboard, files: readonly File[] = []): Promise<void> {
    const command = await this.commands.paste(clipboard, files);
    this.done(command?.(this.drawing, this.selection));
  }

  // By somebody else, at the same time.
  other(change: (drawing: VisioDocument) => Pick<Edit<unknown>, 'ops'>): void {
    const other = editDrawing(this.#start);
    other.merge(this.editor.changes(other.version));
    other.apply(settled(other.document, change(other.document) as Edit<unknown>, measuring(this.environment)).ops);
    this.editor.merge(other.changes(this.editor.version));
  }

  // `0 1.2` for shapes and what is in groups, or `0: 3-7` for text.
  get selected(): string {
    const { selection } = this, name = (path: readonly (string | number)[]): string => path.filter((key, i) => i > 2 && key !== 'shapes' && key !== 'text').join('.');
    if (!isText(selection)) return selection.shapes.map(({ path }) => name(path)).join(' ');
    const { anchor, focus } = selection;
    return `${name(anchor.path)}: ${anchor.offset}${anchor.offset === focus.offset ? '' : `-${focus.offset}`}`;
  }
  frame(...index: number[]): readonly number[] {
    const view = viewAt(this.shown, pathOf(index))!, { x, y, width, height, rotation = 0 } = frameOf(view, sizeOf(this.shown, view.page.contents));
    return [x, y, width, height, ...(rotation ? [rotation] : [])].map(Math.round);
  }
  ends(...index: number[]): readonly number[] { const view = viewAt(this.shown, pathOf(index))!; return endsOf(view, sizeOf(this.shown, view.page.contents)).flat().map(Math.round); }
  text(...index: number[]): string { const text = get(this.drawing, [...pathOf(index), 'text']) as RichText | undefined; return text ? plainText(text).replace(/\n$/, '') : ''; }
  get count(): number { return this.shown.pages[0]!.shapes.length; }
}

const pathOf = (index: readonly number[]) => [...PAGE, ...index.flatMap((i) => ['shapes', i])];
