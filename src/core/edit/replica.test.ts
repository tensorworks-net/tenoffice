import { describe, expect, test } from 'vitest';
import type { Op } from '../document/op.ts';
import { applyAll } from '../document/op.ts';
import type { Delta } from '../text/delta.ts';
import { embedded, paragraph, plainText, richText, run, type RichText } from '../text/text.ts';
import type { Change } from './change.ts';
import { Replica } from './replica.ts';

interface Doc {
  readonly title?: string;
  readonly slides: readonly { readonly name: string; readonly shapes?: readonly string[] }[];
  readonly body: RichText;
}
const START: Doc = { title: 'old', slides: [{ name: 'a' }, { name: 'b' }, { name: 'c' }], body: richText('one\ntwo') };

const people = (document: Doc = START, count = 2) => Array.from({ length: count }, (_, i) => new Replica(document, i + 1));
function sync(...replicas: Replica<Doc>[]): Doc {
  for (const from of replicas) for (const to of replicas) if (from !== to) to.merge(JSON.parse(JSON.stringify(from.changes(to.version))));
  for (const replica of replicas) expect(replica.document).toEqual(replicas[0]!.document);
  return replicas[0]!.document;
}
const body = (...delta: Delta): Op => ({ path: ['body'], delta });
const text = (document: Doc) => plainText(document.body);

describe('one person', () => {
  test('operations do what they say', () => {
    const [me] = people();
    const ops: Op[] = [
      { path: ['title'], set: 'new' },
      { path: ['slides'], at: 1, remove: 1, insert: [{ name: 'x' }, { name: 'y' }] },
      { path: ['slides', 2, 'shapes'], at: 0, remove: 0, insert: ['s'] },
      body({ retain: 1, props: { bold: true } }, { delete: 1 }, { insert: 'NN' }, { retain: 2, paragraph: { align: 'end' } }),
    ];
    expect(me!.commit(ops).ops.length).toBeGreaterThan(0);
    expect(me!.document).toEqual(applyAll(START, ops));
  });

  test('an operation that does not fit changes nothing, nor do those with it', () => {
    const [me] = people();
    expect(() => me!.commit([{ path: ['title'], set: 'x' }, { path: ['slides'], at: 9, remove: 0, insert: [1] }])).toThrow(RangeError);
    expect(me!.document).toBe(START);
    expect(me!.changes()).toEqual([]);
  });

  test('an object in a text that is set as a whole keeps its look', () => {
    const start = { ...START, body: { blocks: [paragraph([run('a'), embedded({ type: 'image' }, { bold: true })]), { type: 'table', block: true }] } } as Doc, me = new Replica(start);
    const ops: Op[] = [{ path: ['body', 1], set: { type: 'chart' } }, { path: ['body', 3], set: { type: 'drawing', block: true } }];
    me.commit(ops);
    expect(me.document).toEqual(applyAll(start, ops));
  });

  test('undo and redo', () => {
    const [me] = people();
    me!.commit([body({ retain: 4, props: { bold: true } }, { delete: 3 })]);
    const after = me!.document;
    me!.commit([{ path: ['slides'], at: 0, remove: 2, insert: [] }]);
    me!.toggle([[me!.client, 1, 1]], true);
    expect(me!.document).toEqual({ ...START, slides: [{ name: 'c' }] });
    me!.toggle([[me!.client, 2, 1]], true);
    expect(me!.document).toEqual(START);
    me!.toggle([[me!.client, 1, 1]], false);
    expect(me!.document).toEqual(after);
  });

  test('typing is one run, however many changes it came in', () => {
    const [me] = people();
    for (let i = 0; i < 200; i++) me!.commit([body({ retain: i }, { insert: 'x' })]);
    me!.toggle([[me!.client, 50, 2]], true);
    expect(text(me!.document)).toBe(`${'x'.repeat(198)}one\ntwo`);
    me!.toggle([[me!.client, 50, 2]], false);
    expect(text(me!.document)).toBe(`${'x'.repeat(200)}one\ntwo`);
  });
});

describe('several people', () => {
  test('text typed at the same place stays in whole words', () => {
    const [ann, bob] = people();
    for (const [i, c] of [...'Ann'].entries()) ann!.commit([body({ retain: 3 + i }, { insert: c })]);
    for (const [i, c] of [...'Bob'].entries()) bob!.commit([body({ retain: 3 + i }, { insert: c })]);
    expect(text(sync(ann!, bob!))).toMatch(/^one(AnnBob|BobAnn)\ntwo$/);
  });

  test('a paragraph split while someone types at its end', () => {
    const [ann, bob] = people();
    ann!.commit([body({ retain: 1 }, { insert: '\n' })]);
    bob!.commit([body({ retain: 3 }, { insert: '!' })]);
    expect(text(sync(ann!, bob!))).toBe('o\nne!\ntwo');
  });

  test('different properties merge, the same one goes to one of them', () => {
    const [ann, bob] = people();
    ann!.commit([body({ retain: 3, props: { bold: true, size: 10 } })]);
    bob!.commit([body({ retain: 3, props: { italic: true, size: 12 } })]);
    expect(sync(ann!, bob!).body.blocks[0]).toEqual(paragraph([run('one', { bold: true, italic: true, size: 12 })]));
  });

  test('what is typed into a stretch while it is formatted is formatted', () => {
    const [ann, bob] = people();
    ann!.commit([body({ retain: 3, props: { bold: true } })]);
    bob!.commit([body({ retain: 1 }, { insert: 'X' })]);
    expect(sync(ann!, bob!).body.blocks[0]).toEqual(paragraph([run('oXne', { bold: true })]));
  });

  test('several stretches that get the same are one operation, and only what is typed inside of one of them gets it too', () => {
    const start = { ...START, body: richText('abcdefghij') }, [ann, bob] = people(start), bold = { bold: true };
    const { changes: [change] } = ann!.commit([body({ retain: 2, props: bold }, { retain: 2 }, { retain: 2, props: bold }, { retain: 2 }, { retain: 2, props: bold })]);
    expect(change!.ops).toEqual([{ object: '/body', format: [[0, 0], [0, 1], [0, 4], [0, 5], [0, 8], [0, 9]], props: bold }]);
    bob!.commit([body({ retain: 1 }, { insert: '1' }, { retain: 2 }, { insert: '2' }, { retain: 2 }, { insert: '3' }, { retain: 2 }, { insert: '4' }, { retain: 2 }, { insert: '5' })]);
    expect(sync(ann!, bob!).body.blocks[0]).toEqual(paragraph([run('a1b', bold), run('c2d'), run('e3f', bold), run('g4h'), run('i5j', bold)]));
    ann!.toggle([[1, 1, 1]], true);
    expect(sync(ann!, bob!).body.blocks[0]).toEqual(paragraph([run('a1bc2de3fg4hi5j')]));
  });

  test('…but not what is typed plain by someone who has seen it', () => {
    const [ann, bob] = people();
    ann!.commit([body({ retain: 3, props: { bold: true } })]);
    sync(ann!, bob!);
    bob!.commit([body({ retain: 1 }, { insert: 'X' })]);
    expect(sync(ann!, bob!).body.blocks[0]).toEqual(paragraph([run('o', { bold: true }), run('X'), run('ne', { bold: true })]));
  });

  test('an edit inside something that is deleted meanwhile is there when it comes back', () => {
    const [ann, bob] = people();
    ann!.commit([{ path: ['slides'], at: 1, remove: 1, insert: [] }]);
    bob!.commit([{ path: ['slides', 1, 'name'], set: 'B' }]);
    expect(sync(ann!, bob!).slides).toEqual([{ name: 'a' }, { name: 'c' }]);
    ann!.toggle([[ann!.client, 1, 1]], true);
    expect(sync(ann!, bob!).slides).toEqual([{ name: 'a' }, { name: 'B' }, { name: 'c' }]);
  });

  test('undo takes back only one’s own', () => {
    const [ann, bob] = people();
    ann!.commit([body({ insert: 'Ann ' })]);
    sync(ann!, bob!);
    bob!.commit([body({ retain: 2 }, { insert: 'BOB' }), { path: ['title'], set: 'bob' }]);
    sync(ann!, bob!);
    ann!.toggle([[ann!.client, 1, 1]], true);
    expect(sync(ann!, bob!)).toMatchObject({ title: 'bob', body: richText('BOBone\ntwo') });
  });

  test('changes that come out of order or twice wait or are ignored', () => {
    const [ann, bob] = people();
    ann!.commit([{ path: ['slides'], at: 0, remove: 0, insert: [{ name: 'new' }] }]);
    ann!.commit([{ path: ['slides', 0, 'name'], set: 'renamed' }]);
    const [first, second] = ann!.changes();
    expect(bob!.merge([second!])).toEqual({ ops: [], refused: [] });
    expect(bob!.incomplete).toBe(true);
    bob!.merge([first!, first!]);
    expect(bob!.incomplete).toBe(false);
    expect(bob!.document).toEqual(ann!.document);
  });

  test('merging tells what changed, as operations on the document', () => {
    const [ann, bob] = people();
    bob!.commit([{ path: ['slides'], at: 0, remove: 1, insert: [] }, body({ insert: 'x' })]);
    const before = bob!.document;
    ann!.commit([{ path: ['slides', 1, 'name'], set: 'B' }, body({ retain: 4 }, { delete: 3 })]);
    const { ops } = bob!.merge(ann!.changes());
    expect(ops).toEqual([{ path: ['slides', 0, 'name'], set: 'B' }, body({ retain: 5 }, { delete: 3 })]);
    expect(applyAll(before, ops)).toEqual(bob!.document);
  });
});

describe('moving', () => {
  const move = (from: number, to: number, count = 1): Op => ({ path: ['slides'], move: from, count, to });
  const names = (document: Doc) => document.slides.map(({ name }) => name).join('');

  test('several at once, both ways', () => {
    const [me] = people({ ...START, slides: [...'abcde'].map((name) => ({ name })) });
    me!.commit([move(0, 3, 2)]);
    expect(names(me!.document)).toBe('cdeab');
    me!.commit([move(3, 1, 2)]);
    expect(names(me!.document)).toBe('cabde');
    me!.toggle([[me!.client, 1, 1]], true);
    expect(names(me!.document)).toBe('cabde');
    me!.toggle([[me!.client, 2, 1]], true);
    expect(names(me!.document)).toBe('abcde');
  });

  test('two people moving the same slide leave one slide, where the last put it', () => {
    const [ann, bob] = people();
    ann!.commit([move(0, 2)]);
    bob!.commit([move(0, 1)]);
    expect(names(sync(ann!, bob!))).toBe('bac');
    bob!.toggle([[bob!.client, 1, 1]], true);
    expect(names(sync(ann!, bob!))).toBe('bca');
  });

  test('what is changed in a slide while it is moved is kept, and told as it is', () => {
    const [ann, bob] = people();
    ann!.commit([move(0, 2)]);
    bob!.commit([{ path: ['slides', 0, 'name'], set: 'A' }]);
    expect(bob!.merge(ann!.changes()).ops).toEqual([move(0, 2)]);
    expect(names(sync(ann!, bob!))).toBe('bcA');
  });

  test('deleting wins over moving, whichever comes first, and undone it is where it was moved to', () => {
    const [ann, bob] = people();
    ann!.commit([move(0, 2)]);
    bob!.commit([{ path: ['slides'], at: 0, remove: 1, insert: [] }]);
    expect(names(sync(ann!, bob!))).toBe('bc');
    bob!.toggle([[bob!.client, 1, 1]], true);
    expect(names(sync(ann!, bob!))).toBe('bca');
  });

  test('an anchor follows what is moved', () => {
    const [ann, bob] = people();
    const anchor = ann!.anchor({ path: ['slides', 0] });
    ann!.commit([move(0, 2)]);
    sync(ann!, bob!);
    expect([ann!.place(anchor), bob!.place(anchor)]).toEqual([{ path: ['slides', 2] }, { path: ['slides', 2] }]);
    expect(bob!.anchor({ path: ['slides', 2] })).toEqual(anchor);
  });
});

test('a list that was not there is not there when all that was put in it is undone', () => {
  const [ann, bob] = people();
  ann!.commit([{ path: ['slides', 0, 'shapes'], at: 0, remove: 0, insert: ['x'] }]);
  bob!.commit([{ path: ['slides', 0, 'shapes'], at: 0, remove: 0, insert: ['y'] }]);
  expect(sync(ann!, bob!).slides[0]!.shapes).toEqual(['x', 'y']);
  ann!.toggle([[ann!.client, 1, 1]], true);
  bob!.commit([{ path: ['slides', 0, 'shapes'], at: 1, remove: 1, insert: [] }]);
  bob!.toggle([[bob!.client, 1, 1]], true);
  expect('shapes' in sync(ann!, bob!).slides[0]!).toBe(false);
});

test('letters that belong together again do not forget who else wrote behind the first of them', () => {
  const [ann, bob, eve] = people(START, 3), late = new Replica(START, 9);
  ann!.commit([body({ insert: 'a' })]);
  for (const other of [bob!, eve!]) other.merge(ann!.changes());
  ann!.commit([body({ retain: 1 }, { insert: 'b' })]);
  bob!.commit([body({ retain: 1 }, { insert: 'x' })]);
  eve!.commit([body({ retain: 1 }, { insert: 'y' })]);
  ann!.merge(bob!.changes());
  ann!.toggle([[ann!.client, 2, 1]], true);
  ann!.toggle([[ann!.client, 2, 1]], false);
  ann!.merge(eve!.changes());
  late.merge(ann!.changes());
  expect(plainText(ann!.document.body)).toMatch(/^abxy/);
  expect(late.document).toEqual(ann!.document);
});

test('a change that did nothing is not sent', () => {
  const [me] = people();
  expect(me!.commit([{ path: ['title'], set: 'old' }]).ops).toEqual([]);
  expect(me!.changes()).toEqual([]);
});

test('anchors stay with their character', () => {
  const [ann, bob] = people();
  const anchor = ann!.anchor({ path: ['body'], offset: 5 });
  bob!.commit([body({ insert: 'xyz' })]);
  ann!.commit([body({ retain: 5 }, { insert: '!' })]);
  sync(ann!, bob!);
  expect(ann!.place(anchor)).toEqual({ path: ['body'], offset: 8 });
  expect(bob!.place(anchor)).toEqual({ path: ['body'], offset: 8 });
  bob!.commit([body({ retain: 7 }, { delete: 1 })]);
  expect(bob!.place(anchor)).toEqual({ path: ['body'], offset: 7 });
});

test('a change that makes no sense is refused, and what came with it is taken', () => {
  const [ann, bob] = people();
  ann!.commit([{ path: ['title'], set: 'mine' }]);
  bob!.commit([body({ insert: 'xyz' })]);
  const good = bob!.changes();
  const bad: Change = { client: 9, seq: 1, after: {}, ops: [{ object: '/body', delete: [[7, 1, 5]] }] };
  expect(ann!.merge([bad, ...good]).refused).toEqual([{ change: bad, reason: expect.any(String) }]);
  expect([ann!.version, ann!.incomplete]).toEqual([{ 1: 1, 2: 1 }, false]);
  expect(sync(ann!, bob!).title).toBe('mine');
});
