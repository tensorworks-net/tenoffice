// Markdown: CommonMark 0.31 with GitHub's tables, tasks, strikethrough, notes and plain addresses as links, and with formulas
// in LaTeX between dollar signs, as GitHub and Pandoc have them. Of what stands before the text, front matter is read.
import type { Format, ReadOptions } from '../../core/document/document.ts';
import type { WordDocument } from '../model.ts';
import type { MarkdownOptions } from '../../core/markdown/html.ts';
import type { WriteMarkdownOptions } from './write.ts';

export type { MarkdownOptions, WriteMarkdownOptions };

export const markdown = {
  id: 'md', extensions: ['md', 'markdown', 'mdown', 'mkd'], type: 'text/markdown',
  read: async (data: Uint8Array | string, options?: ReadOptions & MarkdownOptions) => (await import('./read.ts')).read(data, options),
  write: async (document: WordDocument, options?: WriteMarkdownOptions) => (await import('./write.ts')).write(document, options),
} satisfies Format<WordDocument>;
