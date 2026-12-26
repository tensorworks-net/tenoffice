// Somebody at a Word document, for tests of what keys and the pointer do.
import { get, type Edit, type Path } from '../../core/document/op.ts';
import type { Drawing } from '../../core/drawing/model.ts';
import type { KeyPress, Pointer, Press } from '../../core/text/edit/input/index.ts';
import { embedded, paragraph, plainText, run, type RichText } from '../../core/text/text.ts';
import { editDocument } from '../edit/index.ts';
import { lay, wordDocument } from '../layout/testing.ts';
import type { Anchor, InlineDrawing, WordDocument } from '../model.ts';
import { Equations } from '../../core/math/edit/insert.ts';
import { Drawn, Fingers, wordCommands, type WordInputOptions } from './commands.ts';
import { keepsPlace, type WordSelection } from './selection.ts';

export const box = (id: string, more: object = {}): Drawing => ({ type: 'shape', id, frame: { x: 0, y: 0, width: 20, height: 20 }, ...more }) as Drawing;
export const floats: Anchor = { x: { relativeTo: 'column', offset: 30 }, y: { relativeTo: 'paragraph', offset: 20 }, wrap: 'none' } as Anchor;
export const holding = (drawing: Drawing, anchor?: Anchor) => embedded({ type: 'drawing', drawing, ...(anchor && { anchor }) } as InlineDrawing);
export const letter = (...drawings: readonly ReturnType<typeof holding>[]): WordDocument => wordDocument([paragraph([run('ab'), ...drawings, run('cd')])]);
export const drawn = (...paths: Path[]): WordSelection => ({ drawings: paths.map((path) => ({ path })) });
export const FIRST: Path = ['body', 2, 'drawing'], SECOND: Path = ['body', 3, 'drawing'];

// Somebody at a document: each call does what a key would, and what comes of it is kept.
export async function sit(document: WordDocument, selection: WordSelection, { recording, ...options }: Parameters<typeof lay>[1] & Pick<WordInputOptions, 'recording'> = {}) {
  const editor = editDocument<WordSelection>(document);
  editor.selection = selection;
  let layout = lay(document, options);
  const own = { editor, layout: () => layout, pointAt: ({ clientX, clientY }: MouseEvent) => ({ page: 0, x: clientX, y: clientY }), zoom: () => 1, ...(recording && { recording }) }, drawn = new Drawn(own), equations = new Equations(), fingers = new Fingers(own);
  const commands = wordCommands(own, drawn, equations, fingers) as Required<ReturnType<typeof wordCommands>>;
  const done = (edit: ReturnType<typeof commands.press>): boolean => {
    if (!edit) return false;
    if (edit.ops.length) editor.apply(edit.ops, { selection: edit.selection });
    else editor.selection = edit.selection;
    keepPlace();
    layout = layout.update(editor.document).finish();
    return true;
  };
  const keepPlace = keepsPlace(editor);
  keepPlace();
  await drawn.load();
  return {
    editor, done, commands, equations, fingers, layout: () => layout, pointer: drawn.pointer!,
    over: ([clientX, clientY]: readonly [number, number]) => commands.over(editor.document, editor.selection!, { clientX, clientY } as MouseEvent), // with no button held
    // From one place to others, and let go of at the last. `step` is called while the button is down.
    drag(places: readonly (readonly [x: number, y: number])[], { clicks = 1, touch, step, ...keys }: { readonly clicks?: number; readonly touch?: Pointer<unknown>['touch']; readonly step?: () => void; readonly shiftKey?: boolean; readonly ctrlKey?: boolean; readonly altKey?: boolean } = {}) {
      const eventAt = ([clientX, clientY]: readonly [number, number]) => ({ shiftKey: false, ctrlKey: false, metaKey: false, altKey: false, clientX, clientY, ...keys }) as MouseEvent;
      const down = eventAt(places[0]!), before = editor.selection, tell = (place: readonly [number, number], phase: 'down' | 'drag' | 'up') => {
        done(commands.point(editor.document, editor.selection!, { event: eventAt(place), phase, clicks, down, before: before!, ...(touch && { touch }) }));
        if (phase !== 'up') step?.();
      };
      tell(places[0]!, 'down');
      for (const place of places.slice(1)) tell(place, 'drag');
      tell(places.at(-1)!, 'up');
    },
    // By somebody else.
    change(command: (document: WordDocument) => Pick<Edit<unknown>, 'ops'>) {
      const other = editDocument<WordSelection>(document);
      other.merge(editor.changes(other.version));
      other.apply(command(other.document).ops);
      editor.merge(other.changes(editor.version));
      keepPlace();
      layout = layout.update(editor.document).finish();
    },
    shown: () => drawn.pointer!.shown(editor.document, editor.selection!),
    press: (...presses: readonly (Press | Press['does'])[]) => presses.map((press) => done(commands.press(editor.document, editor.selection!, (typeof press === 'string' ? { does: press } : press) as Press))).at(-1),
    key: (event: Partial<KeyPress>) => done(commands.key(editor.document, editor.selection!, event as KeyPress)),
    type: (text: string) => done(commands.type(editor.document, editor.selection!, { from: 0, to: 0, text, select: [0, 0] })),
    input: (input: Parameters<typeof commands.input>[2]) => done(commands.input(editor.document, editor.selection!, input)),
    drawing: (path: Path = FIRST) => get(editor.document, path) as Drawing & { readonly text?: RichText },
    said: () => plainText(editor.document.body),
  };
}
