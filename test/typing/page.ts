// The page of test/typing.browser.ts: a long document in the view of examples/together, and somebody else who writes in it.
import { decodeChanges, encodeChanges } from '@tensorworks-net/tenoffice/core/edit/binary';
import type { Op } from '@tensorworks-net/tenoffice/core/document';
import { canvasFonts } from '@tensorworks-net/tenoffice/core/fonts';
import { stackPages } from '@tensorworks-net/tenoffice/core/paint';
import { textsIn, type TextSelection } from '@tensorworks-net/tenoffice/core/text/edit';
import { read, type WordDocument } from '@tensorworks-net/tenoffice/word';
import { editDocument, revisionBy, select, tracked, typeText } from '@tensorworks-net/tenoffice/word/edit';
import { placeOf, type WordSelection } from '@tensorworks-net/tenoffice/word/input';
import { layoutDocument, loadPainters } from '@tensorworks-net/tenoffice/word/layout';
import { showWord } from '../../examples/together/view/word.ts';
import { book } from '../long-document.ts';

export interface Case {
  readonly url?: string;                   // a file, in place of a made one
  readonly pages: number;                  // of which
  readonly manyTables?: boolean;
  readonly in: 'text' | 'cell' | 'footnote';
  readonly share: number;                  // how far down: 0 to 1
  readonly tracked?: boolean;
  readonly another?: boolean;              // somebody else writes at the same time, ten letters a second
}

// Where one writes: at the end of the first paragraph with some text, after `share` of all there are of the kind.
function placeIn(document: WordDocument, kind: Case['in'], share: number): WordSelection {
  const all = [...textsIn(document)].filter(({ path, text }) => {
    const isCell = path.includes('cells'), isNote = path.at(-1) === 'content' && !isCell && path.length > 1;
    return (kind === 'cell' ? isCell : kind === 'footnote' ? isNote : path.length === 1) && text.blocks.length > 0;
  }), at = all[Math.min(all.length - 1, Math.floor(all.length * share))]!;
  if (kind !== 'text') return select(at.path, 2);
  const { blocks } = at.text, first = Math.floor((blocks.length - 1) * share);
  let offset = 0;
  for (const [index, block] of blocks.entries()) {
    const length = block.type === 'paragraph' ? (block as { content: readonly { text?: string }[] }).content.reduce((sum, { text }) => sum + (text?.length ?? 1), 0) : 0;
    if (index >= first && length > 100) return select(at.path, offset + 60);
    offset += block.type === 'paragraph' ? length + 1 : 1;
  }
  throw new Error('There is no text');
}

const keys: number[] = [];                 // from the key to the picture

async function open(given: Case): Promise<object> {
  const document = given.url ? await read(new Uint8Array(await (await fetch(given.url)).arrayBuffer())) as WordDocument   : book(given.pages, given), editor = editDocument<WordSelection>(document, { client: 1 });
  editor.selection = placeIn(editor.document, given.in, given.share);
  const start = performance.now();
  if (given.tracked) {
    const apply = editor.apply.bind(editor);
    editor.apply = (ops, options = {}) => {
      const edit = tracked(editor.document, editor.selection as TextSelection, { ops: [ops].flat() as readonly Op[], selection: (options.selection ?? editor.selection) as TextSelection }, revisionBy('Ann'));
      apply(edit.ops, { ...options, selection: edit.selection });
    };
  }
  await showWord(window.document.body, editor, undefined);
  // Where that is on the pages, by another layout of the same.
  const layout = layoutDocument(editor.document, { fonts: canvasFonts(), ...await loadPainters(editor.document) }).finish(), place = placeOf(layout, editor.selection)!;
  const view = window.document.querySelector<HTMLElement>('.window')!, [, y] = stackPages(layout.expected).place(place);
  await new Promise((done) => setTimeout(done, 1500 + 2 * (performance.now() - start))); // so that the view has laid out all pages
  view.scrollTop = y - 300;
  window.document.querySelector<HTMLElement>('[contenteditable]')!.focus({ preventScroll: true });
  if (given.another) {
    const other = editDocument(document, { client: 2 });
    let selection = placeIn(document, 'text', given.share === 0 ? 0.002 : Math.max(0, given.share - 0.002));
    setInterval(() => {
      const edit = typeText(other.document, selection as never, 'other '[Math.floor(Math.random() * 6)]!);
      other.apply(edit.ops);
      selection = edit.selection;
      editor.merge(decodeChanges(encodeChanges(other.changes(editor.version))));
    }, 100);
    setInterval(() => { other.merge(decodeChanges(encodeChanges(editor.changes(other.version)))); }, 250);
  }
  addEventListener('keydown', ({ timeStamp }) => {
    requestAnimationFrame(() => {
      const { port1, port2 } = new MessageChannel();
      port1.onmessage = () => { keys.push(performance.now() - timeStamp); };
      port2.postMessage(0);
    });
  }, { capture: true });
  return { pages: layout.pages.length, page: place.page, place: editor.selection };
}

Object.assign(globalThis, { app: { open, keys } });
