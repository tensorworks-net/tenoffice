import { afterEach, expect, test, vi } from 'vitest';
import { applyAll } from '../core/document/op.ts';
import { read, write, type AnyDocument, type WordDocument, type Workbook } from '../index.ts';
import { enterText } from '../sheets/edit/enter.ts';
import { insertLines } from '../sheets/edit/structure.ts';
import { editWorkbook } from '../sheets/edit/editor.ts';
import { createWorkbook } from '../sheets/index.ts';
import { typeText } from '../word/edit/text.ts';
import { editDocument } from '../word/edit/editor.ts';
import { select } from '../core/text/edit/selection.ts';
import { createDocument } from '../word/index.ts';
import { keepFor, keptIn, type Kept } from './kept.ts';

const open: MessagePort[] = [];
afterEach(() => { for (const port of open.splice(0)) port.close(); });

async function both<D extends AnyDocument>(document: D) {
  const { port1, port2 } = new MessageChannel(), changed = vi.fn<() => void>();
  open.push(port1, port2);
  const [kept, page] = await Promise.all([keepFor(port1, document, changed), keptIn(port2)]);
  return { kept: kept as Kept & { readonly document: D }, page: page as { readonly document: D; follow: typeof page.follow }, changed };
}

test('what is written on the page is in the worker, and can be saved there', async () => {
  const { kept, page, changed } = await both<WordDocument>(createDocument('One'));
  expect(page.document).toEqual(kept.document);
  const editor = editDocument(page.document);
  page.follow(editor);
  editor.apply(typeText(editor.document, select(['body'], 3), ' two').ops);
  await vi.waitFor(() => { expect(changed).toHaveBeenCalledTimes(1); });
  expect(kept.document).toEqual(editor.document);
  editor.undo();
  await vi.waitFor(() => { expect(changed).toHaveBeenCalledTimes(2); });
  expect(((await read(await write(kept.document, 'docx'))) as WordDocument).body.blocks).toHaveLength(1);
});

test('grids get there, those of new sheets too', async () => {
  const { kept, page, changed } = await both<Workbook>(createWorkbook({ sheets: [{ name: 'One', rows: [[1, 2], ['a', 'b']] }] }));
  expect(page.document.sheets[0]!.grid.toJSON()).toEqual(kept.document.sheets[0]!.grid.toJSON());
  const editor = editWorkbook(page.document), copy = { ...page.document.sheets[0]!, id: 'copy', name: 'Two' };
  page.follow(editor);
  editor.apply({ path: ['sheets'], at: 1, remove: 0, insert: [copy] });
  editor.apply(insertLines(editor.document, { path: ['sheets', 0], ranges: 'A2:A3', active: 'A2' }, 'rows').ops);
  editor.apply(insertLines(editor.document, { path: ['sheets', 1], ranges: 'B1', active: 'B1' }, 'columns').ops);
  editor.undo();
  await vi.waitFor(() => { expect(changed).toHaveBeenCalledTimes(4); });
  expect(kept.document.sheets.map(({ name, grid }) => [name, grid.toJSON()])).toEqual(editor.document.sheets.map(({ name, grid }) => [name, grid.toJSON()]));
});

test('one that has lost the thread gets the whole document again', async () => {
  const { kept, page, changed } = await both<WordDocument>(createDocument('One')), listeners = new Set<(event: { readonly ops: never[] }) => void>();
  let document: WordDocument = page.document;
  page.follow({ on: (listener) => { listeners.add(listener as never); return () => { listeners.clear(); }; }, get document() { return document; } });
  document = applyAll(document, typeText(document, select(['body'], 0), 'Not told: ').ops);
  for (const listener of listeners) listener({ ops: [{ path: ['nowhere', 'at', 'all'], at: 3, remove: 9 }] as never });
  await vi.waitFor(() => { expect(changed).toHaveBeenCalled(); });
  expect(kept.document).toEqual(document);
});

test('a workbook is saved with the results of its formulas, as they are after the changes', async () => {
  const { kept, page, changed } = await both<Workbook>(createWorkbook({ sheets: [{ name: 'One', rows: [[2, { formula: 'A1*10', value: 20 }]] }] }));
  const editor = editWorkbook(page.document), values = async () => ((await kept.toSave()) as Workbook).sheets[0]!.grid, at = (cell: string) => ({ path: ['sheets', 0] as const, ranges: cell, active: cell });
  page.follow(editor);
  expect((await values()).cell(0, 1)?.value).toBe(20);
  editor.apply(enterText(editor.document, at('A1'), '3').ops);
  await vi.waitFor(() => { expect(changed).toHaveBeenCalledTimes(1); });
  expect((await values()).cell(0, 1)).toEqual({ formula: 'A1*10', value: 30 });
  editor.apply(enterText(editor.document, at('A2'), '=SUM(A1:B1)').ops);
  await vi.waitFor(() => { expect(changed).toHaveBeenCalledTimes(2); });
  expect((await values()).cell(1, 0)).toEqual({ formula: 'SUM(A1:B1)', value: 33 });
  expect(kept.document.sheets[0]!.grid.cell(1, 0)).toEqual({ formula: 'SUM(A1:B1)' });
});
