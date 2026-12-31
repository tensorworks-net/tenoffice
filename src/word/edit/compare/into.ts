// A comparison put into the document that somebody has open, as one edit that can be undone: what is the same in both stays the
// very text it was, with the carets of others in it. What the document is besides its text, such as who wrote it, whether it is
// protected, and the parts of its file, stays its own.
import type { Op, Path } from '../../../core/document/op.ts';
import { entryOf } from '../../../core/entries.ts';
import { equal } from '../../../core/equal.ts';
import { toDelta, type DeltaItem } from '../../../core/text/delta.ts';
import { align, mapSelection, type TextEdit, type TextSelection } from '../../../core/text/edit/index.ts';
import type { Revision } from '../../../core/text/properties.ts';
import { blockLength, type Block, type RichText } from '../../../core/text/text.ts';
import type { Settings, WordDocument } from '../../model.ts';
import { compareDocuments, type CompareOptions, type Comparison } from './index.ts';

export interface IntoOptions extends CompareOptions {
  readonly is?: 'older' | 'newer';         // which of the two the document is. Default: older, so that to accept all is to take over the other one
}

export function compareInto(document: WordDocument, selection: TextSelection, other: WordDocument, revision: Revision, { is = 'older', ...options }: IntoOptions = {}): { readonly edit: TextEdit } & Pick<Comparison, 'untracked'> {
  const { document: both, untracked } = is === 'older' ? compareDocuments(document, other, revision, options) : compareDocuments(other, document, revision, options);
  const { protection, trackChanges } = document.settings, { protection: _, trackChanges: __, ...rest } = both.settings;
  const settings: Settings = { ...rest, ...(protection && { protection }), ...(trackChanges !== undefined && { trackChanges }) };
  const ops = turned(document, { ...both, settings });
  return { edit: { ops, selection: mapSelection(selection, ops, document), untracked: true }, untracked };
}

const NAMED = ['media', 'styles', 'listDefinitions', 'lists', 'headers', 'comments', 'fonts'] as const; // the others are there before what is said of them
const WHOLE = ['defaults', 'theme', 'settings', 'background', 'backgroundFill', 'noteSeparators', 'bibliography', 'section'] as const;

function turned(from: WordDocument, to: WordDocument): Op[] {
  const named = NAMED.flatMap((part): Op[] => {
    const own = from[part] as Readonly<Record<string, unknown>> | undefined, wanted = Object.entries(to[part] ?? {});
    if (!own) return wanted.length ? [{ path: [part], set: to[part] }] : [];
    return wanted.flatMap(([id, value]) => (equal(entryOf(own, id), value) ? [] : [{ path: [part, id], set: value }]));
  });
  return [...named, ...WHOLE.flatMap((part): Op[] => (equal(from[part], to[part]) ? [] : [{ path: [part], set: to[part] }])), ...turnedText(['body'], from.body, to.body)];
}

// Paragraph by paragraph, and table by table.
function turnedText(path: Path, { blocks: from }: RichText, { blocks: to }: RichText): Op[] {
  const numbers = new Map<string, number>(), numbered = (blocks: readonly Block[]): number[] => blocks.map((block) => {
    const said = JSON.stringify(block), known = numbers.get(said);
    if (known === undefined) numbers.set(said, numbers.size);
    return known ?? numbers.size - 1;
  });
  const found = align(numbered(from), numbered(to)), delta: DeltaItem[] = [];
  let next = 0, kept = 0, gone = 0;
  const change = (until: number): void => {
    if (next === until && !gone) return;
    if (kept) delta.push({ retain: kept });
    if (gone) delta.push({ delete: gone });
    if (next < until) delta.push(...toDelta({ blocks: to.slice(next, until) }));
    kept = gone = 0;
  };
  for (const [i, block] of from.entries()) {
    const at = found[i]!;
    if (at < 0) { gone += blockLength(block); continue; }
    change(at);
    kept += blockLength(block);
    next = at + 1;
  }
  change(to.length);
  return delta.length ? [{ path, delta }] : [];
}
