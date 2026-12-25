// The page of test/worker.browser.ts: opens, lays out and saves a file with the worker's help, and by itself, and says for how
// long at a time it could do nothing else.
import { read, write, type AnyDocument } from '@tensorworks-net/tenoffice';
import { canvasFonts } from '@tensorworks-net/tenoffice/core/fonts';
import { select, typeText } from '@tensorworks-net/tenoffice/word/edit';
import { layoutDocument, loadPainters } from '@tensorworks-net/tenoffice/word/layout';
import { officeIn } from '@tensorworks-net/tenoffice/worker';

const worker = (): Worker => new Worker('/worker.js', { type: 'module' });

// How long some work takes, and the longest time in which nothing else had its turn.
async function watched<T>(work: () => Promise<T>): Promise<{ readonly result: T; readonly took: number; readonly blocked: number }> {
  const { port1, port2 } = new MessageChannel(), start = performance.now();
  let last = start, blocked = 0, isDone = false;
  port1.onmessage = () => {
    const now = performance.now();
    blocked = Math.max(blocked, now - last);
    last = now;
    if (!isDone) port2.postMessage(0);
  };
  port2.postMessage(0);
  const result = await work(), took = performance.now() - start;
  await new Promise((done) => setTimeout(done, 20));
  isDone = true;
  return { result, took: Math.round(took), blocked: Math.round(blocked) };
}

async function measure(url: string): Promise<object> {
  const data = new Uint8Array(await (await fetch(url)).arrayBuffer()), office = officeIn(worker()), name = url;
  await office.read(data, { name });       // so that the code is there, and warm
  const opened = await watched(() => office.read(data, { name })), document = opened.result, laid = document.kind === 'word' ? await layOut(document) : undefined;
  const saved = await watched(() => office.write(document));
  office.close();
  const copied = clock(() => structuredClone(document.kind === 'sheets' ? document.sheets.map(({ grid }) => grid.toJSON()) : document)), changes = document.kind === 'word' ? clock(() => structuredClone(typed(document))) : undefined;
  await read(data, { name });
  const alone = await watched(() => read(data, { name })), aloneSaved = await watched(() => write(document as never));
  const times = ({ took, blocked }: { readonly took: number; readonly blocked: number }): readonly [number, number] => [took, blocked];
  return { copied, ...(changes !== undefined && { changes }), opened: times(opened), ...(laid && { laid: times(laid), pages: laid.result }), saved: times(saved), alone: times(alone), aloneSaved: times(aloneSaved), size: saved.result.length };
}

// The least of some times, in milliseconds: what it takes when nothing comes between.
const clock = (work: () => unknown): number => Math.min(...Array.from({ length: 5 }, () => { const start = performance.now(); work(); return performance.now() - start; }));

// What somebody changes who types a letter, which is all that has to be sent to one who has the document already.
const typed = (document: Extract<AnyDocument, { kind: 'word' }>) => typeText(document, select(['body'], 0), 'x').ops;

async function layOut(document: Extract<AnyDocument, { kind: 'word' }>) {
  const painters = await loadPainters(document), fonts = canvasFonts();
  return watched(() => new Promise<number>((done) => {
    const layout = layoutDocument(document, { fonts, ...painters });
    layout.finishLater(() => { if (layout.complete) done(layout.pages.length); });
  }));
}

const everything = async (url: string): Promise<unknown> => {
  const data = new Uint8Array(await (await fetch(url)).arrayBuffer()), own = worker();
  return new Promise((done, failed) => {
    own.onmessage = ({ data }) => { if (data.everything) { done(data.everything); own.terminate(); } };
    own.onerror = ({ message }) => { failed(new Error(message)); };
    own.postMessage({ everything: data, name: url });
  });
};

Object.assign(globalThis, { app: { measure, everything } });
