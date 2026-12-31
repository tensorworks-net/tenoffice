import { expect, test } from 'vitest';
import { applyAll, chain, get } from '../../core/document/op.ts';
import { select, type TextEdit, type TextSelection } from '../../core/text/edit/index.ts';
import { embedded, paragraph, richText, run, type Embed, type Inline, type Paragraph } from '../../core/text/text.ts';
import { sectionOf, type Table, type WordDocument } from '../model.ts';
import { validate } from './check.ts';
import { insertControl } from './controls.ts';
import { setCoverPage } from './cover.ts';
import { unlinkFields } from './fields.ts';
import { formatParagraphs, formatText } from './format.ts';
import { acceptRevisions, nextRevision, rejectRevisions, revisionsAt, revisionsIn } from './revisions.ts';
import { insertSectionBreak, sectionsOf, setColumns, setOrientation } from './sections.ts';
import { sort } from './sort.ts';
import { deleteColumns, deleteRows, insertColumns, insertRows, moveRows } from './tables/rows.ts';
import { deleteTable, insertTable, tableToText, textToTable } from './tables/insert.ts';
import { mergeCells } from './tables/merge.ts';
import { resizeColumn, setColumnWidth } from './tables/look.ts';
import { at, document, done, shown, table, tableIn } from './testing.ts';
import { backspace, deleteForward, deleteSelection, enter, typeText } from './text.ts';
import { revisionBy, tracked } from './track.ts';

const ann = { author: 'Ann', date: '2024-01-01T00:00:00Z' }, bob = { author: 'Bob', date: '2024-01-02T00:00:00Z' };
const track = (document: WordDocument, selection: TextSelection, edit: TextEdit, who = ann) => done(document, tracked(document, selection, edit, who));

// What has been deleted in braces, what is new in brackets with a plus.
const marked = (value: WordDocument): string => value.body.blocks.map((block) => {
  const { content, mark = {} } = block as Paragraph;
  return [...content.map((inline) => ({ said: inline.text ?? `<${inline.embed!.type}>`, props: inline.props })), { said: '¶', props: mark }]
    .map(({ said, props }) => (props.deleted ? `{${said}}` : props.inserted ? `(${said})` : said === '¶' ? '' : said)).join('');
}).join('\n');

// Recorded, it is the same as not once it is accepted, and nothing once it is rejected.
function check(document: WordDocument, selection: TextSelection, edit: TextEdit): WordDocument {
  const { document: after } = track(document, selection, edit);
  expect(applyAll(after, acceptRevisions(after, selection).ops).body).toEqual(applyAll(document, edit.ops).body);
  expect(applyAll(after, rejectRevisions(after, selection).ops).body).toEqual(document.body);
  return after;
}

test('a field around something that stays goes with both its halves', () => {
  const who = { inserted: ann }, half = (type: string): Embed => ({ type, ...(type === 'fieldStart' && { instruction: 'QUOTE' }) } as Embed);
  const start = document([paragraph([run('a '), { ...embedded(half('fieldStart')), props: who }, run('b')]), paragraph([run('c'), { ...embedded(half('fieldEnd')), props: who }])]), all = at(start, '|a');
  expect(shown(applyAll(start, rejectRevisions(start, all).ops))).toBe('a b\nc');
  expect(shown(applyAll(start, acceptRevisions(start, all).ops))).toBe('a <fieldStart>b\nc<fieldEnd>');
});

test('typing over a selection', () => {
  const start = document('a bc d'), selection = at(start, 'a [bc]');
  expect(marked(check(start, selection, typeText(start, selection, 'x')))).toBe('a {bc}(x) d');
});

test('what one has put in oneself is just gone, that of others is not', () => {
  const start = document('ab'), typed = track(start, at(start, 'a|b'), typeText(start, at(start, 'a|b'), 'xyz'));
  const own = track(typed.document, typed.selection, backspace(typed.document, typed.selection));
  expect([marked(own.document), own.selection.focus.offset]).toEqual(['a(xy)b', 3]);
  const other = track(typed.document, typed.selection, backspace(typed.document, typed.selection), bob).document;
  expect((other.body.blocks[0] as Paragraph).content.map(({ text, props }) => [text, props.inserted?.author, props.deleted?.author])).toEqual([['a', undefined, undefined], ['xy', 'Ann', undefined], ['z', 'Ann', 'Bob'], ['b', undefined, undefined]]);
});

test('Backspace leaves the caret before what it deleted, Delete after it', () => {
  const start = document('abc'), back = track(start, at(start, 'ab|c'), backspace(start, at(start, 'ab|c')));
  expect([marked(back.document), back.selection.focus.offset]).toEqual(['a{b}c', 1]);
  const more = track(back.document, back.selection, backspace(back.document, back.selection));
  expect([marked(more.document), more.selection.focus.offset]).toEqual(['{ab}c', 0]);
  const forward = track(start, at(start, 'a|bc'), deleteForward(start, at(start, 'a|bc')));
  expect([marked(forward.document), forward.selection.focus.offset]).toEqual(['a{b}c', 2]);
});

test('joining and splitting paragraphs', () => {
  const start = document([paragraph('ab', { style: 'Heading1' }), paragraph('cd'), paragraph('ef')]);
  expect(marked(check(start, at(start, '|cd'), backspace(start, at(start, '|cd'))))).toBe('ab{¶}\ncd\nef');
  expect(marked(check(start, at(start, 'a[b', 'e]f'), deleteSelection(start, at(start, 'a[b', 'e]f'))))).toBe('a{b}{¶}\n{cd}{¶}\n{e}f');
  expect(marked(check(start, at(start, 'a|b'), enter(start, at(start, 'a|b'))))).toBe('a(¶)\nb\ncd\nef');
  expect(marked(check(start, at(start, 'ab|'), enter(start, at(start, 'ab|'))))).toBe('ab\n(¶)\ncd\nef');
});

test('formatting knows what it was, and forgets when it is that again', () => {
  const start = document([paragraph([run('ab', { italic: true })], { align: 'end' })]), selection = at(start, 'a[b]');
  const bold = check(start, selection, formatText(start, selection, { bold: true }));
  expect((bold.body.blocks[0] as Paragraph).content[1]!.props.formatChange).toEqual({ ...ann, before: { italic: true } });
  expect(track(bold, selection, formatText(bold, selection, { bold: null })).document.body).toEqual(start.body);
  const centered = check(start, selection, formatParagraphs(start, selection, { align: 'center' }));
  expect((centered.body.blocks[0] as Paragraph).props).toEqual({ align: 'center', formatChange: { ...ann, before: { align: 'end' } } });
});

test('fields and notes go with the text', () => {
  const start = document([paragraph([run('a'), embedded({ type: 'fieldStart', instruction: 'PAGE' } as never), run('1'), embedded({ type: 'fieldEnd' }), run('b')])]);
  expect(marked(check(start, at(start, '[a', 'b]'), deleteSelection(start, at(start, '[a', 'b]'))))).toBe('{a}{<fieldStart>}{1}{<fieldEnd>}{b}');
});

test('rows and columns', () => {
  const start = document([table([['a', 'b'], ['c', 'd'], ['e', 'f']])]), on = at(start, 'c|');
  expect(tableIn(check(start, on, insertRows(start, on))).rows.map(({ props }) => !!props.inserted)).toEqual([false, false, true, false]);
  expect(tableIn(check(start, on, deleteRows(start, on))).rows.map(({ props }) => !!props.deleted)).toEqual([false, true, false]);
  expect(tableIn(check(start, on, insertColumns(start, on))).rows[0]!.cells.map(({ props }) => !!props.inserted)).toEqual([false, true, false]);
  expect(tableIn(check(start, on, deleteColumns(start, on))).columns).toHaveLength(2);
  expect(shown(check(start, on, moveRows(start, on, 0)))).toBe('[c|d / a|b / c|d / e|f]\n');
  check(start, on, moveRows(start, on, 3));
  check(start, on, deleteTable(start, on));
});

test('a tracked column resize remembers the grid before the first drag and restores any preferred cell widths', () => {
  const start = document([table([[{ text: 'a', props: { width: 100 } }, 'b'], ['c', 'd']])]), on = at(start, 'c|');
  const first = check(start, on, resizeColumn(start, on, ['body', 0], 0, 25));
  expect(tableIn(first)).toMatchObject({ columns: [125, 75], previousColumns: [100, 100] });
  const next = track(first, on, setColumnWidth(first, on, 80)).document;
  expect(revisionsIn(next).filter(({ of }) => of === 'table')).toMatchObject([{ revision: ann }]);
  expect(tableIn(next)).toMatchObject({ columns: [80, 75], previousColumns: [100, 100] });
  expect(done(next, rejectRevisions(next, on)).document.body).toEqual(start.body);
});

test('an old grid without table property changes is reviewable and restored after a column goes', () => {
  const current = { ...table([['a', { text: 'b', props: { inserted: ann } }, 'c']]), previousColumns: [50, 150] };
  const start = document([current]), on = at(start, 'a|');
  expect(revisionsIn(start).map(({ of }) => of)).toEqual(['table', 'cell']);
  const rejected = done(start, rejectRevisions(start, on)).document;
  expect(tableIn(rejected)).toEqual(table([['a', 'c']], {}, [50, 150]));
  const accepted = applyAll(start, acceptRevisions(start, on).ops);
  expect(tableIn(accepted)).toEqual(table([['a', 'b', 'c']]));
});

test('rejecting neighboring cells, rows and columns removes each run together and follows the caret', () => {
  const added = { props: { inserted: ann } }, row = { cells: ['a', 'b', 'c', 'd', 'e'], ...added };
  const start = document([table([row, row, ['f', added, added, added, 'g'], row, row])]), on = at(start, 'g|');
  const edit = rejectRevisions(start, on), after = done(start, edit).document;
  expect(edit.ops).toHaveLength(4);
  expect(tableIn(after)).toEqual(table([['f', 'g']]));
  expect(edit.selection).toEqual(at(after, 'g|'));
});

test('restoring the continuation of a merged cell also checks for a missing beginning', () => {
  const cell = { text: 'a', props: { formatChange: { ...ann, before: { merge: 'continue' as const } } } };
  const start = document([table([[cell], ['b']])]), on = at(start, 'b|');
  expect(tableIn(done(start, rejectRevisions(start, on)).document)).toEqual(table([['a'], ['b']]));
});

test('a merged cell begins in the first row that is left when its beginning goes', () => {
  const start = document([table([
    { cells: [{ text: 'a', props: { merge: 'start' } }, 'b'], props: { inserted: ann } }, [{ props: { merge: 'continue' } }, 'c'], [{ props: { merge: 'continue' } }, 'd'],
  ])]);
  const after = applyAll(start, rejectRevisions(start, at(start, '|b')).ops);
  expect([shown(after), validate(after)]).toEqual(['[|c / ^|d]\n', []]);
});

test('a merged cell that is no longer below its beginning begins there', () => {
  const start = document([table([
    [{ text: 'a', props: { deleted: ann } }, { text: 'b', props: { merge: 'start' } }], ['c', { props: { merge: 'continue' } }],
  ])]);
  const after = applyAll(start, acceptRevisions(start, at(start, '|b')).ops);
  expect([shown(after), validate(after)]).toEqual(['[b / c|]\n', []]);
});

test('markers between paragraphs go where they are meant, beside what stays', () => {
  const start = document('a\nb'), selection = select(['body'], 0, 4), edit = insertControl(start, selection, { kind: 'richText' }), { document: after } = track(start, selection, edit);
  expect(shown(after)).toBe(shown(applyAll(start, edit.ops)));
});

test('of a control of which only one end has been accepted, both stay', () => {
  const start = document([paragraph([run('a'), embedded({ type: 'controlStart', kind: 'text' } as Embed, { inserted: ann }), run('b', { inserted: ann }), embedded({ type: 'controlEnd' }), run('c')])]);
  const after = track(start, select(['body'], 1, 4), deleteSelection(start, select(['body'], 1, 4))).document;
  expect([shown(after), validate(after)]).toEqual(['a<controlStart><controlEnd>c', []]);
  expect(shown(applyAll(after, acceptRevisions(after, select(['body'], 0, 0)).ops))).toBe('ac');
});

test('a mark of one\'s own stays while text of others needs it', () => {
  const start = document([paragraph([run('note')], {}, { inserted: ann }), table([['a']]), paragraph('b')]);
  const after = track(start, select(['body'], 0, 6), deleteSelection(start, select(['body'], 0, 6))).document;
  expect([shown(after), validate(after)]).toEqual(['note\n[a]\nb', []]);
  expect(shown(applyAll(after, acceptRevisions(after, select(['body'], 0, 0)).ops))).toBe('b');
});

test('sorted paragraphs leave none behind at the end', () => {
  for (const text of ['c\nd\na', 'd\nb\nc', 'c\n\na']) {
    const start = document(text), selection = select(['body'], 0, text.length);
    check(start, selection, sort(start, selection, [{}]));
  }
});

test('cells that are merged are not recorded', () => {
  const start = document([table([['a', 'b']])]), selection = at(start, '[a', 'b]'), edit = mergeCells(start, selection);
  expect(track(start, selection, edit).document).toEqual(done(start, edit).document);
});

test('a table in place of all that a paragraph held goes before what is still there', () => {
  const start = document('x\nabc\ny'), selection = at(start, '[abc]'), edit = insertTable(start, selection, 1, 1), { document: after, selection: inside } = track(start, selection, edit);
  expect(validate(after)).toEqual([]);
  expect(shown(after)).toBe('x\n[]\nabc\ny');
  expect(inside.focus.path).toEqual(['body', 2, 'rows', 0, 'cells', 0, 'content']);
  const typed = typeText(after, { anchor: { path: ['body'], offset: 3 }, focus: { path: ['body'], offset: 6 } }, 'z');
  expect(shown(applyAll(after, typed.ops))).toBe('x\n[]\nz\ny');
  expect(shown(applyAll(after, acceptRevisions(after, inside).ops))).toBe(shown(applyAll(start, edit.ops)));
  expect(applyAll(after, rejectRevisions(after, inside).ops).body).toEqual(start.body);
});

test('text that is turned into a table and back is not recorded', () => {
  const start = document('a\tb\nc'), selection = at(start, '[a\tb]'), edit = textToTable(start, selection), after = track(start, selection, edit);
  expect([shown(after.document), revisionsIn(after.document)]).toEqual(['[a|b]\nc', []]);
  expect(shown(track(after.document, after.selection, tableToText(after.document, after.selection)).document)).toBe('a\tb\nc');
});

test('sections', () => {
  const start = document('ab\ncd'), on = at(start, 'a|b');
  const wide = track(start, on, setOrientation(start, on, true)).document;
  expect(wide.section.formatChange?.before.width).toBe(start.section.width);
  expect(applyAll(wide, rejectRevisions(wide, on).ops).section).toEqual(start.section);
  check(start, at(start, 'c|d'), insertSectionBreak(start, at(start, 'c|d')));
  const two = done(start, insertSectionBreak(start, at(start, '|cd'))).document, first = track(two, at(two, 'a|b'), setOrientation(two, at(two, 'a|b'), true)).document;
  expect(sectionOf((first.body.blocks[0] as Paragraph).props)).toMatchObject({ landscape: true, formatChange: { ...ann, before: { width: 612 } } });
  expect(applyAll(first, rejectRevisions(first, on).ops).body).toEqual(two.body);
});

test('one after the other, each in what the ones before came to', () => {
  const start = document('one two three');
  let state = { document: start, selection: at(start, 'one[ two]') };
  for (const edit of [deleteSelection, (d: WordDocument, s: TextSelection) => typeText(d, s, '!'), (d: WordDocument, s: TextSelection) => typeText(d, s, '?')]) state = track(state.document, state.selection, edit(state.document, state.selection));
  expect(applyAll(state.document, acceptRevisions(state.document, state.selection).ops).body).toEqual(document('one!? three').body);
});

test('only some of them: by author, or in the selection', () => {
  const start = document('abcd'), one = track(start, at(start, '[a]b'), deleteSelection(start, at(start, '[a]b'))).document;
  const two = track(one, at(one, 'c[d]'), deleteSelection(one, at(one, 'c[d]')), bob).document, all = revisionsIn(two), on = at(two, '|a');
  expect(all.map(({ kind, from, to, revision }) => [kind, from, to, revision.author])).toEqual([['deleted', 0, 1, 'Ann'], ['deleted', 3, 4, 'Bob']]);
  expect(marked(applyAll(two, acceptRevisions(two, on, all.filter(({ revision }) => revision.author === 'Bob')).ops))).toBe('{a}bc');
  expect(marked(applyAll(two, rejectRevisions(two, on, revisionsAt(two, on)).ops))).toBe('abc{d}');
});

test('from one to the next', () => {
  const start = document([paragraph([run('ab'), run('cd', { deleted: ann }), run('ef')]), table([{ cells: ['x', 'y'], props: { inserted: ann } }]), paragraph([run('gh', { inserted: ann })])]);
  const first = nextRevision(start, at(start, '|ab'), 1)!, second = nextRevision(start, first, 1)!, third = nextRevision(start, second, 1)!;
  expect([first.anchor.offset, first.focus.offset]).toEqual([2, 4]);
  expect(get(start, second.anchor.path.slice(0, 2)) as Table).toMatchObject({ type: 'table' });
  expect([third.anchor, nextRevision(start, third, 1)]).toEqual([{ path: ['body'], offset: 8 }, undefined]);
  expect([nextRevision(start, third, -1), nextRevision(start, second, -1)]).toEqual([second, first]);
});

test('moved text: the markers around it go when it is settled', () => {
  const start = document([paragraph([
    embedded({ type: 'moveFromStart', id: '1' } as never), run('a', { movedFrom: ann }), embedded({ type: 'moveFromEnd', id: '1' } as never), run('b'),
    embedded({ type: 'moveToStart', id: '2' } as never), run('a', { movedTo: ann }), embedded({ type: 'moveToEnd', id: '2' } as never),
  ])]), on = at(start, 'b|');
  expect(shown(applyAll(start, acceptRevisions(start, on).ops))).toBe('ba');
  expect(shown(applyAll(start, rejectRevisions(start, on).ops))).toBe('ab');
});

test('what is typed within a minute is one change', () => {
  const [one, other] = ['2024-01-01T00:00:05Z', '2024-01-01T00:00:55Z'].map((time) => revisionBy('A', new Date(time)));
  expect(one).toEqual(other);
  expect(one).toMatchObject({ author: 'A', utc: '2024-01-01T00:00:00Z' });
});

test('a control around paragraphs of one\'s own goes with them', () => {
  const start = document('text'), here = at(start, '|text'), cover = track(start, here, setCoverPage(start, here, [paragraph('Cover')])).document;
  expect(shown(cover)).toContain('Cover');
  expect(track(cover, here, setCoverPage(cover, here, null)).text).toBe('text');
});

test('rows that are sorted by several moves', () => {
  const start = document([table([['e'], ['a'], ['f'], ['dx'], ['b']])]), here = select(['body', 0, 'rows', 0, 'cells', 0, 'content'], 0);
  check(start, here, sort(start, here, [{ descending: false }]));
});

test('a merged cell that begins in a row that goes stays as it is until that is accepted', () => {
  const start = document([table([[{ text: 'a', props: { merge: 'start' } }, 'b'], [{ props: { merge: 'continue' } }, 'c'], [{ props: { merge: 'continue' } }, 'd']])]);
  const after = check(start, at(start, '|b'), deleteRows(start, at(start, '|b')));
  expect(tableIn(after).rows.map(({ cells }) => cells[0]!.props.merge)).toEqual(['start', 'continue', 'continue']);
});

test('the end of a section between two paragraphs gets a paragraph of its own, for that can be rejected', () => {
  const start = document('one\ntwo\nthree'), here = at(start, 't|wo'), columns = setColumns(start, at(start, '[two]'), { count: 2, gap: 10 }), after = track(start, here, columns).document;
  expect(shown(applyAll(after, acceptRevisions(after, here).ops))).toBe('one\n\ntwo\n\nthree');
  expect(sectionsOf(after).map(({ props }) => props.columns?.count ?? 1)).toEqual([1, 2, 1]);
  expect(applyAll(after, rejectRevisions(after, here).ops)).toEqual(start);
});

test('headers stay where nothing goes but what the same edit has put in', () => {
  const section = { ...document('').section, footers: { even: 'f' } }, start = document([paragraph('one two', { section }), paragraph('three')], { headers: { f: richText('foot') } }), here = at(start, 'one| two');
  const edit = chain(start, here, (document, selection) => typeText(document, selection, 'long enough to reach the end'), (document, { focus }) => deleteSelection(document, select(['body'], 4, focus.offset)));
  expect(track(start, here, edit).document.section).toEqual(start.section);
});

test('the box of an old form, which shows nothing, is deleted and comes back as text does', () => {
  const box = (): Inline[] => [embedded({ type: 'fieldStart', instruction: 'FORMCHECKBOX' } as Embed), embedded({ type: 'fieldEnd' })];
  const alone = document([paragraph(box()), paragraph('end')]), inCells = document([table([[{ blocks: [paragraph(box())] }, 'b']]), paragraph('end')]);
  for (const [start, selection] of [[alone, select(['body'], 0, 2)], [inCells, select(['body', 0, 'rows', 0, 'cells', 0, 'content'], 0, 2)]] as const) expect(shown(check(start, selection, deleteSelection(start, selection)))).toBe(shown(start));
  // To make it text only takes its ends away.
  const shows = document([paragraph([embedded({ type: 'fieldStart', instruction: 'PAGE' } as Embed), run('3'), embedded({ type: 'fieldEnd' })])]), all = select(['body'], 0, 3);
  expect(shown(track(shows, all, unlinkFields(shows, all)).document)).toBe('3');
});

test('a cover page that is all there is, replaced', () => {
  const start = document('text'), here = select(['body'], 0), first = done(start, setCoverPage(start, here, [paragraph('First')])).document;
  const cover = { ...first, body: { blocks: first.body.blocks.slice(0, -1) } }, both = track(cover, here, setCoverPage(cover, here, [paragraph('Second')])).document;
  expect(validate(both)).toEqual([]);
  expect(shown(applyAll(both, acceptRevisions(both, here).ops))).toBe(shown(done(cover, setCoverPage(cover, here, [paragraph('Second')])).document));
});
