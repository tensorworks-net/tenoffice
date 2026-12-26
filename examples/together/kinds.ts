// What has to be known of each of the three kinds of documents, one after the other in word.ts, sheets.ts and slides.ts. Those
// are for the server and for the page. How it looks on the page is in view/.
import type { Documents } from '@tensorworks-net/tenoffice/collab';
import type { Editor, Presence } from '@tensorworks-net/tenoffice/core/edit';

export interface Kind<D, S> extends Documents<D, S> {
  readonly type: string;                   // of its files
  begin(): D;                              // a new one
  write(document: D): Promise<Uint8Array<ArrayBuffer>>;
  isSelection(value: unknown): boolean;    // for what others send
}

// Shows a document in an element, to work in, with what others have selected in it.
export type Show<D, S> = (parent: HTMLElement, editor: Editor<D, S>, presence: Presence<S> | undefined) => Promise<View>;
export interface View {
  readonly buttons: Readonly<Record<string, () => void>>; // some commands. The libraries have hundreds
  stop(): void;
}
