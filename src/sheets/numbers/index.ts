// Apple Numbers, to read. See read.ts.
import type { Format } from '../../core/document/document.ts';
import type { Workbook } from '../model.ts';
import { read } from './read.ts';

export const numbers: Format<Workbook> = { id: 'numbers', extensions: ['numbers'], type: 'application/vnd.apple.numbers', read };
