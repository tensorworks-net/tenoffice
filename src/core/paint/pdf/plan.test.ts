import { expect, test } from 'vitest';
import type { AccessNode } from '../../access/tree.ts';
import { random } from '../../edit/testing.ts';
import { toPdf } from '../pdf.ts';
import { type Item, type Page, rectPath, type Scene, solid, type Tag, type TextItem } from '../scene.ts';
import { readable } from './testing.ts';

const BLACK = solid([0, 0, 0, 1]), box = rectPath({ x: 10, y: 20, width: 30, height: 40 });
const page = (scene: Scene, access?: AccessNode): Page => ({ width: 100, height: 200, scene, ...(access && { access }) });
const read = (pages: readonly Page[]): string => readable(toPdf(pages));
const said = (text: string, more: Partial<TextItem> = {}): Item => ({ type: 'text', x: 5, y: 50, text, width: 5, font: { family: 'Arial', size: 10 }, fill: BLACK, ...more });

// The elements as a tree in brackets: 'Document(P, L(LI(Lbl, LBody(P))))'. In the file each comes after those that are in it.
function tree(all: string): string {
  const done: string[] = [];
  for (const [, role, more, kids] of all.matchAll(/<<\/Type \/StructElem\/S \/(\w+)\/P \d+ 0 R(.*)\/K \[(.*)\]>>/g)) {
    const inside = done.splice(done.length - (kids!.replace(/<<.*?>>/g, '').match(/\d+ 0 R/g)?.length ?? 0));
    done.push(role! + more! + (inside.length ? `(${inside.join(', ')})` : ''));
  }
  return done.join();
}
const shows = (role: Tag['role'], id: string, items: Scene, more: Partial<Tag> = {}): Item => ({ type: 'group', tag: { role, id, ...more }, items });
const told = (...children: AccessNode[]): AccessNode => ({ role: 'page', children });
const paragraph = (tag: string, more: Partial<AccessNode> = {}): AccessNode => ({ role: 'paragraph', tag, children: [{ role: 'text', text: 'x' }], ...more });

test('a page that says what is on it is tagged by that: in the order of reading, and without what is not shown', () => {
  const access = told({ role: 'header', children: [paragraph('h')] }, { role: 'heading', level: 8, tag: 'a' }, { role: 'group', children: [paragraph('b'), paragraph('empty'), paragraph('twice'), paragraph('twice')] });
  const scene = [shows('Artifact', 'h', [said('page 1')]), shows('P', 'twice', [said('1')]), shows('P', 'b', [said('b')]), said('nobody knows'), shows('P', 'a', [said('a')]), shows('P', 'twice', [said('2')])];
  expect(tree(read([page(scene, access)]))).toBe('Document(H6, P, P, P, P)');
});

const label: Item = { type: 'group', items: [said('•')], tag: { role: 'Lbl' } };
test('what goes on in the next column is still the same', () => {
  const scene = [shows('P', 'a', [said('one')]), shows('P', 'a', [said('two')], { continued: true }), shows('P', 'b', [said('three')])];
  expect(tree(read([page(scene, told(paragraph('a'), paragraph('a', { continued: true }), paragraph('b')))]))).toBe('Document(P, P)');
});

test('lists have items with a bullet and a body, and go on on the next page', () => {
  const item = (...children: AccessNode[]): AccessNode => ({ role: 'item', children }), list = (...children: AccessNode[]): AccessNode => ({ role: 'list', children });
  const point = (id: string, continued = false): Item => shows('P', id, [...continued ? [] : [label], said('text')], { continued });
  const pages = [
    page(['a', 'b', 'c'].map((id) => point(id)), told(list(item(paragraph('a')), item(paragraph('b'), list(item(paragraph('c'))))))),
    page([point('c', true), point('d'), point('e')], told(list(item(list(item(paragraph('c', { continued: true })), item(paragraph('d')))), item(paragraph('e'))))),
    page([point('g')], told({ ...list(item(paragraph('g'))), continued: true })),
    page([point('f')], told(list(item(paragraph('f'))))),
  ];
  const plain = 'LI(Lbl, LBody(P))';
  expect(tree(read(pages))).toBe(`Document(L(${plain}, LI(Lbl, LBody(P, L(${plain}, ${plain}))), ${plain}, ${plain}), L(${plain}))`);
  expect(tree(read([page([shows('H1', 'a', [label, said('text')])])]))).toBe('Document(H1)');
});

test('a table has all cells of the rows that are shown, and what it is about', () => {
  const cell = (tag: string, more: Partial<AccessNode> = {}): AccessNode => ({ role: 'cell', tag, ...more }), row = (tag: string, ...children: AccessNode[]): AccessNode => ({ role: 'row', tag, children });
  const table = (...children: AccessNode[]): AccessNode => ({ role: 'table', tag: 't', name: 'Sales', children }), head = row('r0', cell('00'), cell('01', { role: 'columnHeader', columns: 2 }));
  const pages = [
    page([shows('Table', 't', [shows('TR', 'r0', [shows('TH', '01', [said('x')])])])], told(table(head, row('r1', cell('10'))))),
    page([shows('Table', 't', [shows('Artifact', 'r0', [said('x')]), shows('TR', 'r2', [shows('TD', '21', [said('x')])])], { continued: true })], told({ ...table(head, row('r2', cell('20', { role: 'rowHeader' }), cell('21'))), continued: true })),
  ];
  expect(tree(read(pages))).toBe('Document(Table/A <</O /Table/Summary (Sales)>>(TR(TD, TH/A <</O /Table/Scope /Column/ColSpan 2>>), TR(TH/A <</O /Table/Scope /Row>>, TD)))');
});

test('a cell that reaches down to the next page is in its own row only, also when it is empty', () => {
  const cell = (row: number, column: number): AccessNode => ({ role: 'cell', tag: `${row}${column}`, row, column }), row = (row: number, ...children: AccessNode[]): AccessNode => ({ role: 'row', tag: `r${row}`, row, children });
  const line = (row: number): Scene => [shows('Table', 't', [shows('TR', `r${row}`, [shows('TD', `${row}1`, [said('x')])])], { continued: row > 0 })];
  const pages = [page(line(0), told({ role: 'table', tag: 't', children: [row(0, cell(0, 0), cell(0, 1))] })), page(line(1), told({ role: 'table', tag: 't', continued: true, children: [row(1, cell(0, 0), cell(1, 1))] }))];
  expect(tree(read(pages))).toBe('Document(Table(TR(TD, TD), TR(TD)))');
});

test('notes have a name of their own, and a page with nothing to say is passed over', () => {
  const note = (tag: string): AccessNode => ({ role: 'note', tag, children: [paragraph(`${tag}p`)] }), shown = (tag: string): Item => shows('Note', tag, [shows('P', `${tag}p`, [said('x')])]);
  const all = read([page([shown('a'), shown('b')], told(note('a'), note('b'))), page([{ type: 'path', path: box, fill: BLACK }], told())]);
  expect(tree(all)).toBe('Document(Note/ID (note000001)(P), Note/ID (note000002)(P))');
  expect(all).toMatch(/\/IDTree <<\/Names \[\(note000001\) \d+ 0 R \(note000002\) \d+ 0 R\]>>/);
  expect(all.match(/\/Artifact BMC/g)).toHaveLength(1);
});

test('pictures are called what their author says, or else what can be made of what they show', () => {
  const figure = (id: string, alt?: string): Item => shows('Figure', id, [{ type: 'path', path: box, fill: BLACK }], alt === undefined ? {} : { alt });
  const access = told({ role: 'picture', tag: 'photo', name: 'Picture' }, { role: 'picture', tag: 'chart', name: 'Chart: A', description: 'from 1 to 2' }, { role: 'picture', tag: 'own', name: 'Mine', description: 'from 1 to 2' }, { role: 'group', tag: 'diagram', name: 'Diagram: B', children: [] });
  expect(tree(read([page([said('x'), figure('photo'), figure('chart'), figure('own', 'Mine'), figure('diagram')], access)]))).toBe('Document(P, Figure, Figure/Alt (Chart: A. from 1 to 2), Figure/Alt (Mine), Figure/Alt (Diagram: B))');
});

test('whatever is told and shown, all that is marked is in the structure once', () => {
  const ROLES = ['group', 'list', 'item', 'paragraph', 'heading', 'table', 'row', 'cell', 'columnHeader', 'note', 'picture', 'header'] as const, TAGS = ['P', 'Table', 'TR', 'TD', 'Note', 'Figure', 'Lbl', 'Artifact'] as const;
  for (let seed = 1; seed <= 300; seed++) {
    const dice = random(seed), some = <T>(most: number, make: () => T): T[] => Array.from({ length: dice(most + 1) }, make), name = (): string => 'abcdef'[dice(6)]!;
    const node = (deep: number): AccessNode => ({ role: ROLES[dice(ROLES.length)]!, ...(dice(4) && { tag: name() }), ...(!dice(3) && { continued: true }), row: dice(3), children: deep > 4 ? [] : some(4, () => node(deep + 1)) });
    const item = (deep: number): Item => (deep > 4 || !dice(3) ? said('x') : { type: 'group', items: some(4, () => item(deep + 1)), ...(dice(4) && { tag: { role: TAGS[dice(TAGS.length)]!, ...(dice(4) && { id: name() }), ...(!dice(3) && { continued: true }) } }) });
    const all = read(some(4, () => page(some(4, () => item(0)), dice(4) ? told(...some(4, () => node(0))) : undefined)));
    const parents = /\/Nums \[.*?\]>>/.exec(all)?.[0].match(/\d+ 0 R/g) ?? [], marks = all.match(/\/MCID \d+>> BDC/g)?.length ?? 0;
    expect(all, `seed ${seed}`).not.toContain('undefined');
    expect(parents, `seed ${seed}`).toHaveLength(marks);
    expect(all.match(/\/Type \/MCR/g)?.length ?? 0, `seed ${seed}`).toBe(marks);
  }
});
