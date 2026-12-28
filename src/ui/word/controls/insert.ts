// What is put into a Word document. The commands for it are loaded when somebody asks for one.
import type { Control, Look } from '../../kit/control.ts';
import * as icons from '../../kit/icons/insert.ts';
import * as text from '../../kit/icons/text.ts';
import { sizePicker } from '../../kit/size-picker.ts';
import { linkAt } from '../../../word/edit/marks.ts';
import type { WordUi } from '../ui.ts';
import { off } from './text.ts';

const objects = () => import('../../../word/edit/objects/index.ts'), fields = () => import('../../../word/edit/fields/index.ts'), pages = () => import('../../../word/edit/pages/index.ts');

const footnote = (kind: 'footnote' | 'endnote', label: string, keys: string): Control<WordUi> => ({
  id: kind, label, icon: icons.note, group: 'References', keys, words: 'note reference', look: off, run: async (ui) => { const { insertNote } = await import('../../../word/edit/notes.ts'); ui.text((document, at) => insertNote(document, at, kind)); },
});

const DATES: readonly (readonly [instruction: string, options: Intl.DateTimeFormatOptions])[] = [
  ['M/d/yyyy', { dateStyle: 'short' }], ['MMMM d, yyyy', { dateStyle: 'long' }], ['dddd, MMMM d, yyyy', { dateStyle: 'full' }], ['h:mm am/pm', { timeStyle: 'short' }],
];

export const WORD_INSERT: readonly Control<WordUi>[] = [
  {
    id: 'table', label: 'Table', icon: icons.table, kind: 'panel', group: 'Insert', words: 'grid rows columns cells', look: off,
    panel: (ui, close) => sizePicker(10, 8, (columns, rows) => {
      close();
      void import('../../../word/edit/tables/index.ts').then(({ insertTable }) => { ui.text((document, at) => insertTable(document, at, rows, columns)); });
    }),
  },
  {
    id: 'link', label: 'Link', icon: text.link, group: 'Insert', opens: true, keys: 'Mod+K', words: 'hyperlink url web address',
    look: (ui) => ({ ...off(ui), on: ui.takesText && linkAt(ui.document, ui.at) !== undefined }), run: async (ui) => { await (await import('../links.ts')).editLink(ui); },
  },
  { id: 'comment', label: 'Comment', icon: icons.commentAdd, group: 'Review', keys: 'Mod+Alt+M', words: 'note remark annotate', look: off, run: async (ui) => { (await import('../sides/comments.ts')).newComment(ui); } },
  { id: 'page-break', label: 'Page break', icon: icons.pageBreak, group: 'Insert', words: 'new page', look: off, run: async (ui) => { const { insertPageBreak } = await import('../../../word/edit/text.ts'); ui.text(insertPageBreak); } },
  { id: 'rule', label: 'Horizontal line', icon: icons.rule, group: 'Insert', words: 'rule divider separator', look: off, run: async (ui) => { (await import('./more.ts')).insertRule(ui); } },
  { id: 'symbol', label: 'Symbol', icon: text.omega, kind: 'panel', group: 'Insert', width: 330, words: 'special character sign emoji', look: off, panel: async (ui, close) => (await import('../../text/symbols.ts')).symbolPanel(ui.kit, (sign) => {
    close();
    void import('../../../word/edit/text.ts').then(({ typeText }) => { ui.text((document, at) => typeText(document, at, sign)); });
  }) },
  { id: 'equation', label: 'Equation', icon: text.formula, group: 'Insert', keys: 'Alt+=', typed: true, words: 'math formula', look: off, run: (ui) => ui.input.run(ui.input.newEquation) },
  {
    id: 'date', label: 'Date and time', icon: icons.calendar, kind: 'menu', group: 'Insert', words: 'today now', look: off,
    entries: () => DATES.map(([format, options]) => ({
      label: new Intl.DateTimeFormat(undefined, options).format(new Date()),
      run: async (ui: WordUi) => { const { insertField } = await fields(); ui.text((document, at) => insertField(document, at, `DATE \\@ "${format}"`, { facts: { now: new Date() } })); },
    })),
  },
  {
    id: 'page-number', label: 'Page number', icon: icons.hash, kind: 'menu', group: 'Insert', words: 'header footer', look: off,
    entries: () => [
      { label: 'At the bottom', icon: icons.footer, run: async (ui) => { await (await import('./more.ts')).numberPages(ui, 'footers'); } }, { label: 'At the top', icon: icons.header, run: async (ui) => { await (await import('./more.ts')).numberPages(ui, 'headers'); } },
      { label: 'Here', icon: icons.hash, run: async (ui) => { const { insertPageNumber } = await fields(); ui.text((document, at) => insertPageNumber(document, at)); } },
      { label: 'Page 1 of 9, here', icon: icons.hash, run: async (ui) => { const { insertPageNumber } = await fields(); ui.text((document, at) => insertPageNumber(document, at, 'Page # of ##')); } },
    ],
  },
  { id: 'header', label: 'Header', icon: icons.header, group: 'Insert', words: 'top of page', look: off, run: async (ui) => { await (await import('./more.ts')).goToHeader(ui, 'headers'); } },
  { id: 'footer', label: 'Footer', icon: icons.footer, group: 'Insert', words: 'bottom of page', look: off, run: async (ui) => { await (await import('./more.ts')).goToHeader(ui, 'footers'); } },
  footnote('footnote', 'Footnote', 'Mod+Alt+F'), footnote('endnote', 'Endnote', 'Mod+Alt+D'),
  { id: 'contents', label: 'Table of contents', icon: icons.list, group: 'References', words: 'toc headings', look: off, run: async (ui) => { const { insertContents } = await fields(), facts = await ui.facts(); ui.text((document, at) => insertContents(document, at, { facts })); } },
  { id: 'update-fields', label: 'Update fields', icon: icons.fieldCode, group: 'References', keys: 'F9', words: 'refresh contents table numbers', look: off, run: async (ui) => { const { refreshFields } = await fields(), facts = await ui.facts(); ui.text((document, at) => refreshFields(document, at, facts, 'document')); } },
  { id: 'caption', label: 'Caption', icon: icons.caption, group: 'References', words: 'figure table label', look: off, run: async (ui) => { await (await import('../dialogs/small.ts')).captionDialog(ui); } },
  { id: 'bookmark', label: 'Bookmark', icon: icons.bookmark, group: 'References', words: 'anchor name place', look: off, run: async (ui) => { await (await import('../dialogs/small.ts')).bookmarkDialog(ui); } },
  { id: 'cross-reference', label: 'Cross-reference', icon: text.link, group: 'References', words: 'refer to bookmark heading', look: off, run: async (ui) => { await (await import('../dialogs/small.ts')).referenceDialog(ui); } },
  { id: 'cover', label: 'Cover page', icon: icons.cover, group: 'Insert', words: 'title', look: (ui): Look => off(ui), run: async (ui) => { const { coverPage, hasCover, setCoverPage } = await pages(); ui.text((document, at) => setCoverPage(document, at, hasCover(document) ? null : coverPage(document))); } },
  { id: 'checkbox', label: 'Checkbox', icon: icons.checkbox, group: 'Insert', words: 'content control form tick', look: off, run: async (ui) => { const { insertControl } = await objects(); ui.text((document, at) => insertControl(document, at, { kind: 'checkbox' })); } },
];
