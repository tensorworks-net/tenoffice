// Comparing two versions of a document: a third one with tracked changes that turn the first into the second. Tracked changes
// that the two already have count as accepted.
//
// What cannot be tracked is as in the second: styles, settings, the theme, content controls around paragraphs, widths of columns,
// that a section no longer has a header of its own. Bookmarks and comments are those of both.
import { equal } from '../../../core/equal.ts';
import { applyAll } from '../../../core/document/op.ts';
import { newId } from '../../../core/document/patch.ts';
import { omit, textsIn, select } from '../../../core/text/edit/index.ts';
import type { Revision } from '../../../core/text/properties.ts';
import { embeds, isParagraph, richText, type Embed, type RichText } from '../../../core/text/text.ts';
import { sectionOf, type BookmarkStart, type PageVariants, type SectionProps, type WordDocument } from '../../model.ts';
import { repair } from '../check.ts';
import { markerKey } from '../marks.ts';
import { acceptRevisions } from '../revisions.ts';
import { fitted } from './fit.ts';
import { changed, mergeTexts, type Merger } from './merge.ts';
import { Tokenizer } from './tokens.ts';

export interface CompareOptions {
  readonly by?: 'word' | 'letter';         // what a change in a text is told by. Default: words
  readonly formatting?: boolean;           // false: what only looks different is as in the second, and no change
}

export interface Comparison {
  readonly document: WordDocument;
  readonly untracked: readonly (keyof WordDocument)[]; // parts of the document that differ, or a style that both have, and are as in the second
}

export function compareDocuments(first: WordDocument, second: WordDocument, revision: Revision, { by = 'word', formatting = true }: CompareOptions = {}): Comparison {
  const a = settled(first), b = fitted(settled(second), a), headers: Record<string, RichText> = {}, kept = keptOf(a, b);
  const merger: Merger = { tokenizer: new Tokenizer(by === 'letter'), revision, formatting, mergeSections, isKept: (place) => kept.has(markerKey(place)!) };

  // The first's go under their own names, those that only the second has under others. A section that had none of its own had
  // those of the one before, or nothing.
  const inherited = withInherited(a);
  function mergeHeaders(ours: PageVariants | undefined, theirs: PageVariants | undefined): PageVariants | undefined {
    return theirs && Object.fromEntries(Object.entries(theirs).map(([variant, id]) => {
      const old = ours?.[variant as keyof PageVariants], text = ours ? mergeTexts(merger, a.headers[old ?? ''] ?? richText(), b.headers[id] ?? richText()) : b.headers[id]!;
      const free = [old, id].find((name) => name !== undefined && (headers[name] ? equal(headers[name], text) : name === old || !a.headers[name])) ?? newId('h', a.headers, b.headers, headers);
      headers[free] = text;
      return [variant, free];
    }));
  }
  function mergeSections(ours: SectionProps | undefined, now: SectionProps): SectionProps {
    const old = ours && inherited.get(ours), parts = { headers: mergeHeaders(old?.headers, now.headers), footers: mergeHeaders(old?.footers, now.footers) };
    return { ...(ours ? changed(merger, layoutOf(ours), layoutOf(now)) : layoutOf(now)), ...(parts.headers && { headers: parts.headers }), ...(parts.footers && { footers: parts.footers }) };
  }

  const body = mergeTexts(merger, a.body, b.body), section = mergeSections(a.section, b.section);
  const untracked = (['styles', 'defaults', 'theme', 'settings', 'background', 'backgroundFill', 'noteSeparators'] as const)
    .filter((part) => (part === 'styles' ? Object.entries(b.styles).some(([id, style]) => a.styles[id] && !equal(a.styles[id], style)) : !equal(a[part], b[part])));
  const document: WordDocument = {
    ...b, body, section, headers: { ...a.headers, ...headers }, styles: { ...a.styles, ...b.styles }, lists: { ...a.lists, ...b.lists }, listDefinitions: { ...a.listDefinitions, ...b.listDefinitions },
    media: { ...a.media, ...b.media }, comments: { ...a.comments, ...b.comments },
  };
  return { document: applyAll(document, repair(document)), untracked };
}

// The headers and footers that each section has, its own or those of the one before.
function withInherited(document: WordDocument): ReadonlyMap<SectionProps, Required<Pick<SectionProps, 'headers' | 'footers'>>> {
  let last: Required<Pick<SectionProps, 'headers' | 'footers'>> = { headers: {}, footers: {} };
  const sections = [...document.body.blocks.flatMap((block) => (isParagraph(block) ? (sectionOf(block.props) ?? []) : [])), document.section];
  return new Map(sections.map((section) => [section, (last = { headers: { ...last.headers, ...section.headers }, footers: { ...last.footers, ...section.footers } })]));
}

const layoutOf = (section: SectionProps): SectionProps => omit(section, 'headers', 'footers', 'formatChange');

function settled(document: WordDocument): WordDocument {
  const sound = applyAll(document, repair(document));
  return applyAll(sound, acceptRevisions(sound, select(['body'], 0)).ops);
}

// Bookmarks, comments and the like of the first that are not in the second as well: bookmarks by their names, others by their ids.
function keptOf(a: WordDocument, b: WordDocument): ReadonlySet<string> {
  const marks = (document: WordDocument): Embed[] => [...textsIn({ body: document.body, headers: document.headers })].flatMap(({ text }) => [...embeds(text)].map(({ embed }) => embed));
  const nameOf = (embed: Embed): string | undefined => (embed.type === 'bookmarkStart' ? `bookmark ${(embed as BookmarkStart).name.toLowerCase()}` : embed.type.startsWith('bookmark') ? undefined : markerKey(embed));
  const known = new Set(marks(b).map(nameOf));
  return new Set(marks(a).flatMap((embed) => { const name = nameOf(embed), key = markerKey(embed); return key === undefined || name === undefined || known.has(name) ? [] : [key]; }));
}
