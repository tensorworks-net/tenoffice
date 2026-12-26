// A document with a long history: opening the room, coming in, looking at how it was, what is different since and who did it, and
// going back.
//
//   ./dev long node --expose-gc test/room.speed.ts [changes, 1000000]
//
// Over a hundred days, always two people have it open at the same time. Each writes words, at some place and on from there, and
// makes one in ten bold. The next two begin with what there is then.
import { memoryStorage, pair, Link, Room } from '../src/collab/index.ts';
import { packDocument } from '../src/collab/documents.ts';
import { Journal } from '../src/collab/journal.ts';
import { encodeChanges } from '../src/core/edit/binary/index.ts';
import type { Change, ChangeOp, Version } from '../src/core/edit/change.ts';
import { compare, rangesBetween } from '../src/core/edit/versions.ts';
import { paragraph, plainText, richText } from '../src/core/text/text.ts';

const COUNT = Number(process.argv[2] ?? 1e6), DAYS = 100, DAY = 86_400_000, EPOCH = 12345;
const LINE = 'The quick brown fox jumps over the lazy dog and runs into the wood.';
const START = { body: richText(Array.from({ length: 2000 }, () => paragraph(LINE))) };
const WORD = 20, WORDS = 50;               // letters of a word, and words that each writes at a time

const memory = (): number => {
  globalThis.gc?.();
  const { heapUsed, arrayBuffers } = process.memoryUsage();
  return (heapUsed + arrayBuffers) / 1e6;
};
async function measure<T>(what: string, run: () => T | Promise<T>): Promise<T> {
  const before = memory(), start = process.cpuUsage(), result = await run(), { user, system } = process.cpuUsage(start);
  console.log(`${what.padEnd(66)} ${((user + system) / 1000).toFixed(0).padStart(7)} ms ${(memory() - before).toFixed(0).padStart(7)} MB more`);
  return result;
}

// ---- a hundred days ----

// `last` is the number of the last letter, for each has one, and each time something was made bold as well.
interface Writer { readonly client: number; seq: number; last: number; before: readonly [number, number] }

const storage = memoryStorage(), begun = Date.now() - DAYS * DAY, sittings = Math.ceil(COUNT / (2 * WORDS * (WORD + 0.1)));
const journal = await Journal.create(storage, EPOCH, await packDocument({}, START));
let known: Version = { [EPOCH]: 1 };
for (let sitting = 0; sitting < sittings; sitting++) {
  const pair = [0, 1].map((i): Writer => ({ client: 100 + 2 * sitting + i, seq: 0, last: 0, before: [0, 0] }));
  for (let word = 0; word < WORDS; word++) {
    const changes = pair.flatMap((writer, i): Change[] => {
      const { client, last } = writer, other = pair[1 - i]!, place = (word * 7919 + sitting * 104_729 + i * 50_000) % (LINE.length * 2000), isElsewhere = word % 10 === 0;
      if (isElsewhere) writer.before = [0, place + 1];
      const after = { ...(!writer.seq && known), ...(other.seq && { [other.client]: other.seq }) };
      const write: ChangeOp = { object: '/body', after: isElsewhere ? [0, place] : [client, last], before: writer.before, write: [{ insert: 'x' }] } as ChangeOp;
      const bold: ChangeOp = { object: '/body', format: [[client, last + 1], [client, last + WORD]], props: { bold: true } } as ChangeOp;
      const made: Change[] = [{ client, seq: writer.seq + 1, after, ops: [write], typed: 'y'.repeat(WORD - 1) }];
      if (word % 10 === 9) made.push({ client, seq: writer.seq + WORD + 1, after: {}, ops: [bold] }); // the next one is elsewhere
      writer.seq += WORD + (made.length - 1);
      writer.last += WORD + (made.length - 1);
      return made;
    });
    const time = begun + ((sitting * WORDS + word) / (sittings * WORDS)) * DAYS * DAY, people = word ? [] : pair.map(({ client }, i) => [`person-${(sitting + i) % 20}`, client]);
    await journal.append({ time, people }, { changes: [encodeChanges(changes)] });
  }
  known = { [EPOCH]: 1, ...Object.fromEntries(pair.map(({ client, seq }) => [client, seq])) };
}
const size = async (): Promise<string> => ((await storage.read(`log.${EPOCH}`))!.length / 1e6).toFixed(1);
console.log(`${COUNT} changes of ${2 * sittings} client numbers, ${await size()} MB as they came in`);

// ---- the server ----

const options = { storage, original: () => START, longest: Infinity, limits: { inAll: Infinity } };
const first = await measure('opening the room, with all as it came in', () => Room.open(options));
await first.close();
console.log(`${await size()} MB from then on`);
const room = await measure('opening the room again', () => Room.open(options));
console.log(`${room.moments.length} moments, letters: ${plainText(room.document.body).length}`);

// ---- a page ----

const open = (): Promise<Link<typeof START>> => Link.open<typeof START>({
  storage: memoryStorage(), connect: () => { const [near, far] = pair(); room.join(far, { person: 'person-1' }); return near; },
});
const link = await measure('somebody comes in: both sides', async () => { const link = await open(); await link.ready; return link; });
while (!link.state.isOnline) await new Promise((done) => { setTimeout(done, 10); });
const moments = await measure('which moments there were', () => link.moments()), last = moments.at(-1)!.time;
const before = (days: number) => moments.findLast(({ time }) => time <= last - days * DAY)!;
const { editor } = link, [yesterday, long] = [before(1), before(50)];
for (const [when, { version }] of [['yesterday', yesterday], ['fifty days ago', long]] as const) {
  const then = await measure(`the document as it was ${when}`, () => editor!.at(version));
  const differences = await measure('   what is different since, and by whom', () => compare(then, editor!.at()));
  console.log(`   ${differences.length} differences by ${new Set(differences.map(({ by }) => link.personOf(by))).size} people`);
}
const text = plainText(room.editor.at(yesterday.version).document.body);
await measure('going back to it: the server', () => room.editor.revert(rangesBetween(yesterday.version, room.editor.version)));
if (plainText(room.document.body) !== text) throw new Error('This is not what it was');
await measure('   and until the page has it', async () => { while (plainText(editor!.document.body) !== text) await new Promise((done) => { setTimeout(done, 10); }); });
await measure('and forward again', () => room.editor.undo());
await measure('going back fifty days', () => room.editor.revert(rangesBetween(long.version, room.editor.version)));

// ---- an epoch that is over ----

await link.close();
await measure('beginning anew', () => room.shorten());
const later = await measure('somebody comes in', async () => { const link = await open(); await link.ready; return link; });
while (!later.state.isOnline) await new Promise((done) => { setTimeout(done, 10); });
const era = await measure('all that was done before that, fetched and opened: both sides', () => later.era(EPOCH));
await measure('   the document as it was yesterday', () => era.at(yesterday.version));
await later.close();
await room.close();
