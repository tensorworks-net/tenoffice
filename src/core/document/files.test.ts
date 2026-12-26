import { expect, test } from 'vitest';
import type { OfficeDocument } from './document.ts';
import { DocumentError } from './document.ts';
import { openFile } from './files.ts';

const opened = (read: () => OfficeDocument): Promise<OfficeDocument> => openFile(
  { noun: 'text', formats: { csv: () => Promise.resolve({ id: 'csv', extensions: ['csv'], type: 'text/csv', read: () => Promise.resolve(read()) }) } },
  new TextEncoder().encode('a,b'), { name: 'a.csv' });

test('what is too deep for the engine makes a damaged file, with the cause', async () => {
  const deep = (): never => deep();
  const error = await opened(deep).catch((error: unknown) => error);
  expect(error).toBeInstanceOf(DocumentError);
  expect(error).toMatchObject({ reason: 'damaged', cause: expect.any(RangeError) as unknown });
});

test('a mistake of ours is not blamed on the file', async () => {
  await expect(opened(() => { throw new TypeError('ours'); })).rejects.toThrow(TypeError);
});
