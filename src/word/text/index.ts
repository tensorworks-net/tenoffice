// Plain text.
import type { Format } from '../../core/document/document.ts';
import type { WordDocument } from '../model.ts';
import type { ReadTextOptions } from './read.ts';
import type { WriteTextOptions } from './write.ts';

export type { ReadTextOptions, WriteTextOptions };

export const text = {
  id: 'txt', extensions: ['txt', 'text', 'log', 'asc'], type: 'text/plain',
  read: async (data: Uint8Array, options?: ReadTextOptions) => (await import('./read.ts')).read(data, options),
  write: async (document: WordDocument, options?: WriteTextOptions) => (await import('./write.ts')).write(document, options),
} satisfies Format<WordDocument>;
