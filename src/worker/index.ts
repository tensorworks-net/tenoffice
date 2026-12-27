// Opening, saving and printing in a worker, so that the page does not stand still while a large file is read. An application
// has a worker with two lines in it,
//
//   import { serve } from '@tensorworks-net/tenoffice/worker';        // office.worker.ts
//   serve();
//
// and on the page the same functions as without, all of which wait:
//
//   const office = officeIn(new Worker(new URL('./office.worker.ts', import.meta.url), { type: 'module' }));
//   const document = await office.read(bytes, { name });
//   const saved = await office.write(document, 'docx');
//
// A document is copied on its way, which stops the page as well, but not for long. Of twelve large documents, ten of them the slowest
// that we have, reading stopped it for 110 ms at most in ten, and for 183 and 244 in two; on the page it takes 160 to 4,700
// (`test/worker.browser.ts`). Laying out a document is better done on the page, where every click asks for it: `finishLater` of
// word/layout does it in the pauses.
export { keepFor, keptIn, type Followed, type Kept } from './kept.ts';
import type { WriteOptions } from '../core/document/document.ts';
import type { OpenOptions } from '../core/document/files.ts';
import { DocumentError } from '../core/error.ts';
import type { AnyDocument } from '../index.ts';
import type { GridLists } from '../sheets/grid.ts';
import type { Sheet, Workbook } from '../sheets/model.ts';

export interface Office {
  read(data: Uint8Array, options?: OpenOptions): Promise<AnyDocument>;
  write(document: AnyDocument, format?: string, options?: WriteOptions): Promise<Uint8Array<ArrayBuffer>>;
  // Ends the worker. What it is still doing is given up.
  close(): void;
}

// What a worker and what is in it have in common.
interface Port {
  postMessage(message: unknown, options?: { transfer?: Transferable[] }): void;
  addEventListener(type: 'message', listener: (event: MessageEvent) => void): void;
}

type Asked = { readonly id: number; readonly password?: string }
  & ({ readonly does: 'read'; readonly data: Uint8Array; readonly name?: string } | { readonly does: 'write'; readonly document: Sent; readonly format?: string });
type Told = { readonly id: number; readonly warnings: readonly Parameters<NonNullable<WriteOptions['onWarning']>>[0][] }
  & ({ readonly document: Sent } | { readonly data: Uint8Array<ArrayBuffer> } | { readonly failed: Failure });
interface Failure { readonly reason?: DocumentError['reason']; readonly message: string; readonly stack?: string }

// A document is plain data but for the grids of sheets.
type Sent = Exclude<AnyDocument, Workbook> | (Omit<Workbook, 'sheets'> & { readonly sheets: readonly (Omit<Sheet, 'grid'> & { readonly grid: GridLists })[] });
const packed = (document: AnyDocument): Sent => (document.kind === 'sheets' ? { ...document, sheets: document.sheets.map((sheet) => ({ ...sheet, grid: sheet.grid.lists })) } : document);
async function unpacked(sent: Sent): Promise<AnyDocument> {
  if (sent.kind !== 'sheets') return sent;
  const { gridFrom } = await import('../sheets/grid.ts');
  return { ...sent, sheets: sent.sheets.map((sheet) => ({ ...sheet, grid: gridFrom(sheet.grid) })) };
}

// ---- in the worker ----

export function serve(port: Port = globalThis as unknown as Port): void {
  port.addEventListener('message', ({ data: asked }: MessageEvent<Asked | undefined>) => {
    if (asked?.does !== 'read' && asked?.does !== 'write') return; // the application has more to say to its worker
    void answer(asked).then((told) => { port.postMessage(told, 'data' in told ? { transfer: [told.data.buffer] } : {}); });
  });
}

async function answer(asked: Asked): Promise<Told> {
  const { id, password } = asked, warnings: Told['warnings'][number][] = [];
  const options = { ...(password !== undefined && { password }), onWarning: (warning: Told['warnings'][number]): void => { warnings.push(warning); } };
  try {
    const { read, write } = await import('../index.ts');
    if (asked.does === 'read') return { id, warnings, document: packed(await read(asked.data, { ...options, ...(asked.name !== undefined && { name: asked.name }) })) };
    return { id, warnings, data: await write(await unpacked(asked.document) as never, asked.format as never, options) };
  } catch (error) {
    const { message, stack } = error as Error;
    return { id, warnings, failed: { message, ...(stack && { stack }), ...(error instanceof DocumentError && { reason: error.reason }) } };
  }
}

// ---- on the page ----

export function officeIn(worker: Worker): Office {
  const waiting = new Map<number, { readonly done: (told: Told) => void; readonly failed: (error: Error) => void }>();
  let last = 0;
  const giveUp = (message: string): void => {
    for (const { failed } of waiting.values()) failed(new Error(message));
    waiting.clear();
  };
  worker.addEventListener('message', ({ data: told }: MessageEvent<Told | undefined>) => {
    if (!told || !waiting.has(told.id)) return;
    waiting.get(told.id)!.done(told);
    waiting.delete(told.id);
  });
  worker.addEventListener('error', ({ message }) => { giveUp(message || 'The worker did not load'); });

  const ask = async <K extends string>(asked: object, key: K, onWarning: WriteOptions['onWarning']): Promise<Extract<Told, Record<K, unknown>>> => {
    const id = ++last, told = await new Promise<Told>((done, failed) => {
      waiting.set(id, { done, failed });
      worker.postMessage({ ...asked, id });
    });
    for (const warning of told.warnings) onWarning?.(warning);
    if (key in told) return told as Extract<Told, Record<K, unknown>>;
    const { reason, message } = (told as Extract<Told, { failed: Failure }>).failed;
    throw reason ? new DocumentError(reason, message) : new Error(message);
  };
  return {
    read: async (data, { onWarning, ...options } = {}) => unpacked((await ask({ does: 'read', data, ...options }, 'document', onWarning)).document),
    write: async (document, format, { onWarning, ...options } = {}) => (await ask({ does: 'write', document: packed(document), format, ...options }, 'data', onWarning)).data,
    close() {
      worker.terminate();
      giveUp('The worker was closed');
    },
  };
}
