// Comparing two versions of a document: a third one with tracked changes that turn the first into the second. Tracked changes
// that the two already have count as accepted.
//
// What cannot be tracked is as in the second: styles, settings, the theme, content controls and unknown XML around
// paragraphs, widths of columns. Bookmarks and comments are those of both.
import { entryOf } from '../../../core/entries.ts';
import { equal } from '../../../core/equal.ts';
import { applyAll } from '../../../core/document/op.ts';
import { select, textsIn } from '../../../core/text/edit/index.ts';
import type { Revision } from '../../../core/text/properties.ts';
import { embeds, type Embed } from '../../../core/text/text.ts';
import type { BookmarkStart, WordDocument } from '../../model.ts';
import { repair } from '../check.ts';
import { markerKey, removeMarkers } from '../marks.ts';
import { acceptRevisions } from '../revisions.ts';
import { fitted } from './fit.ts';
import { changed, mergeAll, mergeTexts, type Merger } from './merge.ts';
import { Sections } from './sections.ts';
import { Tokenizer } from './tokens.ts';

export { compareInto, type IntoOptions } from './into.ts';

export interface CompareOptions {
  readonly by?: 'word' | 'letter';         // what a change in a text is told by. Default: words
  readonly formatting?: boolean;           // false: what only looks different is as in the second, and no change
}

export interface Comparison {
  readonly document: WordDocument;
  readonly untracked: readonly (keyof WordDocument)[]; // parts of the document that differ, or a style that both have, and are as in the second
}

export function compareDocuments(first: WordDocument, second: WordDocument, revision: Revision, { by = 'word', formatting = true }: CompareOptions = {}): Comparison {
  const old = settled(first), b = fitted(settled(second), old), a = without(old, b);
  const sections = new Sections(a, b, (a, b) => mergeTexts(merger, a, b), (a, b) => changed(merger, a, b));
  const merger: Merger = { tokenizer: new Tokenizer(by === 'letter'), revision, formatting, sections };
  const body = mergeAll(merger, a.body, b.body), section = sections.merge(a.section, b.section);
  const untracked = (['styles', 'defaults', 'theme', 'settings', 'background', 'backgroundFill', 'noteSeparators'] as const)
    .filter((part) => (part === 'styles' ? Object.entries(b.styles).some(([id, style]) => entryOf(a.styles, id) && !equal(entryOf(a.styles, id), style)) : !equal(a[part], b[part])));
  const document: WordDocument = {
    ...b, body, section, headers: { ...a.headers, ...sections.headers }, styles: { ...a.styles, ...b.styles }, lists: { ...a.lists, ...b.lists }, listDefinitions: { ...a.listDefinitions, ...b.listDefinitions },
    media: { ...a.media, ...b.media }, comments: { ...a.comments, ...b.comments },
  };
  return { document: applyAll(document, repair(document)), untracked };
}

function settled(document: WordDocument): WordDocument {
  const sound = applyAll(document, repair(document));
  return applyAll(sound, acceptRevisions(sound, select(['body'], 0)).ops);
}

// Without the bookmarks, comments and the like that the other has as well: bookmarks by their names, others by their ids.
function without(document: WordDocument, other: WordDocument): WordDocument {
  const marks = ({ body, headers }: WordDocument): Embed[] => [...textsIn({ body, headers })].flatMap(({ text }) => [...embeds(text)].map(({ embed }) => embed)).filter((embed) => markerKey(embed));
  const nameOf = (embed: Embed): string => (embed.type === 'bookmarkStart' ? `bookmark ${(embed as BookmarkStart).name.toLowerCase()}` : markerKey(embed)!);
  const known = new Set(marks(other).map(nameOf)), gone = new Set(marks(document).filter((embed) => embed.type !== 'bookmarkEnd' && known.has(nameOf(embed))).map(markerKey));
  return applyAll(document, removeMarkers(document, (embed) => gone.has(markerKey(embed))));
}
