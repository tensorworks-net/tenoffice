import { expect, test } from 'vitest';
import { applyAll, get, type Op } from '../document/op.ts';
import { toDelta, type DeltaItem } from '../text/delta.ts';
import { isRichText, paragraph, plainText, richText, type RichText } from '../text/text.ts';
import { Editor } from './editor.ts';
import { Replica } from './replica.ts';
import { random, randomOp, START } from './testing.ts';
import { compare, markUp, rangesBetween, remember, type Difference, type Moment } from './versions.ts';

const RUNS = Number(process.env['FUZZ'] ?? 40), FIRST = Number(process.env['SEED'] ?? 1);
const start = { body: richText([paragraph('one two three'), paragraph('four')]), title: 'x', list: [{ name: 'a' }, { name: 'b' }, { name: 'c' }] };
type Doc = typeof start;
const OWNER = 9;
const open = (client: number, changes: Editor<Doc>[] = []) =>
  new Editor<Doc>(start, { client, mayUndo: (who) => who === OWNER, changes: changes.flatMap((editor) => editor.changes()) });
const write = (at: number, ...items: DeltaItem[]): Op => ({ path: ['body'], delta: at ? [{ retain: at }, ...items] : items });
const meet = (...all: Editor<Doc>[]): void => {
  for (const to of all) for (const from of all) to.merge(from.changes(to.version));
};

test('a moment is kept every so often, and always if it has a name', () => {
  let moments: Moment[] = [];
  for (let minute = 0; minute <= 25; minute++) moments = remember(moments, { time: minute * 60_000, version: { 1: minute + 1 } });
  expect(moments.map(({ time }) => time / 60_000)).toEqual([0, 10, 20, 25]);
  moments = remember(moments, { time: 26 * 60_000, version: { 1: 30 }, name: 'Sent' });
  moments = remember(moments, { time: 27 * 60_000, version: { 1: 30 } }); // nothing has happened
  moments = remember(moments, { time: 28 * 60_000, version: { 1: 31 } });
  expect(moments.map(({ time, name }) => name ?? time / 60_000)).toEqual([0, 10, 20, 'Sent', 28]);
});

test('what was written, deleted, formatted, set and moved, and by whom', () => {
  const ann = open(1), bob = open(2);
  ann.apply(write(0, { insert: 'Zero ' }));
  meet(ann, bob);
  const { version } = ann;
  ann.apply(write(5, { delete: 4 }));
  ann.apply({ path: ['title'], set: 'y' });
  bob.apply(write(9, { insert: 'and ' }, { retain: 3, props: { bold: true } }));
  bob.apply({ path: ['list'], move: 0, count: 1, to: 2 });
  meet(ann, bob);
  const differences = compare(ann.at(version), ann.at());
  expect(plainText(ann.document.body)).toBe('Zero and two three\nfour');
  expect(differences.map((one) => ('content' in one && isRichText(one.content) ? { ...one, content: plainText(one.content) } : one))).toEqual([
    { kind: 'removed', path: ['body'], by: 1, at: 5, count: 4, content: 'one ' },
    { kind: 'added', path: ['body'], by: 2, at: 5, count: 4 },
    { kind: 'formatted', path: ['body'], by: 2, at: 9, count: 3, before: { props: { bold: null }, paragraph: {} } },
    { kind: 'moved', path: ['list'], by: 2, at: 2, count: 1 },
    { kind: 'changed', path: ['title'], by: 1, before: 'x' },
  ]);
});

test('a stretch of text that was moved is told as that, by whoever saw to it that it is there', () => {
  const ann = open(1), bob = open(2);
  bob.apply({ path: ['body'], move: 4, count: 4, to: 0 });
  meet(ann, bob);
  const { version } = ann;
  ann.apply({ path: ['body'], move: 14, count: 5, to: 0 });
  ann.apply(write(2, { insert: 'x' }));
  meet(ann, bob);
  expect(plainText(bob.document.body)).toBe('foxur\ntwo one three');
  expect(compare(bob.at(version), bob.at())).toEqual([
    { kind: 'moved', path: ['body'], by: 1, at: 0, count: 2 }, { kind: 'added', path: ['body'], by: 1, at: 2, count: 1 }, { kind: 'moved', path: ['body'], by: 1, at: 3, count: 3 },
  ]);
  bob.undo();
  ann.undo();
  ann.undo();
  meet(ann, bob);
  expect(plainText(bob.document.body)).toBe('one two three\nfour');
  expect(compare(bob.at(version), bob.at())).toEqual([{ kind: 'moved', path: ['body'], by: 2, at: 4, count: 4 }]);
});

test('what is undone is as if it had not been, and who undid something from before is the one who changed it', () => {
  const ann = open(1), judge = open(OWNER);
  ann.apply(write(0, { insert: 'A' }));
  ann.apply(write(1, { insert: 'B' }));
  meet(ann, judge);
  const { version } = ann;
  ann.apply(write(2, { insert: 'C' }));
  ann.undo();
  meet(ann, judge);
  judge.revert([[1, 1, 1]]);
  meet(ann, judge);
  expect(compare(ann.at(version), ann.at())).toMatchObject([{ kind: 'removed', by: OWNER, at: 0, count: 1 }]);
  judge.undo();
  expect(compare(judge.at(version), judge.at())).toEqual([]);
});

test('letters come back into a text to be seen, and `look` says how', () => {
  const ann = open(1), { version } = ann;
  ann.apply(write(4, { delete: 4 }, { insert: '2 ' }));
  ann.apply(write(0, { retain: 3, props: { bold: true } }));
  const differences = compare(ann.at(version), ann.at());
  const look = ({ kind }: Difference) => ({ added: { underline: 'single' }, removed: { strike: true } })[kind as 'added'];
  expect(applyAll(ann.document, markUp(ann.document, differences, look)).body.blocks[0]).toMatchObject({ content: [
    { text: 'one', props: { bold: true } }, { text: ' ', props: {} }, { text: 'two ', props: { strike: true } },
    { text: '2 ', props: { underline: 'single' } }, { text: 'three', props: {} },
  ] });
});

test('the version of yesterday can be put back, and that undone', () => {
  const ann = open(1), judge = open(OWNER);
  ann.apply(write(0, { insert: 'good ' }));
  meet(ann, judge);
  const { version, document } = judge;
  ann.apply(write(0, { delete: 9 }));
  ann.undo();
  ann.apply(write(3, { insert: 'bad' }));
  ann.apply({ path: ['list'], at: 0, remove: 2, insert: [] });
  meet(ann, judge);
  const spoiled = judge.document;
  judge.revert(rangesBetween(version, judge.version));
  meet(ann, judge);
  expect([ann.document, judge.document]).toEqual([document, document]);
  judge.undo();
  meet(ann, judge);
  expect([ann.document, judge.document]).toEqual([spoiled, spoiled]);
  judge.redo();
  expect(judge.document).toEqual(document);
});

test('everything of one person can be taken back, with what others did left as it is', () => {
  const ann = open(1), bob = open(2), judge = open(OWNER);
  ann.apply(write(3, { insert: ' and' }));
  meet(ann, bob);
  bob.apply(write(0, { insert: 'junk ' }, { delete: 3 }));
  bob.apply({ path: ['title'], set: 'junk' });
  bob.undo();
  bob.redo();
  meet(ann, bob, judge);
  ann.apply(write(5, { insert: '+' }));
  meet(ann, bob, judge);
  expect(plainText(judge.document.body)).toBe('junk + and two three\nfour');
  judge.revert(rangesBetween({}, judge.version, 2));
  expect(judge.document).toMatchObject({ title: 'x' });
  expect(plainText(judge.document.body)).toBe('+one and two three\nfour');
  // One who may not do that is told so, and others would not take it.
  expect(() => bob.revert([[1, 1, 1]])).toThrow('It undoes what 1 has done');
  const forger = new Editor<Doc>(start, { client: 3, mayUndo: () => true, changes: ann.changes() });
  forger.revert([[1, 1, 1]]);
  expect(ann.merge(forger.changes(ann.version)).map(({ reason }) => reason)).toEqual(['It undoes what 1 has done']);
});

test('nobody is safe from that by undoing what they undid, over and over', () => {
  const bob = new Replica(start, { client: 2 }), rules = { mayUndo: (who: number) => who === OWNER };
  let { changes: [change] } = bob.commit([write(0, { insert: 'junk' })]);
  const nest = (): void => { for (;;) ({ changes: [change] } = bob.toggle([[2, change!.seq, 1]], true)); };
  expect(nest).toThrow('It undoes too much undoing');
  const judge = new Replica(start, { client: OWNER, ...rules });
  judge.merge(bob.changes());
  judge.toggle(rangesBetween({}, judge.version, 2), true);
  expect(judge.document).toEqual(start);
});

test('all of it can be taken back, if there is an epoch too', () => {
  const ann = new Editor<Doc>(start, { client: 1, epoch: 5 });
  ann.apply(write(0, { insert: 'A' }));
  ann.revert(rangesBetween({}, ann.version));
  expect(ann.document).toEqual(start);
});

test('files stay when what they came with is taken back, for others may use them', () => {
  const book = { media: {} as Record<string, unknown>, list: [] as unknown[] };
  const ann = new Editor(book, { client: 1 });
  ann.apply({ path: ['list'], at: 0, remove: 0, insert: ['a'] });
  ann.apply([{ path: ['media', 'x.png'], set: { data: 'x' } }, { path: ['list'], at: 1, remove: 0, insert: ['x.png'] }]);
  ann.revert(rangesBetween({}, ann.version));
  expect(ann.document).toEqual({ media: { 'x.png': { data: 'x' } }, list: [] });
});

// Everything back to how it was, by what is said about it. What was moved cannot be put back by that.
function back(document: unknown, differences: readonly Difference[]): Op[] {
  const at = new Map<string, Difference[]>();
  for (const one of differences) at.set(JSON.stringify(one.path), [...(at.get(JSON.stringify(one.path)) ?? []), one]);
  return [...at.values()].sort(([a], [b]) => b!.path.length - a!.path.length).flatMap((all): Op[] => {
    const { path } = all[0]!, before = all.flatMap((one): Op[] => (
      one.kind === 'formatted' ? [{ path, delta: [{ retain: one.at }, { retain: one.count, ...one.before }] }]
        : one.kind === 'changed' ? [{ path, set: one.before }] : []));
    const rest = all.flatMap((one) => (one.kind === 'added' || one.kind === 'removed' ? [one] : [])).reverse();
    return [...before, ...rest.map((one): Op => {
      const isText = isRichText(get(document, path)), content = one.kind === 'removed' ? one.content : undefined;
      if (!isText) return { path, at: one.at, remove: one.kind === 'added' ? one.count : 0, insert: (content ?? []) as unknown[] };
      return { path, delta: [{ retain: one.at }, ...(content ? toDelta(content as RichText) : [{ delete: one.count }])] };
    })];
  });
}
// A list that nobody has put anything in is there or not.
const plain = (value: unknown): unknown => JSON.parse(JSON.stringify(value, (key, inner: unknown) => (key === 'items' && Array.isArray(inner) && !inner.length ? undefined : inner)));

test(`${RUNS} random histories: every version is there again, can be put back, and what has changed since leads back to it`, () => {
  for (let seed = FIRST; seed < FIRST + RUNS; seed++) {
    const dice = random(seed), people = [1, 2, OWNER].map((client) => new Replica<object>(START, { client, mayUndo: (who) => who >= OWNER }));
    const [me] = people as [Replica<object>], versions = [{ version: me.version, document: me.document }];
    for (let step = 0; step < 40; step++) {
      const who = people[dice(3)]!, action = dice(10), known = Object.keys(who.version).map(Number);
      if (action < 5) {
        const op = randomOp(who.document, dice);
        if (!('move' in op)) who.commit([op]);
      } else if (action < 7 && who.version[who.client]) {
        const whose = who.client === OWNER ? known[dice(known.length)]! : who.client, seq = 1 + dice(who.version[whose]!);
        who.toggle([[whose, seq, 1 + dice(Math.min(3, who.version[whose]! - seq + 1))]], dice(3) > 0);
      } else who.merge(people[dice(3)]!.changes(who.version));
      if (!dice(4)) versions.push({ version: me.version, document: me.document });
    }
    for (const [i, { version, document }] of versions.entries()) {
      const where = `seed ${seed}, version ${i}`, then = me.at(version), differences = compare(then, me);
      expect(then.document, where).toEqual(document);
      expect(plain(applyAll(me.document, back(me.document, differences))), `${where}: ${JSON.stringify(differences)}`).toEqual(plain(document));
      const judge = new Replica<object>(START, { client: 77, mayUndo: (who) => who >= OWNER });
      judge.merge(me.changes());
      judge.toggle(rangesBetween(version, judge.version), true);
      expect(judge.document, `${where}, put back`).toEqual(document);
    }
  }
}, 2_000 * RUNS);
