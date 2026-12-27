// A document that somebody edits on a page, kept in a worker as well, so that nothing stands still while it is saved, and nothing is lost
// if the page is gone before that. The worker opens the file and gives the page a copy; after that only what was changed goes from one to
// the other.
//
//   const kept = keepFor(port, await read(bytes), () => { … });   // in the worker: `kept.document` is as it is on the page, a moment later
//   await write(await kept.toSave(), 'docx');
//
//   const { document, follow } = await keptIn(port);              // on the page
//   follow(ui.editor);
//
// The two may be in different windows: a port goes wherever it is sent.
import { applyAll, type Op } from '../core/document/op.ts';
import type { AnyDocument } from '../index.ts';
import type { Calculation } from '../sheets/formula/calculation.ts';
import type { Grid, GridLists } from '../sheets/grid.ts';
import type { Workbook } from '../sheets/model.ts';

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
  readonly toSave: () => Promise<AnyDocument>; // with the results of its formulas, which are not in the document while somebody works on it
}

// The results of a workbook as it is changed. It costs little until somebody asks for them, and after that what depends on a change.
async function resultsOf(first: AnyDocument): Promise<{ readonly update: (document: AnyDocument, ops?: readonly Op[]) => void; readonly toSave: () => Promise<Workbook> } | undefined> {
  if (first.kind !== 'sheets') return undefined;
  const { Calculation } = await import('../sheets/formula/calculation.ts');
  let calculation: Calculation = new Calculation(first);
  return {
    // Without ops it is another document, whose results may be of before it was changed.
    update(document, ops) { if (ops) calculation.update(document as Workbook, ops); else calculation = new Calculation(document as Workbook, { all: true }); },
    async toSave() {
      const { withResults } = await import('../sheets/formula/results.ts');
      for (let of: Calculation | undefined; of !== calculation || !of.done;) await (of = calculation).finish(); // it may be changed meanwhile
      return withResults(calculation.workbook, calculation);
    },
  };
}

// `changed` is called whenever the document is another one than before.
export async function keepFor(port: MessagePort, document: AnyDocument, changed?: () => void): Promise<Kept> {
  const [gridFrom, results] = await Promise.all([forGrids(document), resultsOf(document)]);
  const kept = { document, toSave: async (): Promise<AnyDocument> => (await results?.toSave()) ?? kept.document };
  let isLost = false;                      // it is not as on the page, which is to send all of it
  port.addEventListener('message', ({ data }: MessageEvent<Told>) => {
    if ('document' in data) {
      kept.document = fromPlain(data.document, gridFrom) as AnyDocument;
      results?.update(kept.document);
      isLost = false;
    } else {
      if (isLost) return;
      const ops = fromPlain(data.ops, gridFrom) as readonly Op[];
      try { kept.document = applyAll(kept.document, ops); } catch {
        isLost = true;
        port.postMessage({ wants: 'document' } satisfies Asked);
        return;
      }
      results?.update(kept.document, ops);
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
