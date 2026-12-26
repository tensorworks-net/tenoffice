// Changes what is known about a document besides what it says: its title, its author, and what others add. The commands are the
// same for texts, sheets and slides.
import type { Patch } from '../text/delta.ts';
import type { DocumentProperties, OfficeDocument } from './document.ts';
import type { Edit } from './op.ts';
import { setProps } from './patch.ts';

type Custom = NonNullable<DocumentProperties['custom']>;
export type PropertyChange = Patch<Omit<DocumentProperties, 'custom'>> & { readonly custom?: Patch<Custom> };

export const setProperties = <S>(document: Pick<OfficeDocument, 'properties'>, selection: S, { custom, ...change }: PropertyChange): Edit<S> => ({
  ops: [...setProps<DocumentProperties>(document, ['properties'], change), ...(custom ? setProps<Custom>(document, ['properties', 'custom'], custom) : [])], selection,
});

// When it was last saved, and by whom, for whoever is about to write it.
export function stampProperties<S>(document: Pick<OfficeDocument, 'properties'>, selection: S, author: string, now = new Date()): Edit<S> {
  const modified = `${now.toISOString().slice(0, 19)}Z`, { created, revision = 0 } = document.properties;
  return setProperties(document, selection, { modified, lastAuthor: author, revision: revision + 1, ...(!created && { created: modified }) });
}
