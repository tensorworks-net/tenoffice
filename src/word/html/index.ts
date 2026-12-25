// HTML, as files, in MHT archives and on the clipboard.
import type { Format, ReadOptions } from '../../core/document/document.ts';
import type { WordDocument } from '../model.ts';
import type { WriteHtmlOptions } from './write.ts';

export type { WriteHtmlOptions };

export const html = {
  id: 'html', extensions: ['html', 'htm', 'xhtml', 'xht'], type: 'text/html',
  read: async (data: string | Uint8Array, options?: ReadOptions) => (await import('./read.ts')).read(data, options),
  write: async (document: WordDocument, options?: WriteHtmlOptions) => (await import('./write.ts')).write(document, options),
} satisfies Format<WordDocument>;

// A page with its pictures in one file, written like a mail message. For reading only.
export const mht = {
  id: 'mht', extensions: ['mht', 'mhtml'], type: 'multipart/related', read: html.read,
} satisfies Format<WordDocument>;
