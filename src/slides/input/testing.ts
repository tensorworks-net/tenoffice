// For tests: somebody at a slide, whose hands do what a browser would tell, and another who changes it at the same time.
import type { Editor } from '../../core/edit/editor.ts';
import { applyAll, get, type Edit } from '../../core/document/op.ts';
import type { Point } from '../../core/drawing/edit/transform.ts';
import type { Clipboard, Commands, KeyPress, Pointer, Press } from '../../core/text/edit/input/index.ts';
import { plainText, type RichText } from '../../core/text/text.ts';
import { editPresentation } from '../edit/index.ts';
import { settled } from '../edit/settle.ts';
import { fitting, type SlideEnvironment } from '../layout/index.ts';
import type { Presentation } from '../model.ts';
import { Desk, slideCommands, type SlideInputOptions } from './commands.ts';
import { isText, type PresentationSelection } from './selection.ts';

export type Keys = Partial<Pick<MouseEvent, 'shiftKey' | 'ctrlKey' | 'altKey' | 'metaKey'>>;
const UP = { shiftKey: false, ctrlKey: false, altKey: false, metaKey: false };

export class Person {
  readonly editor: Editor<Presentation, PresentationSelection>;
  readonly desk: Desk;
  readonly commands: Required<Commands<Presentation, PresentationSelection>>;
  readonly environment: SlideEnvironment;
  readonly #start: Presentation;

  constructor(presentation: Presentation, environment: SlideEnvironment, more: Partial<SlideInputOptions> = {}) {
    this.editor = editPresentation<PresentationSelection>(presentation);
    this.#start = presentation;
    this.environment = environment;
    this.editor.selection = { drawings: [] };
    const options: SlideInputOptions = {
      editor: this.editor, sheet: () => ['slides', 0], environment: () => environment, zoom: () => 1, pointAt: ({ clientX, clientY }) => [clientX, clientY], snap: () => undefined, ...more,
    };
    this.desk = new Desk(options);
    this.commands = slideCommands(options, this.desk) as Required<Commands<Presentation, PresentationSelection>>;
  }

  get document(): Presentation { return this.editor.document; }
  get selection(): PresentationSelection { return this.editor.selection ?? { drawings: [] }; } // what was selected may be gone

  // False: the key is left to the browser.
  done(edit: Edit<PresentationSelection> | undefined): boolean {
    if (edit?.ops.length) this.editor.apply(settled(this.document, edit, fitting(this.environment)).ops, { selection: edit.selection });
    else if (edit) this.editor.selection = edit.selection;
    return edit !== undefined;
  }
  press(press: Press): boolean { return this.done(this.commands.press(this.document, this.selection, press)); }
  key(key: string, keys: Keys = {}): boolean { return this.done(this.commands.key(this.document, this.selection, { key, code: '', ...UP, ...keys } as KeyPress)); }
  input(input: Parameters<typeof this.commands.input>[2]): boolean { return this.done(this.commands.input(this.document, this.selection, input)); }
  type(text: string): boolean {
    for (const letter of text) {
      if (!this.done(this.commands.type(this.document, this.selection, { from: 0, to: 0, text: letter, select: [0, 0] }))) return false;
      this.done(this.commands.typed(this.document, this.selection));
    }
    return true;
  }

  // From one point to others, and let go of at the last.
  drag(points: readonly Point[], { clicks = 1, ...keys }: Keys & { readonly clicks?: number } = {}): void {
    this.hold(points, { clicks, ...keys })();
  }
  // The same with a finger. False: it scrolls.
  finger(points: readonly Point[], touch: NonNullable<Pointer<unknown>['touch']> = points.length > 1 ? 'drag' : 'tap', clicks = touch === 'hold' ? 2 : 1): boolean {
    const isOurs = this.commands.grabs(this.document, this.selection, { ...UP, clientX: points[0]![0], clientY: points[0]![1] } as MouseEvent);
    if (touch !== 'drag' || isOurs) this.hold(points, { touch, clicks })();
    return isOurs;
  }
  pinch(from: readonly [Point, Point], to: readonly [Point, Point], look?: () => void): boolean {
    const event = ([clientX, clientY]: Point): MouseEvent => ({ ...UP, clientX, clientY }) as MouseEvent, pair = ([a, b]: readonly [Point, Point]): readonly [MouseEvent, MouseEvent] => [event(a), event(b)];
    const tell = (phase: 'down' | 'drag' | 'up', now: readonly [Point, Point]): boolean => this.done(this.commands.pinch(this.document, this.selection, { phase, from: pair(from), to: pair(now) }));
    if (!tell('down', from)) return false;
    tell('drag', to);
    look?.();
    return tell('up', to);
  }
  click(at: Point, keys: Keys & { readonly clicks?: number } = {}): void { this.drag([at], keys); }
  doubleClick(at: Point): void { this.click(at); this.click(at, { clicks: 2 }); }
  // The same, but the button is held until what comes back is called.
  hold(points: readonly Point[], { clicks = 1, touch, ...keys }: Keys & { readonly clicks?: number; readonly touch?: Pointer<unknown>['touch'] } = {}): () => void {
    const before = this.editor.selection, eventAt = ([clientX, clientY]: Point): MouseEvent => ({ ...UP, clientX, clientY, ...keys }) as MouseEvent, down = eventAt(points[0]!);
    const tell = (at: Point, phase: Pointer<PresentationSelection>['phase']): void => { this.done(this.commands.point(this.document, this.selection, { event: eventAt(at), phase, clicks, down, before, ...(touch && { touch }) })); };
    tell(points[0]!, 'down');
    for (const at of points.slice(1)) tell(at, 'drag');
    return () => { tell(points.at(-1)!, 'up'); };
  }

  async copy(): Promise<Clipboard | undefined> {
    await this.desk.loadClipboard();
    return this.commands.copy(this.document, this.selection);
  }
  async paste(clipboard: Clipboard, files: readonly File[] = []): Promise<void> {
    const command = await this.commands.paste(clipboard, files);
    this.done(command?.(this.document, this.selection));
  }

  // By somebody else, at the same time.
  other(change: (document: Presentation) => Pick<Edit<unknown>, 'ops'>): void {
    const other = editPresentation(this.#start);
    other.merge(this.editor.changes(other.version));
    other.apply(change(other.document).ops);
    this.editor.merge(other.changes(this.editor.version));
  }

  // What is seen while something is dragged.
  get shown(): Presentation { return this.desk.pointer.shown(this.document, this.selection)?.document ?? this.document; }

  // `2.children.1`, or `2: 3-7` for text, with a cell as `2[0,1]: 3-7`.
  get selected(): string {
    const { selection } = this, name = (path: readonly (string | number)[]): string => path.slice(3).join('.').replace(/\.table\.rows\.(\d+)\.cells\.(\d+)/, '[$1,$2]').replace(/\.text$/, '');
    if ('slides' in selection) return `slides ${selection.slides.map(({ path }) => path[1])}`;
    if (!isText(selection)) return selection.drawings.map(({ path }) => name(path)).join(' ');
    const { anchor, focus } = selection, [from, to] = [`${name(anchor.path)}: ${anchor.offset}`, name(focus.path)];
    return anchor.path.join() !== focus.path.join() ? `${from} to ${to}: ${focus.offset}` : anchor.offset === focus.offset ? from : `${from}-${focus.offset}`;
  }
  text(...path: readonly (string | number)[]): string { return plainText(get(this.document, ['slides', 0, 'shapes', ...path, 'text']) as RichText).replace(/\n$/, ''); }
}

export const after = <D>(document: D, { ops }: Pick<Edit<unknown>, 'ops'>): D => applyAll(document, ops);
