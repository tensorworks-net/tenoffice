// The sources of a document: citing one of them, and saying what they are.
import type { Person, Role, Source, SourceType } from '../../../word/model.ts';
import { addSource, changeSource, citationAt, citedIn, citeNew, insertCitation, peopleIn, peopleText, removeSource, sourceName, tagFor } from '../../../word/edit/sources.ts';
import { entryOf, setEntries } from '../../../core/entries.ts';
import type { Entries } from '../../kit/control.ts';
import { h, icon, onPress } from '../../kit/dom.ts';
import { formOf, openDialog, type Fields, type FormField } from '../../kit/form.ts';
import { edit, plus, trash } from '../../kit/icons/base.ts';
import type { WordUi } from '../ui.ts';
import { ASKED, KINDS, PEOPLE, type Asked } from './source-kinds.ts';

type Untagged = Omit<Source, 'tag'>;

const { compare } = new Intl.Collator();
const sourcesOf = ({ document: { bibliography } }: WordUi): readonly { readonly source: Source; readonly name: string }[] =>
  (bibliography?.sources ?? []).map((source) => ({ source, name: sourceName(source) })).sort((a, b) => compare(a.name, b.name));
const titleOf = ({ title, internetSiteTitle, tag }: Source): string => title || internetSiteTitle || tag;

export function citationEntries(ui: WordUi): Entries<WordUi> {
  const all = sourcesOf(ui);
  return [
    ...all.map(({ source, name }) => ({ label: titleOf(source), note: name, run: () => cite(ui, source.tag) })), all.length > 0 && '-',
    { label: 'New source', icon: plus, run: () => citeAnother(ui) }, all.length > 0 && { label: 'Edit sources', icon: edit, run: () => { sourcesDialog(ui); } },
  ];
}

async function cite(ui: WordUi, tag: string): Promise<void> {
  const facts = await ui.facts();
  ui.text((document, at) => insertCitation(document, at, [tag], facts));
}

async function citeAnother(ui: WordUi): Promise<void> {
  const source = await askSource(ui, undefined, 'Cite');
  if (!source) return;
  const facts = await ui.facts();
  ui.text((document, at) => citeNew(document, at, { ...source, tag: tagFor(document, source) }, facts));
}

// The source of the citation somebody is in, or the list of all if it cites several.
export async function editCited(ui: WordUi): Promise<void> {
  const [first, ...others] = citationAt(ui.document, ui.at)?.sources ?? [], source = first && sourcesOf(ui).find(({ source: { tag } }) => tag.toLowerCase() === first.tag.toLowerCase())?.source;
  if (source && !others.length) await change(ui, source);
  else sourcesDialog(ui);
}

export function sourcesDialog(ui: WordUi): void {
  const list = h('div', { style: { 'max-height': '50vh', overflow: 'auto' } });
  const show = (): void => {
    const all = sourcesOf(ui), cited = citedIn(ui.document);
    list.replaceChildren(...all.map(({ source, name }) => {
      const title = titleOf(source), isCited = cited.has(source.tag.toLowerCase());
      const open = h('button', { class: 'to-item', type: 'button', style: { flex: '1', 'min-width': '0' }, 'aria-label': `Edit ${title}` }, h('span', {}, title), h('kbd', {}, name));
      onPress(open, () => { dialog.close(); void change(ui, source).then(() => { sourcesDialog(ui); }); });
      const remove = h('button', { class: 'to-b', type: 'button', 'aria-label': `Remove ${title}`, title: isCited ? 'The document cites it' : 'Remove', disabled: isCited }, icon(trash, 16));
      onPress(remove, () => { ui.text((document, at) => removeSource(document, at, source.tag)); show(); });
      return h('div', { style: { display: 'flex', 'align-items': 'center' } }, open, remove);
    }), ...(all.length ? [] : [h('p', { style: { margin: '2px', opacity: '0.8' } }, 'No sources yet')]));
  };
  show();
  const add = h('button', { class: 'to-do', type: 'button' }, 'Add a source');
  onPress(add, () => { dialog.close(); void another(ui); });
  const dialog = openDialog(ui.kit, 'Sources', h('div', { style: { padding: '6px' } }, list, h('div', { class: 'to-actions', style: { 'margin-top': '10px' } }, add)), { width: 520 });
}

async function another(ui: WordUi): Promise<void> {
  const source = await askSource(ui, undefined, 'Add'), facts = await ui.facts();
  if (source) ui.text((document, at) => addSource(document, at, { ...source, tag: tagFor(document, source) }, facts));
  sourcesDialog(ui);
}

async function change(ui: WordUi, old: Source): Promise<void> {
  const source = await askSource(ui, old, 'Change'), facts = await ui.facts();
  if (source) ui.text((document, at) => changeSource(document, at, old.tag, source, facts));
}

// ---- the form ----

type Given = Readonly<Record<string, string | boolean | undefined>>;
const BY = 'by', GROUP = 'group';          // whose work it is, and whether that is one name of an organization

// Another kind of source is asked for other things. What was filled in already stays where both have it.
function askSource(ui: WordUi, old: Source | undefined, done: string): Promise<Untagged | undefined> {
  return new Promise((resolve) => {
    let source: Untagged | undefined, type: SourceType = old?.type ?? 'Book', given: Given = old ? saidOf(old) : { visited: dayOf(new Date()) };
    const holder = h('div', {}), show = (): HTMLElement => {
      const form = formOf(ui.kit, {
        fields: fieldsOf(type, given), done,
        check: (values) => ((values as Given)['title'] || (values as Given)[BY] ? undefined : 'It needs a title or an author'),
        changed: (values) => {
          given = { ...given, ...values as Given };
          if (given['type'] === type) return;
          type = given['type'] as SourceType;
          show().querySelector('select')?.focus();
        },
      }, (values) => {
        source = sourceFrom(type, values as Given, old);
        dialog.close();
      });
      holder.replaceChildren(form);
      return form;
    };
    show();
    const dialog = openDialog(ui.kit, old ? 'Source' : 'New source', holder, { width: 460, closed: () => { resolve(source); } });
    holder.querySelector<HTMLElement>('input:not([type=checkbox])')?.focus(); // most are books, and those of a kind come one after the other
  });
}

function fieldsOf(type: SourceType, given: Given): Fields {
  const { by, others = [], asks } = KINDS[type], text = (label: string, name: string, more: Partial<Extract<FormField, { kind: 'text' }>> = {}): FormField => ({ kind: 'text', label, value: String(entryOf(given, name) ?? ''), ...more });
  return {
    type: { kind: 'choice', label: 'Kind', value: type, options: Object.entries(KINDS).map(([kind, { label }]) => [kind, label] as const) },
    ...(by && { [BY]: text(PEOPLE[by]!, BY, { hint: 'Kramer, James; Chen, Ada' }), [GROUP]: { kind: 'check', label: 'An organization', value: given[GROUP] === true } as const }),
    ...Object.fromEntries(asks.map((name): [string, FormField] => {
      const [label, half] = ASKED[name]!;
      return [name, name === 'visited' ? { kind: 'date', label, value: String(entryOf(given, name) ?? ''), half: true } : text(label, name, half && { half })];
    })),
    ...Object.fromEntries(others.map((role) => [role, text(PEOPLE[role]!, role)])),
  };
}

const roleOf = (type: SourceType): Role => KINDS[type].by ?? 'author';

function saidOf(source: Source): Given {
  const { type, people = {}, month, day } = source, { others = [], asks } = KINDS[type], lead = people[roleOf(type)], visited = dateOf(source);
  return {
    type, [BY]: peopleText(lead), [GROUP]: typeof lead === 'string', when: [month, day].filter(Boolean).join(' '), visited: visited && dayOf(visited),
    ...Object.fromEntries(asks.filter((name) => name !== 'when' && name !== 'visited').map((name) => [name, source[name] ?? ''])), ...Object.fromEntries(others.map((role) => [role, peopleText(people[role])])),
  };
}

// What nobody was asked for stays as it was, unless it is a source of another kind now.
function sourceFrom(type: SourceType, given: Given, old: Source | undefined): Untagged {
  const { by, others = [], asks } = KINDS[type], { tag: _, people: formerPeople, ...former } = old?.type === type ? old : { tag: '', type, ...(old?.language && { language: old.language }) } as Source;
  const texts: Record<string, string | undefined> = {}, people: Partial<Record<Role, readonly Person[] | string>> = { ...formerPeople };
  const put = (role: Role, name: string, isGroup: boolean): void => {
    const text = String(entryOf(given, name) ?? '').trim();
    if (text === peopleText(people[role]) && isGroup === (typeof people[role] === 'string')) return; // with all that is known of them
    if (text) people[role] = isGroup ? text : peopleIn(text);
    else delete people[role];
  };
  if (by) put(by, BY, given[GROUP] === true);
  for (const role of others) put(role, role, false);
  for (const name of asks) setEntries(texts, partsOf(name, String(given[name] ?? '').trim()));
  const all = { ...former, ...texts, type, ...(Object.keys(people).length && { people }) };
  return Object.fromEntries(Object.entries(all).filter(([, value]) => value !== undefined && value !== '')) as unknown as Untagged;
}

function partsOf(name: Asked, text: string): Record<string, string | undefined> {
  if (name === 'when') return { month: undefined, day: undefined, ...monthAndDay(text) };
  if (name !== 'visited') return { [name]: text };
  const date = text ? new Date(`${text}T12:00`) : undefined;
  return { yearAccessed: date && String(date.getFullYear()), monthAccessed: date?.toLocaleString('en', { month: 'long' }), dayAccessed: date && String(date.getDate()) };
}

// 'March 5', '5 March', 'March', or '3/5'.
function monthAndDay(text: string): { readonly month?: string; readonly day?: string } {
  const word = /\p{L}[\p{L}.\s\u2013-]*/u.exec(text)?.[0].trim(), numbers = text.match(/\d+/g) ?? [];
  const [month, day] = word ? [word, numbers[0]] : numbers;
  return { ...(month && { month }), ...(day && { day }) };
}

const dayOf = (date: Date): string => [date.getFullYear(), date.getMonth() + 1, date.getDate()].map((number) => String(number).padStart(2, '0')).join('-');
function dateOf({ yearAccessed: year, monthAccessed: month, dayAccessed: day }: Source): Date | undefined {
  const date = year && month && day ? new Date(`${/^\d+$/.test(month) ? `${month}/${day}` : `${month} ${day}`}${/^\d+$/.test(month) ? '/' : ', '}${year}`) : undefined;
  return date && !Number.isNaN(date.getTime()) ? date : undefined;
}
