// Questions that take one or two answers.
import { isCaret } from '../../../core/text/edit/selection.ts';
import { insertCaption, insertReference, insertReferenceTo, type ReferenceTo } from '../../../word/edit/fields.ts';
import { addBookmark, bookmarksIn, isBookmarkName } from '../../../word/edit/marks.ts';
import { outlineOf } from '../../../word/edit/outline.ts';
import { statisticsOf } from '../../../word/edit/statistics.ts';
import { select } from '../../../core/text/edit/selection.ts';
import { h } from '../../kit/dom.ts';
import { ask, openDialog } from '../../kit/form.ts';
import type { WordUi } from '../ui.ts';

export async function captionDialog(ui: WordUi): Promise<void> {
  const given = await ask(ui.kit, 'Caption', { fields: {
    label: { kind: 'choice', label: 'Of a', value: ui.cells ? 'Table' : 'Figure', options: [['Figure', 'Figure'], ['Table', 'Table'], ['Equation', 'Equation']], half: true }, where: { kind: 'choice', label: 'Place', value: ui.cells ? 'above' : 'below', options: [['below', 'Below'], ['above', 'Above']], half: true },
    text: { kind: 'text', label: 'Text' },
  }, done: 'Add' });
  if (given) ui.text((document, at) => insertCaption(document, at, given.label, given.text && `: ${given.text}`, given.where as 'below'));
}

export async function bookmarkDialog(ui: WordUi): Promise<void> {
  const given = await ask(ui.kit, 'Bookmark', { fields: { name: { kind: 'text', label: 'Name' } }, done: 'Add', check: ({ name }) => (isBookmarkName(name) ? undefined : 'A name begins with a letter and has only letters, digits and _') });
  if (given) ui.text((document, at) => addBookmark(document, at, given.name));
}

export async function referenceDialog(ui: WordUi): Promise<void> {
  const { document } = ui, headings = outlineOf(document), marks = bookmarksIn(document).filter(({ name }) => !name.startsWith('_'));
  if (!headings.length && !marks.length) { ui.kit.say('There are no headings or bookmarks to refer to'); return; }
  const given = await ask(ui.kit, 'Cross-reference', { fields: {
    to: { kind: 'choice', label: 'To', options: [...headings.map(({ text, label }, i) => [`h${i}`, `${label} ${text}`.trim()] as const), ...marks.map(({ name }) => [`b${name}`, name] as const)] },
    what: { kind: 'choice', label: 'Show', value: 'text', options: [['text', 'Its text'], ['page', 'Its page'], ['number', 'Its number'], ['position', 'Above or below']] },
  }, done: 'Add' });
  if (!given) return;
  const facts = await ui.facts(), what = given.what as ReferenceTo, name = given.to.slice(1), heading = headings[Number(name)];
  if (given.to.startsWith('b')) ui.text((now, at) => insertReference(now, at, name, what, facts));
  else if (heading) ui.text((now, at) => insertReferenceTo(now, at, select(['body'], heading.from, heading.from + heading.text.length), what, facts));
}

export async function countDialog(ui: WordUi): Promise<void> {
  const { document, at } = ui, isPart = ui.takesText && !isCaret(at), count = statisticsOf(document, isPart ? { selection: at } : {});
  const row = (label: string, value: number): Node => h('div', { style: { display: 'flex', 'justify-content': 'space-between', padding: '5px 6px' } }, h('span', {}, label), h('b', { style: { 'font-variant-numeric': 'tabular-nums', 'font-weight': '600' } }, value.toLocaleString()));
  openDialog(ui.kit, isPart ? 'Selected text' : 'Word count', h('div', {}, row('Pages', ui.view.pages.shown.layout.count), row('Words', count.words), row('Characters', count.withSpaces), row('Characters without spaces', count.characters), row('Paragraphs', count.paragraphs), row('Tables', count.tables), row('Pictures and objects', count.objects)), { width: 300 });
}
