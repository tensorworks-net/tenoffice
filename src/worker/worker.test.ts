import { expect, test } from 'vitest';
import type { DocumentError } from '../core/error.ts';
import type { Workbook } from '../sheets/index.ts';
import { createWorkbook } from '../sheets/index.ts';
import { createDocument, plainText } from '../word/index.ts';
import type { AnyDocument } from '../index.ts';
import { officeIn, serve } from './index.ts';

// A channel copies what is sent through it, as a worker does.
function open() {
  const { port1, port2 } = new MessageChannel();
  serve(port1 as never);
  port1.start();
  port2.start();
  return { port: port2, office: officeIn(Object.assign(port2, { terminate: () => { port1.close(); port2.close(); } }) as unknown as Worker) };
}

test('a document goes there as a file and comes back as a document', async () => {
  const { office } = open(), data = await office.write(createDocument('Hello'), 'docx'), document = await office.read(data, { name: 'a.docx' });
  expect(document.kind === 'word' && plainText(document.body)).toContain('Hello');
  office.close();
});

test('the grid of a sheet is one again on this side', async () => {
  const { office } = open(), workbook = createWorkbook({ sheets: [{ name: 'One', rows: [['a', 1], ['b', { formula: 'B1*2' }]] }] });
  const again = await office.read(await office.write(workbook, 'xlsx')) as Workbook;
  expect([again.sheets[0]!.grid.cell(0, 1)?.value, again.sheets[0]!.grid.cell(1, 1)?.formula]).toEqual([1, 'B1*2']);
  office.close();
});

test('what goes wrong there is thrown here, and warnings are told', async () => {
  const { office } = open(), warnings: string[] = [];
  await expect(office.read(new Uint8Array([1, 2, 3]))).rejects.toMatchObject({ name: 'DocumentError', reason: 'unsupported' } satisfies Partial<DocumentError>);
  await office.write({ ...createDocument('x'), headers: {}, comments: { c: { id: 'c', author: 'Ann', content: createDocument('note').body } } } as unknown as AnyDocument, 'txt', { onWarning: ({ message }) => warnings.push(message) });
  expect(warnings).toContain('Comments cannot be written in this format');
  office.close();
});

test('what is still waited for when it is closed fails', async () => {
  const { office } = open(), waiting = office.write(createDocument('Hello'), 'docx');
  office.close();
  await expect(waiting).rejects.toThrow('closed');
});

test('other messages between the two are none of its business', async () => {
  const { office, port } = open(), seen: unknown[] = [];
  port.addEventListener('message', ({ data }) => { seen.push(data); });
  port.postMessage('something of the application');
  port.postMessage({ id: 1, does: 'count' });
  port.postMessage(null);
  await office.write(createDocument('Hello'), 'docx');
  expect(seen).toHaveLength(1);            // what was asked for, and no complaint about the others
  office.close();
});
