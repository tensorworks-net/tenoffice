// The document and another version of it: what is different between the two, as tracked changes in this one or in a file of its own.
import { applyAll } from '../../../core/document/op.ts';
import { select } from '../../../core/text/edit/selection.ts';
import { compareInto, type Comparison } from '../../../word/edit/compare/index.ts';
import { hasRevisions, nextRevision, revisionsIn } from '../../../word/edit/revisions.ts';
import { revisionBy } from '../../../word/edit/track.ts';
import type { WordDocument } from '../../../word/model.ts';
import type { OtherFile } from '../../file/open.ts';
import { giveDocument, nameOf } from '../../file/save.ts';
import { ask, type FormField } from '../../kit/form.ts';
import type { WordUi } from '../ui.ts';

const LONG = 1500;                         // paragraphs, for which it takes so long that something should be said
const PARTS: Readonly<Partial<Record<Comparison['untracked'][number], string>>> = {
  styles: 'styles', defaults: 'styles', theme: 'theme', settings: 'settings', background: 'page color', backgroundFill: 'page color', noteSeparators: 'lines above notes',
};

export async function compareDialog(ui: WordUi, { name, document: other }: OtherFile<'word'>): Promise<void> {
  const { document } = ui, isOld = (other.properties?.modified ?? '9') < (document.properties?.modified ?? '');
  const hasOwn = hasRevisions(document);   // they would count as accepted, which nobody has asked for in this document
  const given = await ask(ui.kit, 'Compare', { fields: {
    newer: { kind: 'choice', label: 'The newer version', value: isOld ? 'this' : 'other', options: [['other', name], ['this', 'This document']] },
    by: { kind: 'choice', label: 'Mark', value: 'word', options: [['word', 'Whole words'], ['letter', 'Single letters']], half: true },
    ...(!hasOwn && { into: { kind: 'choice', label: 'In', value: 'this', options: [['this', 'This document'], ['file', 'A new file']], half: true } satisfies FormField }),
    formatting: { kind: 'check', label: 'Changes in formatting', value: true },
  }, done: hasOwn ? 'Download' : 'Compare', width: 380 }) as { readonly newer: string; readonly by: string; readonly into?: string; readonly formatting: boolean } | undefined;
  if (!given) return;
  if (Math.max(document.body.blocks.length, other.body.blocks.length) > LONG) {
    ui.kit.say('One moment\u2026');
    await new Promise((seen) => { requestAnimationFrame(() => { setTimeout(seen); }); });
  }

  const revision = revisionBy(ui.author), how = { is: given.newer === 'this' ? 'newer' : 'older', by: given.by as 'word', formatting: given.formatting } as const;
  const { edit, untracked } = compareInto(document, ui.at, other, revision, how), both = applyAll(document, edit.ops);
  if (!hasRevisions(both)) { ui.kit.say(untracked.length ? `Nothing is different but the ${partsOf(untracked)}` : 'There are no differences'); return; }
  if (given.into !== 'this') { await giveDocument(ui, both, 'docx', `${nameOf(document, ui.options.fileName)} compared`); return; }

  // It is worked out again if others have changed the document since the question was asked.
  if (!ui.input.run((now) => (now === document ? edit : compareInto(now, ui.at, other, revision, how).edit))) return;
  ui.review();
  if (/^(?:final|original)$/.test(ui.view.options.markup ?? 'all')) ui.view.set({ markup: 'all' });
  const first = nextRevision(ui.document, select(['body'], 0), 1), { length } = revisionsIn(ui.document);
  if (first) ui.select(first);
  ui.kit.say(length === 1 ? '1 change' : `${length.toLocaleString()} changes`);
}

const partsOf = (untracked: readonly (keyof WordDocument)[]): string =>
  new Intl.ListFormat('en').format(new Set(untracked.flatMap((part) => PARTS[part as keyof typeof PARTS] ?? [])));
