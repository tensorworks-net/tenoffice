import { isDrawingSelection, isTextSelection } from '@tensorworks-net/tenoffice/core/edit';
import { createDocument, paragraph, write, type WordDocument } from '@tensorworks-net/tenoffice/word';
import { editDocument } from '@tensorworks-net/tenoffice/word/edit';
import type { WordSelection } from '@tensorworks-net/tenoffice/word/input';
import type { Kind } from './kinds.ts';

export const word: Kind<WordDocument, WordSelection> = {
  type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  edit: editDocument,
  begin: () => createDocument([
    paragraph('Two people, one page', { style: 'Heading1' }),
    'Write in either of the two: what one does is in the other at once, and stays each one’s own to undo.',
    'Take away the network of one of them, or stop the server, and go on writing. When it is back, both have everything.',
  ], { properties: { title: 'Two people, one page' } }),
  write: (document) => write(document),
  isSelection: (value) => isTextSelection(value) || isDrawingSelection(value),
};
