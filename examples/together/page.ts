// Two people in one window, each with a link of their own to the server: http://localhost:3000/?document=plan
import { indexedDbStorage, Link, memoryStorage } from '@tensorworks-net/tenoffice/collab';
import { isDrawingSelection, isTextSelection, type Editor } from '@tensorworks-net/tenoffice/core/edit';
import { read, write, type WordDocument } from '@tensorworks-net/tenoffice/word';
import { editDocument } from '@tensorworks-net/tenoffice/word/edit';
import type { WordSelection } from '@tensorworks-net/tenoffice/word/input';
import { connect } from './connect.ts';
import { element, showDocument } from './view.ts';

const name = new URLSearchParams(location.search).get('document') ?? 'plan';

async function sit(person: string, who: { readonly name: string; readonly color: string }): Promise<Link<WordDocument, WordSelection>> {
  const section = element('section', '', document.body), header = element('header', '', section);
  const title = Object.assign(element('strong', '', header), { textContent: who.name }), says = element('output', '', header);
  title.style.color = who.color;
  const label = element('label', '', header), network = Object.assign(element('input', '', label), { type: 'checkbox', checked: true });
  label.append(' network');

  const link = await Link.open<WordDocument, WordSelection>({
    storage: await indexedDbStorage(`${name} of ${person}`).catch(memoryStorage), // there may be none in a private window
    async connect() {
      if (!network.checked) throw new Error('There is no network');
      const connection = await connect(new URL(`/documents/${name}?person=${person}`, location.href).href);
      network.addEventListener('change', () => connection.close(), { once: true });
      return connection;
    },
    open: read,
    edit: editDocument,
    who,
    presence: { isSelection: (value) => isTextSelection(value) || isDrawingSelection(value) },
    // Can only happen if the server has lost its documents, or this browser was away for months.
    lost: async (document) => {
      const file = new Blob([await write(document)]);
      Object.assign(window.document.createElement('a'), { href: URL.createObjectURL(file), download: `${name} (${who.name}).docx` }).click();
    },
  });

  // Another editor comes with another history: the first time, and when the server has shortened it.
  let shown: Editor<WordDocument, WordSelection> | undefined, end = Promise.resolve((): void => {});
  link.subscribe(({ editor, presence, isOnline, unsaved, isKept }) => {
    says.textContent = !unsaved ? 'Saved' : !isKept ? 'Not saved' : isOnline ? 'Saving…' : 'Saved in this browser';
    if (editor === shown) return;
    shown = editor;
    end = end.then(async (stop) => {
      stop();
      return editor && editor === shown ? showDocument(section, editor, presence) : () => {};
    });
  });
  network.addEventListener('change', () => link.retry());
  addEventListener('online', () => link.retry());
  document.addEventListener('visibilitychange', () => void link.flush());
  addEventListener('pagehide', () => void link.close());
  addEventListener('pageshow', ({ persisted }) => { if (persisted) location.reload(); }); // it was not closed after all
  return link;
}

const links = await Promise.all([sit('ann', { name: 'Ann', color: '#c2185b' }), sit('bob', { name: 'Bob', color: '#00796b' })]);
Object.assign(globalThis, { links });      // to look at from the console
