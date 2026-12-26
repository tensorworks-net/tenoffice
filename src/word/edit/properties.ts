// What is known about a document besides what it says, its settings, and its page color.
import type { Op } from '../../core/document/op.ts';
import { setProps } from '../../core/document/patch.ts';
import type { DocumentProperties } from '../../core/document/document.ts';
import type { Color } from '../../core/color.ts';
import type { Patch } from '../../core/text/delta.ts';
import type { Settings, WordDocument } from '../model.ts';
import { withoutBackgrounds } from './sections.ts';

type Custom = NonNullable<DocumentProperties['custom']>;

export const setProperties = (document: WordDocument, { custom, ...change }: Patch<Omit<DocumentProperties, 'custom'>> & { readonly custom?: Patch<Custom> }): Op[] => [
  ...setProps<DocumentProperties>(document, ['properties'], change), ...(custom ? setProps<Custom>(document, ['properties', 'custom'], custom) : []),
];
export const setSettings = (document: WordDocument, change: Patch<Settings>): Op[] => setProps<Settings>(document, ['settings'], change);
// Of all pages, those too that had a background of their own.
export const setPageColor = (document: WordDocument, color: Color | null): Op[] =>
  [...setProps<WordDocument>(document, [], { background: color, backgroundFill: null }), ...setSettings(document, { showBackground: color ? true : null }), ...withoutBackgrounds(document)];

// When it was last saved, and by whom, for whoever is about to write it.
export const stampProperties = (document: WordDocument, author: string, now = new Date()): Op[] => {
  const modified = `${now.toISOString().slice(0, 19)}Z`, { created, revision = 0 } = document.properties;
  return setProperties(document, { modified, lastAuthor: author, revision: revision + 1, ...(!created && { created: modified }) });
};
