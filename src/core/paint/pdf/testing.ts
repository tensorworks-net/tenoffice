// For tests of PDFs.
import { unzlib } from '../../package/inflate.ts';

export const latin = (data: Uint8Array): string => Buffer.from(data).toString('latin1');

// The file as text, with its streams unpacked, but for pictures: an object to a line where they were packed together.
export const readable = (pdf: Uint8Array): string => latin(pdf).replace(/<<([^\n]*)>>\nstream\n([^]*?)\nendstream/g, (all, dictionary: string, body: string) =>
  (/FlateDecode/.test(dictionary) && !/XRef|Image/.test(dictionary) ? `<<${dictionary}>>\nstream\n${latin(unzlib(Buffer.from(body, 'latin1')))}\nendstream` : all));
