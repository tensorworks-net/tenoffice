// A document that somebody edits on a page, kept in a worker as well, so that nothing stands still while it is saved, and nothing is lost
// if the page is gone before that. The worker opens the file and gives the page a copy; after that only what was changed goes from one to
// the other.
//
//   const kept = keepFor(port, await read(bytes), () => { … });   // in the worker: `kept.document` is as it is on the page, a moment later
//   await write(kept.document, 'docx');
//
//   const { document, follow } = await keptIn(port);              // on the page
//   follow(ui.editor);
//
// The two may be in different windows: a port goes wherever it is sent.
import { applyAll, type Op } from '../core/document/op.ts';
import type { AnyDocument } from '../index.ts';
import type { Grid, GridLists } from '../sheets/grid.ts';

type Told = { readonly document: unknown } | { readonly ops: unknown };
type Asked = { readonly wants: 'document' };
type Unlisted = (lists: GridLists) => Grid;

const LISTS = 'gridLists';

// The grids of sheets are the one thing in a document that is not plain data.
export function asPlain(value: unknown): unknown {
  if (Array.isArray(value)) return changed(value, value.map(asPlain));
  if (typeof value !== 'object' || value === null || ArrayBuffer.isView(value)) return value;
  if (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null) return 'lists' in value ? { [LISTS]: value.lists } : value;
  const entries = Object.entries(value), plain = entries.map(([, one]) => asPlain(one));
  return plain.some((one, i) => one !== entries[i]![1]) ? Object.fromEntries(entries.map(([key], i) => [key, plain[i]])) : value;
}
const changed = (before: readonly unknown[], after: readonly unknown[]): readonly unknown[] => (after.some((one, i) => one !== before[i]) ? after : before);

export function fromPlain(value: unknown, gridFrom: Unlisted | undefined): unknown {
  if (!gridFrom || typeof value !== 'object' || value === null || ArrayBuffer.isView(value)) return value;
  if (Array.isArray(value)) return changed(value, value.map((one) => fromPlain(one, gridFrom)));
  if (LISTS in value) return gridFrom(value[LISTS] as GridLists);
  const entries = Object.entries(value), made = entries.map(([, one]) => fromPlain(one, gridFrom));
  return made.some((one, i) => one !== entries[i]![1]) ? Object.fromEntries(entries.map(([key], i) => [key, made[i]])) : value;
}
const forGrids = async (document: { readonly kind?: unknown }): Promise<Unlisted | undefined> => (document.kind === 'sheets' ? (await import('../sheets/grid.ts')).gridFrom : undefined);

export interface Kept {
  readonly document: AnyDocument;
}

// `changed` is called whenever the document is another one than before.
export async function keepFor(port: MessagePort, document: AnyDocument, changed?: () => void): Promise<Kept> {
  const gridFrom = await forGrids(document), kept: { document: AnyDocument } = { document };
  let isLost = false;                      // it is not as on the page, which is to send all of it
  port.addEventListener('message', ({ data }: MessageEvent<Told>) => {
    if ('document' in data) {
      kept.document = fromPlain(data.document, gridFrom) as AnyDocument;
      isLost = false;
    } else {
      if (isLost) return;
      try { kept.document = applyAll(kept.document, fromPlain(data.ops, gridFrom) as readonly Op[]); } catch {
        isLost = true;
        port.postMessage({ wants: 'document' } satisfies Asked);
        return;
      }
    }
    changed?.();
  });
  port.start();
  port.postMessage({ document: asPlain(document) } satisfies Told);
  return kept;
}

export interface Followed {
  on(listener: (event: { readonly ops: readonly Op[] }) => void): () => void;
  readonly document: unknown;
}

export async function keptIn(port: MessagePort): Promise<{ readonly document: AnyDocument; readonly follow: (editor: Followed) => () => void }> {
  const sent = await new Promise<{ readonly kind?: unknown }>((done) => {
    port.addEventListener('message', ({ data }: MessageEvent<{ readonly document: { readonly kind?: unknown } }>) => { done(data.document); }, { once: true });
    port.start();
  });
  return {
    document: fromPlain(sent, await forGrids(sent)) as AnyDocument,
    follow(editor) {
      const stop = editor.on(({ ops }) => { port.postMessage({ ops: asPlain(ops) } satisfies Told); });
      const answer = ({ data }: MessageEvent<Asked>): void => { if (data.wants === 'document') port.postMessage({ document: asPlain(editor.document) } satisfies Told); };
      port.addEventListener('message', answer);
      return () => {
        stop();
        port.removeEventListener('message', answer);
      };
    },
  };
}
