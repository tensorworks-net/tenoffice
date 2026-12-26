// Two people in one window, each with a link of their own to the server: http://localhost:3000/plan.docx, or .xlsx, or .pptx
import { indexedDbStorage, Link, memoryStorage } from '@tensorworks-net/tenoffice/collab';
import type { Editor } from '@tensorworks-net/tenoffice/core/edit';
import { connect } from './connect.ts';
import type { Kind, Show, View } from './kinds.ts';
import { element, make } from './view/marks.ts';

const name = location.pathname.slice(1);

async function sit<D, S>(kind: Kind<D, S>, show: Show<D, S>, person: string, who: { readonly name: string; readonly color: string }): Promise<Link<D, S>> {
  const section = element('section', '', document.body), header = element('header', '', section);
  const title = element('strong', '', header), says = element('output', '', header), buttons = element('span', '', header);
  title.textContent = who.name;
  title.style.color = who.color;
  const label = element('label', '', header), network = label.appendChild(make('input', { type: 'checkbox', checked: true }));
  label.append(' network');

  const link = await Link.open<D, S>({
    ...kind,
    storage: await indexedDbStorage(`${name} of ${person}`).catch(memoryStorage), // there may be none in a private window
    async connect() {
      if (!network.checked) throw new Error('There is no network');
      const connection = await connect(new URL(`/${name}/room?person=${person}`, location.href).href);
      network.addEventListener('change', () => connection.close(), { once: true });
      return connection;
    },
    who,
    presence: { isSelection: kind.isSelection },
    // Can only happen if the server has lost its documents, or this browser was away for months.
    lost: async (document) => {
      const file = new Blob([await kind.write(document)], { type: kind.type });
      make('a', { href: URL.createObjectURL(file), download: `${who.name}, ${name}` }).click();
    },
  });

  // Another editor comes with another history: the first time, and when the server has shortened it.
  let shown: Editor<D, S> | undefined, view: Promise<View | undefined> = Promise.resolve(undefined);
  link.subscribe(({ editor, presence, isOnline, unsaved, isKept, mustReload }) => {
    says.textContent = mustReload ? 'Load the page again' : !unsaved ? 'Saved' : !isKept ? 'Not saved' : isOnline ? 'Saving…' : 'Saved in this browser';
    if (editor === shown) return;
    shown = editor;
    view = view.then(async (before) => {
      before?.stop();
      buttons.replaceChildren();
      if (!editor || editor !== shown) return undefined;
      const now = await show(section, editor, presence);
      buttons.append(...Object.entries(now.buttons).map(([textContent, onclick]) => make('button', { textContent, onclick, onmousedown: (event) => event.preventDefault() }))); // the text stays selected
      return now;
    });
  });
  network.addEventListener('change', () => link.retry());
  addEventListener('online', () => link.retry());
  document.addEventListener('visibilitychange', () => void link.flush());
  addEventListener('pagehide', () => void link.close());
  addEventListener('pageshow', ({ persisted }) => { if (persisted) location.reload(); }); // it was not closed after all
  return link;
}

const both = async <D, S>(kind: Kind<D, S>, show: Show<D, S>): Promise<unknown> => Promise.all([
  sit(kind, show, 'ann', { name: 'Ann', color: '#c2185b' }), sit(kind, show, 'bob', { name: 'Bob', color: '#00796b' }),
]);
const KINDS: Readonly<Record<string, () => Promise<unknown>>> = {
  docx: async () => both((await import('./word.ts')).word, (await import('./view/word.ts')).showWord),
  xlsx: async () => both((await import('./sheets.ts')).sheets, (await import('./view/sheets.ts')).showSheets),
  pptx: async () => both((await import('./slides.ts')).slides, (await import('./view/slides.ts')).showSlides),
};
Object.assign(globalThis, { links: await KINDS[name.split('.').at(-1)!]!() }); // to look at from the console
