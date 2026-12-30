// Several people at one document: where the others are is told beside what they change (`Editor.changes` and `merge`), and nobody needs to
// keep it:
//
//   const others = ui.seeOthers({ name: 'Ann', color: '#c2185b' }, (sign) => …send it to the others…);
//   others.receive(sign);                 // that somebody has sent
//   others.forget();                      // the line to them is lost. `forget(client)`: one of them has gone
//   others.close();                       // tells them that one is gone
//
// `Together` is that for a document in which what they have selected is all there is to be seen of them. Drawings tell more (visio/together.ts).
import type { Editor } from '../../core/edit/editor.ts';
import { Presence, type Other, type Person } from '../../core/edit/presence.ts';
import { OthersLayer, type Seen } from './others.ts';

export interface Others {
  receive(sign: unknown): void;            // takes anything, for it comes from others
  repeat(): void;                          // says once more where one is, to somebody who has just come
  forget(client?: number): void;           // they have gone and could not say so, or only the one whose signs have this `client`
  close(): void;
}
export interface SelectionSign { readonly kind: 'at'; readonly sign: unknown } // plain data

// What it has to know of an editor, whatever document that is for.
type Selecting<S> = Pick<Editor<unknown, S>, 'client' | 'selection' | 'keep' | 'restore' | 'at' | 'on'>;

const EVERY = 50;                          // milliseconds between two signs

export interface TogetherOptions<S> {
  readonly isSelection: (value: unknown) => boolean;
  readonly seen: (other: Other<S>) => Seen | undefined; // where that is now. Undefined: out of sight
  readonly later: () => void;              // paints again, and calls `painted` after that
}

export class Together<S> {
  readonly #layer = new OthersLayer();
  readonly #editor: Selecting<S>;
  readonly #options: TogetherOptions<S>;
  #presence: Presence<S> | undefined;
  #selection: S | undefined;

  constructor(editor: Selecting<S>, options: TogetherOptions<S>) {
    this.#editor = editor;
    this.#options = options;
  }
  get element(): HTMLElement { return this.#layer.element; }

  see(who: Person, send: (sign: SelectionSign) => void): Others {
    this.#presence?.close();
    const presence = this.#presence = new Presence<S>(this.#editor, who, (sign) => { send({ kind: 'at', sign }); }, { every: EVERY, isSelection: this.#options.isSelection });
    const off = presence.subscribe(() => { this.#options.later(); });
    return {
      receive(sign) { if (typeof sign === 'object' && sign !== null && 'kind' in sign && sign.kind === 'at' && 'sign' in sign) presence.receive(sign.sign); },
      repeat() { presence.repeat(); },
      forget(client) { presence.forget(client); },
      close: () => {
        if (this.#presence !== presence) return;
        off();
        presence.close();
        this.#presence = undefined;
        this.painted();
      },
    };
  }

  // To be called after every painting: they are where they were in the document, which may be elsewhere now.
  painted(): void {
    const presence = this.#presence, { selection } = this.#editor;
    this.#layer.show(presence?.others.map((other) => this.#seen(other)) ?? []);
    if (selection === this.#selection) return;
    this.#selection = selection;           // what is selected is told as it changes, not only with the next edit
    presence?.update();
  }

  // What they have sent may be a selection, and yet of nothing that there is.
  #seen(other: Other<S>): Seen | undefined { try { return this.#options.seen(other); } catch { return undefined; } }
}
