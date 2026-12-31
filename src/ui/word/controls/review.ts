// Comments, and changes that are tracked.
import { acceptRevisions, nextRevision, rejectRevisions, type RevisionAt, revisionsAt, revisionsIn } from '../../../word/edit/revisions.ts';
import { chooseOther } from '../../file/controls.ts';
import type { Control, Look } from '../../kit/control.ts';
import { comment } from '../../kit/icons/insert.ts';
import * as icons from '../../kit/icons/review.ts';
import type { Markup } from '../../../word/layout/inlines.ts';
import type { WordUi } from '../ui.ts';
import { off } from './text.ts';

const MARKUPS: readonly (readonly [Markup, string])[] = [['all', 'All changes'], ['simple', 'Only where they are'], ['final', 'As it will be'], ['original', 'As it was']];

// The change that somebody is at, or those in what is selected, and then on to the next.
function decide(ui: WordUi, how: 'accept' | 'reject', all = false): void {
  const command = how === 'accept' ? acceptRevisions : rejectRevisions;
  let which: readonly RevisionAt[] = all ? revisionsIn(ui.document) : revisionsAt(ui.document, ui.at);
  if (!which.length) {
    const next = nextRevision(ui.document, ui.at, 1);
    if (!next) { ui.kit.say('There are no tracked changes'); return; }
    ui.select(next);
    return;
  }
  ui.text((document, at) => command(document, at, which));
  which = [];
  const next = all ? undefined : nextRevision(ui.document, ui.at, 1);
  if (next) ui.select(next);
}

function go(ui: WordUi, direction: -1 | 1): void {
  const next = nextRevision(ui.document, ui.at, direction);
  if (next) ui.select(next);
  else ui.kit.say('There are no tracked changes');
}

const mayEdit = ({ isReadOnly }: WordUi): Look => (isReadOnly ? { off: true } : {});

export const WORD_REVIEW: readonly Control<WordUi>[] = [
  { id: 'comments', label: 'Comments', icon: comment, group: 'Review', words: 'notes remarks', look: (ui) => ({ on: ui.shell.hasSide('comments') }), run: async (ui) => { (await import('../sides/comments.ts')).showComments(ui); } },
  {
    id: 'track', label: 'Track changes', icon: icons.track, group: 'Review', keys: 'Mod+Shift+E', words: 'suggest record revisions', look: (ui) => ({ ...mayEdit(ui), on: ui.tracks }),
    run: async (ui) => { const { setSettings } = await import('../../../word/edit/properties.ts'); ui.input.run((document, selection) => setSettings(document, selection, { trackChanges: ui.tracks ? null : true })); },
  },
  { id: 'accept', label: 'Accept change', icon: icons.accept, group: 'Review', look: off, run: (ui) => decide(ui, 'accept') },
  { id: 'reject', label: 'Reject change', icon: icons.reject, group: 'Review', look: off, run: (ui) => decide(ui, 'reject') },
  { id: 'accept-all', label: 'Accept all changes', icon: icons.acceptAll, group: 'Review', look: mayEdit, run: (ui) => decide(ui, 'accept', true) },
  { id: 'reject-all', label: 'Reject all changes', icon: icons.reject, group: 'Review', look: mayEdit, run: (ui) => decide(ui, 'reject', true) },
  { id: 'next-change', label: 'Next change', icon: icons.next, group: 'Review', run: (ui) => go(ui, 1) },
  { id: 'previous-change', label: 'Previous change', icon: icons.previous, group: 'Review', run: (ui) => go(ui, -1) },
  {
    id: 'markup', label: 'Show changes', icon: icons.markup, kind: 'menu', group: 'Review', words: 'markup final original',
    entries: (ui) => MARKUPS.map(([markup, label]) => ({ label, on: (ui.view.options.markup ?? 'all') === markup, one: true, run: () => { ui.view.set({ markup }); } })),
  },
  {
    id: 'compare', label: 'Compare', icon: icons.compare, group: 'Review', picks: true, words: 'versions differences redline combine', look: mayEdit,
    run: async (ui) => {
      const other = await chooseOther(ui.kit, 'word');
      if (other) await (await import('../dialogs/compare.ts')).compareDialog(ui, other);
    },
  },
  {
    id: 'protect', label: 'Protection', icon: icons.protect, kind: 'menu', group: 'Review', words: 'restrict editing lock read only', look: mayEdit,
    entries(ui) {
      const { protection } = ui.document.settings, now = protection?.enforced ? protection.type : undefined;
      return ([[undefined, 'Everything can be changed'], ['comments', 'Only comments'], ['trackedChanges', 'Only tracked changes'], ['forms', 'Only forms'], ['readOnly', 'Nothing can be changed']] as const).map(([type, label]) => ({
        label, on: now === type, one: true,
        run: async () => { const { setSettings } = await import('../../../word/edit/properties.ts'); ui.editor.apply(setSettings(ui.document, ui.selection, { protection: type ? { type, enforced: true } : null }).ops); },
      }));
    },
  },
];
