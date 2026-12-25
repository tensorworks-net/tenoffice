// Rich Text Format, by the specification 1.9.1. It is also how text with formatting goes over the clipboard.
import type { Format } from '../../core/document/document.ts';
import type { RichText } from '../../core/text/text.ts';
import type { WordDocument } from '../model.ts';

export const rtf: Format<WordDocument> = {
  id: 'rtf', extensions: ['rtf'], type: 'application/rtf',
  read: async (data, options) => (await import('./read.ts')).read(data, options),
  write: async (document, options) => (await import('./write.ts')).write(document, options),
};

// A piece of a document for the clipboard, whose styles, lists, comments and media are those of `document`.
export const writeFragment = async (document: WordDocument, text: RichText): Promise<Uint8Array<ArrayBuffer>> => (await import('./write.ts')).writeFragment(document, text);
