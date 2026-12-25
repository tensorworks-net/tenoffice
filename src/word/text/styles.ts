// The styles that Word has for text in letters of one width, by the names it knows them by.
import type { Style } from '../model.ts';

const MONOSPACE = { latin: 'Consolas', other: 'Consolas' }, OLD_MONOSPACE = { latin: 'Courier New', other: 'Courier New', eastAsian: 'Times New Roman', complex: 'Courier New' };

export const CODE_STYLES = {
  PlainText: {
    type: 'paragraph', name: 'Plain Text', basedOn: 'Normal', priority: 99, unhideWhenUsed: true, paragraph: { spaceBefore: 0, spaceAfter: 0, lineSpacing: { multiple: 1 } },
    character: { font: MONOSPACE, size: 10.5, sizeComplex: 10.5 },
  },
  HTMLPreformatted: {
    type: 'paragraph', name: 'HTML Preformatted', basedOn: 'Normal', priority: 99, unhideWhenUsed: true, paragraph: { spaceBefore: 0, spaceAfter: 0, lineSpacing: { multiple: 1 } },
    character: { font: OLD_MONOSPACE, size: 10, sizeComplex: 10 },
  },
  HTMLCode: { type: 'character', name: 'HTML Code', basedOn: 'DefaultParagraphFont', priority: 99, unhideWhenUsed: true, character: { font: OLD_MONOSPACE, size: 10, sizeComplex: 10 } },
} as const satisfies Readonly<Record<string, Style>>;
