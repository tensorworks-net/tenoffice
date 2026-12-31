// Citing sources, and the list of them.
import { entryOf } from '../../../core/entries.ts';
import type { Control, Look } from '../../kit/control.ts';
import { books, list } from '../../kit/icons/insert.ts';
import { quote } from '../../kit/icons/text.ts';
import type { WordUi } from '../ui.ts';
import { off } from './text.ts';

const sources = () => import('../../../word/edit/sources.ts');

const STYLES = ['APA', 'MLA', 'Chicago', 'IEEE'] as const;
// What such a list is called in the styles that say so.
const TITLES: Readonly<Record<string, string>> = { MLA: 'Works Cited', Chicago: 'Bibliography' };

const styleOf = ({ document: { bibliography } }: WordUi): string => { const style = bibliography?.style ?? 'APA'; return typeof style === 'object' ? style.name : style; };

export const WORD_CITATIONS: readonly Control<WordUi>[] = [
  { id: 'citation', label: 'Citation', icon: quote, kind: 'menu', group: 'References', words: 'cite source author book article', look: off, entries: async (ui) => (await import('../dialogs/sources.ts')).citationEntries(ui) },
  {
    id: 'citation-style', label: 'Citation style', icon: books, kind: 'menu', group: 'References', words: 'apa mla chicago ieee', look: off,
    entries: (ui) => STYLES.map((style) => ({
      label: style, one: true, on: style === styleOf(ui),
      run: async () => { const { setCitationStyle } = await sources(), facts = await ui.facts(); ui.text((document, at) => setCitationStyle(document, at, style, facts)); },
    })),
  },
  {
    id: 'bibliography', label: 'Bibliography', icon: list, group: 'References', words: 'references works cited sources list', look: (ui): Look => (ui.document.bibliography?.sources.length ? off(ui) : { off: true }),
    run: async (ui) => { const { insertBibliography } = await sources(), facts = await ui.facts(); ui.text((document, at) => insertBibliography(document, at, { title: entryOf(TITLES, styleOf(ui)) ?? 'References', facts })); },
  },
];
