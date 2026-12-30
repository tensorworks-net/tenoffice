// Two people at one document, side by side in the page of a test: what each does goes to the other as plain data, as it would over a
// network, and Bo sees what Ada sees.
import type { Editor } from '../../src/core/edit/editor.ts';
import type { Others } from '../../src/ui/kit/together.ts';

export interface Shared {
  readonly editor: Pick<Editor<unknown, unknown>, 'on' | 'changes' | 'merge' | 'version'>;
  seeOthers(who: { readonly name: string; readonly color: string }, send: (sign: unknown) => void): Others;
  readonly place: unknown;
  onPlace: (() => void) | undefined;
  goToPlace(place: unknown): void;
}

const copy = <T>(value: T): T => (value === undefined ? value : JSON.parse(JSON.stringify(value)) as T);

export async function sideBySide<U extends Shared>(open: (host: HTMLElement, author: string) => Promise<U>, columns = '1fr 1fr'): Promise<readonly [U, U]> {
  const { body } = globalThis.document, hosts = ['Ada', 'Bo'].map((name) => { const host = globalThis.document.createElement('div'); host.id = name; host.style.cssText = 'contain: strict'; return host; });
  body.replaceChildren(...hosts);
  body.style.cssText = `margin: 0; height: 100dvh; display: grid; grid-template-columns: ${columns}; gap: 1px`;
  const [a, b] = await Promise.all([open(hosts[0]!, 'Ada'), open(hosts[1]!, 'Bo')]);
  a.editor.on(({ origin }) => { if (origin !== 'remote') b.editor.merge(copy(a.editor.changes(b.editor.version))); });
  b.editor.on(({ origin }) => { if (origin !== 'remote') a.editor.merge(copy(b.editor.changes(a.editor.version))); });
  const one = a.seeOthers({ name: 'Ada', color: '#7c3aed' }, (sign) => { setTimeout(() => { two.receive(copy(sign)); }); }), two = b.seeOthers({ name: 'Bo', color: '#0f766e' }, (sign) => { setTimeout(() => { one.receive(copy(sign)); }); });
  a.onPlace = () => { b.goToPlace(copy(a.place)); };
  return [a, b];
}
export const told = copy;
