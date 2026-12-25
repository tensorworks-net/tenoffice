// What a browser says that somebody wants to do to a text (InputEvent.inputType, W3C Input Events), as data for an application
// to act on. What is not here is typing, and shows in the field.
import { entryOf } from '../../../entries.ts';
import type { Alignment } from '../../properties.ts';

export type Toggled = 'bold' | 'italic' | 'underline' | 'strike' | 'superscript' | 'subscript';
export type Input =
  | { readonly does: 'enter' | 'lineBreak' | 'rule' | 'undo' | 'redo' | 'cut' | 'clear' }
  | { readonly does: 'paste' | 'drop' }                        // what, is in the event's `dataTransfer`
  | { readonly does: 'delete'; readonly unit: 'letter' | 'word' | 'line' | 'paragraph'; readonly direction: -1 | 1 }
  | { readonly does: 'delete'; readonly unit: 'selection' }
  | { readonly does: 'toggle'; readonly what: Toggled }
  | { readonly does: 'align'; readonly to: Alignment }
  | { readonly does: 'list'; readonly kind: 'bullet' | 'number' }
  | { readonly does: 'indent'; readonly direction: -1 | 1 }
  | { readonly does: 'link' | 'color' | 'highlight' | 'font'; readonly value: string };

const KINDS: Readonly<Record<string, Input>> = {
  insertParagraph: { does: 'enter' },
  insertLineBreak: { does: 'lineBreak' },
  insertHorizontalRule: { does: 'rule' },
  insertOrderedList: { does: 'list', kind: 'number' },
  insertUnorderedList: { does: 'list', kind: 'bullet' },
  insertFromPaste: { does: 'paste' },
  insertFromPasteAsQuotation: { does: 'paste' },
  insertFromYank: { does: 'paste' },
  insertFromDrop: { does: 'drop' },
  deleteByCut: { does: 'cut' },
  deleteByDrag: { does: 'delete', unit: 'selection' },
  deleteContent: { does: 'delete', unit: 'selection' },
  deleteContentBackward: { does: 'delete', unit: 'letter', direction: -1 },
  deleteContentForward: { does: 'delete', unit: 'letter', direction: 1 },
  deleteWordBackward: { does: 'delete', unit: 'word', direction: -1 },
  deleteWordForward: { does: 'delete', unit: 'word', direction: 1 },
  deleteSoftLineBackward: { does: 'delete', unit: 'line', direction: -1 },
  deleteSoftLineForward: { does: 'delete', unit: 'line', direction: 1 },
  deleteHardLineBackward: { does: 'delete', unit: 'paragraph', direction: -1 },
  deleteHardLineForward: { does: 'delete', unit: 'paragraph', direction: 1 },
  historyUndo: { does: 'undo' },
  historyRedo: { does: 'redo' },
  formatBold: { does: 'toggle', what: 'bold' },
  formatItalic: { does: 'toggle', what: 'italic' },
  formatUnderline: { does: 'toggle', what: 'underline' },
  formatStrikeThrough: { does: 'toggle', what: 'strike' },
  formatSuperscript: { does: 'toggle', what: 'superscript' },
  formatSubscript: { does: 'toggle', what: 'subscript' },
  formatJustifyLeft: { does: 'align', to: 'left' },
  formatJustifyCenter: { does: 'align', to: 'center' },
  formatJustifyRight: { does: 'align', to: 'right' },
  formatJustifyFull: { does: 'align', to: 'justify' },
  formatIndent: { does: 'indent', direction: 1 },
  formatOutdent: { does: 'indent', direction: -1 },
  formatRemove: { does: 'clear' },
};
const VALUED = { insertLink: 'link', formatFontColor: 'color', formatBackColor: 'highlight', formatFontName: 'font' } as const satisfies Record<string, Input['does']>;

// Undefined: it is typing, or something that there is no name for, such as a format of the browser's own.
export function inputOf({ inputType, data }: Pick<InputEvent, 'inputType' | 'data'>): Input | undefined {
  const valued = Object.hasOwn(VALUED, inputType) ? VALUED[inputType as keyof typeof VALUED] : undefined;
  return valued ? { does: valued, value: data ?? '' } : entryOf(KINDS, inputType);
}

// Whether the browser may do this to its field: then it is typing. Formats and the like must never get there.
export const isTyping = (inputType: string): boolean => /^(?:insert(?:Text|ReplacementText|CompositionText|FromComposition|Transpose)|delete(?:CompositionText|ByComposition))$/.test(inputType);
