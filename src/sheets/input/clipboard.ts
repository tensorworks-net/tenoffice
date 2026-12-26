// Cells on the clipboard: what was copied here is known with all it has, and from others there is a page or a text.
import type { Clipboard, Command } from '../../core/text/edit/input/index.ts';
import { copy, type CellClip } from '../edit/clip.ts';
import { clipText, pasteText } from '../edit/exchange.ts';
import { moveCells } from '../edit/move.ts';
import { paste } from '../edit/paste.ts';
import type { SheetSelection } from '../edit/selection.ts';
import type { Workbook } from '../model.ts';
import { areCells } from './selection.ts';
import type { SheetInputOptions, SheetState } from './state.ts';
import type { Writing } from './writing.ts';

export function cellClipboard({ editor, context = {} }: SheetInputOptions, input: SheetState, writing: Writing) {
  let own: { readonly text: string; readonly clip: CellClip; readonly cut?: unknown } | undefined; // `cut`: where from, if it goes there

  // What makes HTML of cells is loaded when somebody begins to work here, for a copy event does not wait.
  let html: typeof import('../edit/clipboard/index.ts') | undefined, loading: Promise<unknown> | undefined;
  const load = (): Promise<unknown> => (loading ??= import('../edit/clipboard/index.ts').then((all) => { html = all; }));

  return {
    load,
    cut: (selection: SheetSelection): void => { if (own) own = { ...own, cut: editor.keep(selection) }; }, // it goes when it is put in elsewhere
    forget: (): void => { own = own && { text: own.text, clip: own.clip }; }, // that it was cut
    copy(document: Workbook, selection: SheetSelection): Clipboard | undefined {
      const clip = input.editing ? undefined : copy(document, selection, context);
      if (!clip) return undefined;
      own = { clip, text: clipText(clip, context) };
      return { 'text/plain': own.text, ...(html && { 'text/html': html.clipHtml(clip, context) }) };
    },
    async paste(clipboard: Clipboard): Promise<Command<Workbook, SheetSelection>> {
      const text = clipboard['text/plain'] ?? '', isOwn = own && same(own.text, text), { onlyValues } = input, page = onlyValues ? undefined : clipboard['text/html'];
      input.onlyValues = false;
      if (page && !isOwn) await load();
      return (document, selection) => {
        if (input.editing) return writing.put(selection, text.replace(/\r\n?/g, '\n').replace(/\n$/, ''));
        if (!isOwn) return page ? html!.pasteHtml(document, selection, page, context) : pasteText(document, selection, text, context);
        const { cut, clip } = own!, from = cut === undefined ? undefined : editor.restore(cut); // which others may have moved meanwhile, or deleted
        if (!from || !areCells(from)) return paste(document, selection, clip, onlyValues ? { what: 'values' } : {});
        own = undefined;
        return moveCells(document, from, selection);
      };
    },
  };
}

const same = (a: string, b: string): boolean => a.replace(/\r\n?/g, '\n').trimEnd() === b.replace(/\r\n?/g, '\n').trimEnd();
