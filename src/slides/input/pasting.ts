// Pasting on slides and in the list of them, and doing it once more with other looks, as the button does that PowerPoint
// shows beside what was pasted: `input.pasted` says which it has, `input.pasteAs('source')` gives it those it had at home.
import type { Editing } from '../../core/edit/editing.ts';
import { EditorInput, type Clipboard, type Command, type Commands, type EditorInputOptions } from '../../core/text/edit/input/index.ts';
import type { Presentation } from '../model.ts';
import type { PasteLook } from './clipboard.ts';
import type { PresentationSelection } from './selection.ts';

export interface SlideCommands extends Commands<Presentation, PresentationSelection> {
  readonly paste: (clipboard: Clipboard, files: readonly File[], look?: PasteLook) => Promise<Command<Presentation, PresentationSelection> | undefined>;
}
interface Pasted { readonly clipboard: Clipboard; readonly files: readonly File[]; readonly look: PasteLook }

export class PastingInput extends EditorInput<Presentation, PresentationSelection> {
  readonly #editor: Editing<Presentation, PresentationSelection>;
  readonly #paste: SlideCommands['paste'];
  #pasted: Pasted | undefined;

  constructor(options: EditorInputOptions<Presentation, PresentationSelection>, commands: SlideCommands) {
    super(options, { ...commands, paste: async (clipboard, files) => void await this.paste(clipboard, files) });
    this.#editor = options.editor;
    this.#paste = commands.paste;
  }

  // The looks of what was pasted last. Undefined as soon as something else is done.
  get pasted(): PasteLook | undefined { return this.#pasted?.look; }

  // As Ctrl+V does it, for a menu that has read the clipboard. False if there is nothing in it for here.
  async paste(clipboard: Clipboard, files: readonly File[] = [], look: PasteLook = 'destination'): Promise<boolean> {
    return this.#put({ clipboard, files, look });
  }

  // The same again, in place of what was pasted.
  async pasteAs(look: PasteLook): Promise<boolean> {
    const last = this.#pasted;
    return last !== undefined && this.#put({ ...last, look }, last);
  }

  async #put(pasted: Pasted, instead?: Pasted): Promise<boolean> {
    const command = await this.#paste(pasted.clipboard, pasted.files, pasted.look), editor = this.#editor;
    if (!command || (instead && this.#pasted !== instead)) return false; // something else was done meanwhile
    if (instead) this.undo();
    editor.selection ??= { drawings: [] };
    if (!this.run(command)) {
      if (instead) this.redo();
      return false;
    }
    this.#pasted = pasted;
    const stop = editor.on(({ origin }) => {
      if (origin === 'remote') return;
      stop();
      if (this.#pasted === pasted) this.#pasted = undefined;
    });
    return true;
  }
}
