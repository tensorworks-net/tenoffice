// Links: where they lead, and going there.
import { isCaret } from '../../core/text/edit/selection.ts';
import { bookmarksIn, goToBookmark, linkAt, setLink } from '../../word/edit/marks.ts';
import type { Hyperlink } from '../../core/text/properties.ts';
import { ask } from '../kit/form.ts';
import type { WordUi } from './ui.ts';

const SAFE = /^(https?|mailto|tel|ftp):/i;

// What somebody types for an address, as one.
export const urlOf = (typed: string): string => {
  const text = typed.trim();
  return /^[a-z][a-z0-9+.-]*:/i.test(text) || text.startsWith('#') ? text : /^[^\s@/]+@[^\s@/]+\.[^\s@/]+$/.test(text) ? `mailto:${text}` : `https://${text}`;
};

export async function editLink(ui: WordUi): Promise<void> {
  const { document, at } = ui, there = linkAt(document, at), marks = bookmarksIn(document).filter(({ name }) => !name.startsWith('_')), to = there?.link.url ?? '';
  const given = await ask(ui.kit, 'Link', {
    fields: {
      url: { kind: 'text', label: 'Address', value: to, hint: 'example.com' },
      ...(isCaret(at) && !there && { text: { kind: 'text', label: 'Text', value: '' } as const }),
      ...(marks.length && { anchor: { kind: 'choice', label: 'Or a place in this document', value: there?.link.anchor ?? '', options: [['', 'None'], ...marks.map(({ name }) => [name, name] as const)] } as const }),
    },
    done: there ? 'Change' : 'Add link',
  }) as { readonly url: string; readonly text?: string; readonly anchor?: string } | undefined;
  if (!given) return;
  const { url, text, anchor } = given, link: Hyperlink | null = anchor ? { anchor } : url.trim() ? { url: urlOf(url) } : null;
  ui.text((now, here) => setLink(now, here, link, text?.trim() || (isCaret(here) && !there ? url.trim() || anchor : undefined)));
}

export const removeLink = (ui: WordUi): boolean => ui.text((document, at) => setLink(document, at, null));

export function follow(ui: WordUi): void {
  const link = linkAt(ui.document, ui.at)?.link;
  if (!link) return;
  const place = link.anchor === undefined ? undefined : goToBookmark(ui.document, link.anchor);
  if (place) ui.select(place);
  else if (link.url && SAFE.test(link.url)) window.open(link.url, '_blank', 'noopener,noreferrer');
}
