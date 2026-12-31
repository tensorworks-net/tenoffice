// Letters to the people in a list (`../merge.ts`).
import { chooseOther } from '../../file/controls.ts';
import type { Control, Look } from '../../kit/control.ts';
import { close, eye, left, print, right } from '../../kit/icons/base.ts';
import * as icons from '../../kit/icons/mail.ts';
import type { WordUi } from '../ui.ts';
import { off } from './text.ts';

const load = () => import('../merge.ts');
const none: Look = { off: true };
const step = (id: string, label: string, icon: string, by: -1 | 1): Control<WordUi> => ({
  id, label, icon, group: 'Mail merge', look: ({ merging }) => (merging?.has(merging.at + by) ? {} : none), run: ({ merging }) => { merging!.go(merging!.at + by); },
});

export const WORD_MERGE: readonly Control<WordUi>[] = [
  {
    id: 'mail-merge', label: 'Mail merge', icon: icons.merge, group: 'Mail merge', picks: true, words: 'letters recipients labels addresses excel list', look: ({ shell }) => (shell.isReadOnly ? none : {}),
    run: async (ui) => {
      const list = await chooseOther(ui.kit, 'sheets');
      if (list) await (await load()).startMerge(ui, list);
    },
  },
  { id: 'merge-field', label: 'Merge field', icon: icons.field, kind: 'menu', group: 'Mail merge', words: 'column address block greeting', look: (ui) => (ui.merging ? off(ui) : none), entries: async (ui) => (await load()).fieldEntries(ui) },
  { id: 'merge-preview', label: 'Preview letters', icon: eye, group: 'Mail merge', look: ({ merging }) => (merging ? { on: merging.isShown } : none), run: ({ merging }) => { merging!.isShown = !merging!.isShown; } },
  step('merge-previous', 'Previous letter', left, -1),
  {
    id: 'merge-row', label: 'Recipient', kind: 'select', width: 104, listWidth: 240, exact: true, group: 'Mail merge', look: ({ merging }) => (merging ? { value: merging.said() } : none),
    options: ({ merging }) => merging?.options() ?? [], pick: ({ merging }, value) => { merging?.find(value); }, type: ({ merging }, text) => { merging?.find(text); },
  },
  step('merge-next', 'Next letter', right, 1),
  {
    id: 'merge-finish', label: 'Finish', icon: icons.finish, kind: 'menu', text: true, group: 'Mail merge', words: 'merge print pdf letters', look: ({ merging }) => (merging ? {} : none),
    entries: ({ merging }) => [
      { label: 'Print', icon: print, run: () => merging?.print() }, merging?.isShown && { label: 'Print this letter', icon: print, run: () => merging.print(true) }, '-',
      { heading: 'All in one file' }, { label: 'PDF', icon: icons.letter, note: '.pdf', run: () => merging?.giveOne('pdf') }, { label: 'Word', icon: icons.letter, note: '.docx', run: () => merging?.giveOne('docx') },
      { heading: 'A file for each' }, { label: 'PDF files', icon: icons.letters, note: '.zip', run: () => merging?.giveEach('pdf') }, { label: 'Word files', icon: icons.letters, note: '.zip', run: () => merging?.giveEach('docx') },
    ],
  },
  { id: 'merge-end', label: 'End mail merge', icon: close, group: 'Mail merge', look: ({ merging }) => (merging ? {} : none), run: ({ merging }) => { merging!.end(); } },
];
