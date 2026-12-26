import { describe, expect, test } from 'vitest';
import { paragraph, plainText, richText } from '../text/text.ts';
import type { Change, ChangeOp } from './change.ts';
import { Replica } from './replica.ts';

const image = { type: 'image' };
const START = {
  title: 'old', props: { 3: 'x' } as Record<string, unknown>, list: [{ name: 'a' }, { name: 'b' }],
  body: richText([paragraph([{ text: 'one', props: {} }, { embed: image, props: {} }]), paragraph('two')]),
};
const by = (client: number, ops: readonly unknown[], more: Partial<Change> = {}): Change =>
  ({ client, seq: 1, after: {}, ops: ops as ChangeOp[], ...more });

const WRITING = { object: '/body', after: null, before: [0, 0], write: [{ insert: 'x' }] };

// What a replica says to a change, which is to have done nothing if it is refused.
function reason(change: unknown, options = {}): string | undefined {
  const me = new Replica(START, { client: 1, ...options }), { refused: [refused] } = me.merge([change as Change]);
  if (refused) expect([me.document, me.version, me.incomplete]).toEqual([START, {}, false]);
  return refused?.reason;
}

describe('refused are', () => {
  test.each([
    ['no change at all', null],
    ['one of nobody', by(0, [])],
    ['one that says nothing of what it builds on', by(2, [], { after: null as never })],
    ['one that knows itself', by(2, [], { after: { 2: 1 } })],
    ['an operation nobody knows', by(2, [{ object: '/title', explode: true }])],
    ['one with more to it than belongs there', by(2, [{ object: '', key: 'title', set: 'x', and: 1 }])],
    ['a function as a value', by(2, [{ object: '', key: 'title', set: () => 1 }])],
    ['what JSON makes null of', by(2, [{ object: '', key: 'title', set: Number.NaN }])],
    ['the same in a list', by(2, [{ object: '', key: 'title', set: [undefined] }])],
    ['a list with a hole in it', by(2, [{ object: '/list', delete: Object.assign([[0, 0, 1]], { length: 2 }) }])],
    ['undoing what is still to be done', by(2, [{ undo: [[2, 1, 1]], off: true }])],
    ['undoing something of nobody', by(2, [{ undo: [[0, 1, 1]], off: true }])],
    ['letters behind something that is no letter', by(2, [{ object: '', key: 'title', set: 'x' }], { typed: 'abc' })],
    ['letters with the end of a paragraph among them', by(2, [WRITING], { typed: 'a\nb' })],
    ['letters with half of one', by(2, [WRITING], { typed: 'a\ud83d' })],
    ['no letters at all', by(2, [WRITING], { typed: '' })],
    ['news without letters', by(2, [WRITING], { heard: [[0, 3, 1]] })],
    ['news behind the last letter', by(2, [WRITING], { typed: 'ab', heard: [[2, 3, 1]] })],
    ['news that are none', by(2, [WRITING], { typed: 'ab', after: { 3: 2 }, heard: [[1, 3, 2]] })],
    ['news that come in the wrong order', by(2, [WRITING], { typed: 'ab', heard: [[1, 3, 1], [0, 4, 1]] })],
    ['news of oneself', by(2, [WRITING], { typed: 'ab', heard: [[1, 2, 1]] })],
  ])('%s', (_, change) => expect(reason(change)).toEqual(expect.any(String)));

  test.each<[string, unknown]>([
    ['something that is not there', { object: '/nothing/at', key: 'x', set: 1 }],
    ['the property of a number of letters', { object: '/title', key: 'x', set: 1 }],
    ['an item after the last', { object: '/list#2', key: 'name', set: 'c' }],
    ['a second name for a property', { object: '/props#3', key: 'x', set: 1 }],
    ['something that someone else is said to have brought', { object: '@7.1', key: 'x', set: 1 }],
    ['letters that are not there', { object: '/body', delete: [[0, 3, 99]] }],
    ['formatting from the end to the beginning', { object: '/body', format: [[0, 2], [0, 0]], props: { bold: true } }],
    ['formatting a later stretch before an earlier one', { object: '/body', format: [[0, 2], [0, 2], [0, 0], [0, 1]], props: { bold: true } }],
    ['formatting something twice', { object: '/body', format: [[0, 0], [0, 1], [0, 1], [0, 2]], props: { bold: true } }],
    ['formatting to nowhere', { object: '/body', format: [[0, 0], [0, 1], [0, 2]], props: { bold: true } }],
    ['going to where nothing is', { object: '/list', after: [0, 9], before: null, insert: [1] }],
    ['moving a stretch that ends before it begins', { object: '/body', after: null, before: [0, 0], bring: [[0, 2], [0, 1]] }],
    ['moving a stretch to nowhere', { object: '/body', after: [0, 99], before: null, bring: [[0, 0], [0, 1]] }],
    ['moving a stretch of a list', { object: '/list', after: null, before: [0, 0], bring: [[0, 0], [0, 1]] }],
    ['cells that are carried within a list', { object: '/list', carry: [[[0, 0, 1], [0, 0, 1], [0, 1, 1], [0, 0, 1]]] }],
    ['two rows of cells carried into one', { object: '/list', carry: [[[0, 0, 2], [0, 0, 1], [0, 1, 1], [0, 0, 1]]] }],
    ['letters for a list', { object: '/list', after: null, before: [0, 0], write: [{ insert: 'x' }] }],
    ['half of a text', { object: '/body', key: 'blocks', set: [] }],
    ['the inside of a text', { object: '/body/blocks', delete: [[0, 0, 1]] }],
    ['the inside of a paragraph', { object: '/body/blocks#0', key: 'content', set: [] }],
    ['making a text of something else', { object: '/props', key: 'blocks', set: [] }],
    ['an object in a text that becomes a paragraph', { object: '/body#3', key: 'type', set: 'paragraph' }],
    ['a paragraph as an object', { object: '/body', after: null, before: [0, 0], write: [{ insert: { type: 'paragraph' } }] }],
    ['a text whose paragraphs are none', { object: '/props', key: 'note', set: { blocks: [{ type: 'paragraph', props: {} }] } }],
    ['a text with a line end in a run', { object: '/props', key: 'note', set: { blocks: [paragraph([{ text: 'a\nb', props: {} }])] } }],
  ])('%s', (_, op) => {
    expect(reason(by(2, [op]))).toEqual(expect.any(String));
    // Nor is it done here, where nobody else would take it.
    expect(new Replica(START, 1).document).toBe(START);
  });
});

// If it only showed while they are done, all of the history would have to be gone through once more, whenever someone likes.
describe('what is wrong with later operations is seen before the first is done:', () => {
  const insert = { object: '/list#0/items', after: null, before: null, insert: ['x', 'y'] }, write = { object: '/body', after: null, before: [0, 0], write: [{ insert: 'abc' }] };
  test.each([
    ['nothing is there, and nothing comes', [write, { object: '/nothing', delete: [[0, 0, 1]] }]], // found by shared.fuzz.test.ts
    ['more is deleted than came', [write, insert, { object: '/list#0/items', delete: [[2, 3, 2]] }]],
    ['it is deleted elsewhere than it came', [insert, { object: '/list', delete: [[2, 1, 1]] }]],
    ['it is formatted elsewhere', [insert, { object: '/body', format: [[2, 1], [0, 1]], props: { bold: true } }]],
    ['it goes behind what came elsewhere', [write, { ...insert, after: [2, 2] }]],
    ['a place is no element', [{ object: '/list', move: [[0, 0, 1]], after: [0, 1], before: null }, { object: '/list', delete: [[2, 1, 1]] }]],
    ['nor is that of a stretch of text', [{ object: '/body', after: null, before: [0, 0], bring: [[0, 0], [0, 1]] }, { object: '/body', delete: [[2, 1, 1]] }]],
  ])('%s', (_, ops) => {
    expect(reason(by(2, ops))).toMatch(/^(?!.*Error)/);
  });

  test('but what is right is taken', () => {
    const right = [
      insert, { object: '/list#0/items', delete: [[2, 1, 1]] }, write, { ...write, after: [2, 6], write: [{ insert: 'd' }] },
      { object: '/body', delete: [[2, 4, 2], [2, 7, 1]] }, { object: '/body', format: [[2, 6], [0, 1]], props: { bold: true } },
    ];
    const me = new Replica(START, 1);
    expect(me.merge([by(2, right)]).refused).toEqual([]);
    expect(me.document.list[0]).toEqual({ name: 'a', items: ['y'] });
    expect(plainText(me.document.body)).toMatch(/^cone/);
  });
});

test('a stretch that turns out to go from the end to the beginning is empty, for it is too late to refuse the change', () => {
  const back = { object: '/body', after: [0, 0], before: [0, 1], bring: [[0, 2], [2, 1]] }, behind = { object: '/body', after: [2, 2], before: [0, 1], write: [{ insert: 'y' }] };
  const me = new Replica(START, 1);
  expect(me.merge([by(2, [WRITING, back, behind])]).refused).toEqual([]);
  expect(plainText(me.document.body)).toMatch(/^xoyne/);
});

test('what someone could not know of when they made a change is refused by all, also by those who have it', () => {
  const [ann, bob] = [new Replica(START, 1), new Replica(START, 2)];
  ann.commit([{ path: ['list'], at: 0, remove: 0, insert: [{ name: 'new' }] }]);
  const bad = by(3, [{ object: '@1.1', key: 'name', set: 'stolen' }]);
  expect(ann.merge([bad]).refused).toHaveLength(1);
  expect(bob.merge([bad]).refused).toHaveLength(1);
  expect(ann.merge([{ ...bad, after: { 1: 1 } }]).refused).toEqual([]);
});

test('what cannot be sent to others is not done here either', () => {
  const me = new Replica(START, 1);
  expect(() => me.commit([{ path: ['body', 'blocks'], set: [] }])).toThrow(TypeError);
  expect(() => me.commit([{ path: ['title'], set: () => 1 }])).toThrow(TypeError);
  expect(() => me.commit([{ path: ['title', 'letters'], at: 0, remove: 0, insert: ['x'] }])).toThrow(TypeError);
  expect([me.document, me.changes()]).toEqual([START, []]);
});

test('an application can say what belongs where', () => {
  const fits = (place: readonly string[], value: unknown): boolean => place.join('/') !== 'list/*/name' || typeof value === 'string';
  const wrong = by(2, [{ object: '/list#0', key: 'name', set: 5 }]);
  expect(reason(wrong)).toBeUndefined();
  expect(reason(wrong, { fits })).toMatch('list/*/name');
  expect(() => new Replica(START, { fits }).commit([{ path: ['list', 1, 'name'], set: 5 }])).toThrow(TypeError);
});

test('and what letters and paragraphs may look like', () => {
  const fits = (place: readonly string[], value: unknown): boolean => place.join('/') !== 'body/props/size' || value === undefined || typeof value === 'number';
  const format = (props: object): Change => by(2, [{ object: '/body', format: [[0, 0], [0, 0]], props }]), write = (props: object): Change => by(2, [{ object: '/body', after: null, before: [0, 0], write: [{ insert: 'x', props }] }]);
  for (const say of [format, write]) expect([reason(say({ size: 'big' }), { fits }), reason(say({ size: 12 }), { fits })]).toEqual([expect.stringMatching('props/size'), undefined]);
  // Null takes it away, but who writes something new has nothing to take away.
  expect([reason(format({ size: null }), { fits }), reason(write({ size: null }), { fits })]).toEqual([undefined, expect.any(String)]);
});

test('it can also say that nothing may be missing from a list', () => {
  const fits = (place: readonly string[], value: unknown): boolean => place.join('/') !== 'list/*' || value !== undefined;
  const taken = by(2, [{ object: '/list', delete: [[0, 0, 1]] }]), moved = by(2, [{ object: '/list', move: [[0, 0, 1]], after: [0, 1], before: null }]);
  for (const change of [taken, moved]) {
    expect(reason(change)).toBeUndefined();
    expect(reason(change, { fits })).toBe('None of list/* can be missing');
  }
  expect(reason(by(2, [{ object: '/list', after: null, before: [0, 0], insert: [{}] }]), { fits })).toBeUndefined();
});

test('what goes from a letter that a change brings back to one before it formats nothing', () => { // found by hostile.fuzz.test.ts
  const bold = { props: { bold: true } }, me = new Replica(START, { client: 1 });
  const change = by(2, [{ ...WRITING, after: [0, 0], before: [0, 1] }, { object: '/body', format: [[0, 2], [2, 1]], ...bold }, { object: '/body', format: [[2, 1], [0, 1]], ...bold }]);
  expect(me.merge([change]).refused).toEqual([]);
  expect(me.document.body.blocks[0]).toEqual(paragraph([{ text: 'o', props: {} }, { text: 'xn', props: { bold: true } }, { text: 'e', props: {} }, { embed: image, props: {} }]));
  const maker = new Replica(START, { client: 2 });
  maker.merge([change]);
  expect(me.merge(maker.toggle([[2, 1, 1]], true).changes).refused).toEqual([]);
  expect(me.document).toEqual(START);
});

test('a list may take the place of a property that was taken away', () => { // found by hostile.fuzz.test.ts
  const [ann, bob] = [new Replica(START, 1), new Replica(START, 2)];
  ann.commit([{ path: ['props', '3'], set: undefined }]);
  ann.commit([{ path: ['props', '3'], at: 0, remove: 0, insert: ['x'] }]);
  expect(bob.merge(ann.changes()).refused).toEqual([]);
  expect(bob.document.props).toEqual({ 3: ['x'] });
});

test('nobody can go on putting things into each other until it is too much for some', () => {
  let deep: unknown[] = [];
  for (let i = 0; i < 480; i++) deep = [deep];
  // One list in the innermost of the first, and then each in the one before.
  const nested = Array.from({ length: 60 }, (_, i): Change => ({ client: 2, seq: i + 1, after: {}, ops: [
    { object: i > 1 ? `@2.${i}` : i ? `@2.1${'#0'.repeat(480)}` : '/list', after: null, before: i ? null : [0, 0], insert: [i ? [] : deep] },
  ] }));
  const [ann, bob] = [new Replica(START, 1), new Replica(START, 3)];
  for (const change of nested) ann.merge([change]);
  bob.merge(nested.toReversed());
  expect(ann.version).toEqual(bob.version);
  expect(ann.version[2]).toBeGreaterThan(10);
  expect(ann.version[2]).toBeLessThan(30);
  expect(ann.document).toEqual(bob.document);
  expect(reason(by(2, [{ object: '/props' + '/a'.repeat(1e5), key: 'x', set: 1 }]))).toEqual(expect.any(String));
});

test('two who have the same number are told, and nothing is mixed up', () => {
  const [one, two, bob] = [new Replica(START, 1), new Replica(START, 1), new Replica(START, 2)];
  one.commit([{ path: ['title'], set: 'one' }]);
  two.commit([{ path: ['title'], set: 'two' }]);
  bob.merge(one.changes());
  expect(bob.merge(two.changes()).refused).toEqual([{ change: two.changes()[0], reason: expect.stringContaining('same number') }]);
  expect(two.merge(bob.changes()).refused).toHaveLength(1);
  expect(bob.document.title).toBe('one');
});

test('a change that was damaged on its way is taken when it comes again, with all that waited for it', () => {
  const [ann, bob] = [new Replica(START, 1), new Replica(START, 2)];
  ann.commit([{ path: ['list'], at: 0, remove: 0, insert: [{ name: 'new' }] }]);
  ann.commit([{ path: ['list', 0, 'name'], set: 'newer' }]);
  const [first, second] = ann.changes() as [Change, Change];
  expect(bob.merge([{ ...first, ops: [{ object: '/lost', key: 'x', set: 1 }] }, second]).refused).toHaveLength(1);
  expect(bob.incomplete).toBe(true);
  bob.merge(ann.changes(bob.version));
  expect([bob.incomplete, bob.document]).toEqual([false, ann.document]);
});

test('a caret in what has not come yet, or in nonsense, is nowhere', () => {
  const [ann, bob] = [new Replica(START, 1), new Replica(START, 2)];
  ann.commit([{ path: ['body'], delta: [{ insert: 'abc' }] }]);
  const caret = ann.anchor({ path: ['body'], offset: 2 });
  expect(bob.place(caret)).toBeUndefined();
  bob.commit([{ path: ['body'], delta: [{ insert: 'x' }] }]);
  expect(bob.place(caret)).toBeUndefined();
  bob.merge(ann.changes());
  expect(bob.place(caret)).toEqual(ann.merge(bob.changes()) && ann.place(caret));
  for (const object of ['/nowhere', '@9.9', '/body#99', 5]) expect(bob.place({ object, element: null } as never)).toBeUndefined();
  for (const element of [5, [], [1], ['a', 'b'], [0, 999], [-1, -1]]) expect(bob.place({ object: '/body', element } as never)).toBeUndefined();
});
