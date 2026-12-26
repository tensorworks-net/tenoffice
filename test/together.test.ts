// examples/together as it is, with its server killed and started again while four people write.
import { expect, test } from 'vitest';
import { Link, memoryStorage } from '../src/collab/index.ts';
import { plainText, type WordDocument } from '../src/word/index.ts';
import { editDocument, select, typeText, type TextSelection } from '../src/word/edit/index.ts';
import { connect } from '../examples/together/connect.ts';
import { Program } from './together.ts';

const KILLS = Number(process.env['FUZZ'] ?? 3);
type Writer = Link<WordDocument, TextSelection>;
const textOf = ({ editor }: Writer): string => plainText(editor!.document.body);
const pause = (milliseconds: number): Promise<void> => new Promise((done) => { setTimeout(done, milliseconds); });

test('a server that is killed again and again loses nothing', { timeout: 400_000 }, async () => {
  const program = await Program.start(), lost: string[] = [], written: string[] = [];
  const until = async (what: string, is: () => boolean): Promise<void> => {
    for (const end = Date.now() + 100_000; !is(); await pause(20)) if (Date.now() > end) throw new Error(`Still not: ${what}. ${program.said.join('')}`);
  };
  const join = (person: string, storage = memoryStorage()): Promise<Writer> => Link.open<WordDocument, TextSelection>({
    storage, edit: editDocument, connect: () => connect(`${program.url}/plan.docx/room?person=${person}`),
    lost: (document) => void lost.push(plainText(document.body)),
  });
  const storage = memoryStorage(), writers = [await join('ann', storage), await join('bob'), await join('bob'), await join('carl')];
  try {
    await until('everybody has it', () => writers.every(({ editor }) => editor !== undefined));
    let isOver = false;
    const write = async (writer: Writer): Promise<void> => {
      for (; !isOver; await pause(5 + 40 * Math.random())) {
        const { editor } = writer, text = textOf(writer);
        // Not into the middle of a word that somebody else is writing, or it could not be found again.
        const places = [...text.matchAll(/ /g)].map(({ index }) => index), word = `<${written.length}>`;
        written.push(word);
        const at = select(['body'], places[Math.floor(Math.random() * places.length)]!);
        editor!.selection = at;
        for (const letter of word) {
          const { ops, selection } = typeText(editor!.document, editor!.selection, letter);
          editor!.apply(ops, { selection, join: 'typing' });
        }
      }
    };
    const writing = writers.map(write);
    for (let i = 0; i < KILLS; i++) {
      await pause(100 + 500 * Math.random());
      await program.kill();
      await pause(300 * Math.random());
      await program.start();
      for (const writer of writers) writer.retry();
    }
    isOver = true;
    await Promise.all(writing);
    await until('all is saved', () => writers.every(({ state }) => state.isOnline && !state.unsaved));
    await until('all have the same', () => new Set(writers.map(textOf)).size === 1);

    // Whoever comes now, after one more time, finds the same.
    await program.kill();
    await program.start();
    const later = await join('dora'), text = textOf(writers[0]!);
    writers.push(later);
    await until('somebody new has it', () => later.editor !== undefined);
    expect(textOf(later)).toBe(text);
    const found = text.match(/<\d+>/g) ?? [];
    expect(found.toSorted()).toEqual(written.toSorted());
    expect([lost, program.said]).toEqual([[], []]);
  } finally {
    await Promise.all(writers.map((writer) => writer.close()));
    await program.end();
  }
});
