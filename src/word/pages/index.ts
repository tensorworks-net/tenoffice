// Apple Pages, to read. See read.ts.
import type { Format } from '../../core/document/document.ts';
import type { WordDocument } from '../model.ts';
import { read } from './read.ts';

export const pages: Format<WordDocument> = { id: 'pages', extensions: ['pages'], type: 'application/vnd.apple.pages', read };
