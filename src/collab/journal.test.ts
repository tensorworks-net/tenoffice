import { expect, test } from 'vitest';
import { Journal } from './journal.ts';
import { joined, memoryStorage, type Storage } from './storage.ts';

const bytes = (text: string): Uint8Array => new TextEncoder().encode(text);
const words = async (journal: Journal, epoch?: number): Promise<unknown[]> => (await journal.entries(epoch)).map(({ head }) => head['n']);

async function filled(): Promise<{ storage: Storage; journal: Journal }> {
  const storage = memoryStorage(), journal = await Journal.create(storage, 7, bytes('base'));
  for (const n of [1, 2, 3]) await journal.append({ n }, { changes: [bytes(`change ${n}`)] });
  return { storage, journal };
}

test('what was added is there again, in order', async () => {
  const { storage } = await filled(), journal = (await Journal.open(storage))!;
  expect(journal.epoch).toBe(7);
  expect(await journal.base()).toEqual(bytes('base'));
  expect(await words(journal)).toEqual([1, 2, 3]);
  expect((await journal.entries())[1]!.parts('changes')).toEqual([bytes('change 2')]);
  expect(await Journal.open(memoryStorage())).toBeUndefined();
});

test('a record that was only half written is left out, and the next one is not lost behind it', async () => {
  const { storage } = await filled(), log = (await storage.read('log.7'))!;
  for (let length = 0; length <= log.length; length++) {
    await storage.write('log.7', log.subarray(0, length));
    const journal = (await Journal.open(storage))!, before = await words(journal);
    expect(before).toEqual([1, 2, 3].slice(0, before.length));
    await journal.append({ n: 'next' }, {});
    expect(await words(journal)).toEqual([...before, 'next']);
  }
});

test('so is what became something else: a damaged letter, or zeros at the end', async () => {
  const { storage, journal } = await filled(), log = (await storage.read('log.7'))!;
  await storage.write('log.7', joined([log, new Uint8Array(100)]));
  expect(await words(journal)).toEqual([1, 2, 3]);
  await storage.write('log.7', log.with(log.length - 1, 0));
  expect(await words(journal)).toEqual([1, 2]);
});

test('what is damaged with whole records behind it is not cut off', async () => {
  const { storage, journal } = await filled(), log = (await storage.read('log.7'))!;
  for (const at of [1, 6, 30]) {
    await storage.write('log.7', log.with(at, log[at]! ^ 1));
    await expect(journal.entries()).rejects.toThrow('damaged');
  }
});

test('an epoch begins when its head is written, and leaves behind only what is to be kept', async () => {
  const { storage } = await filled();
  const failing: Storage = { ...storage, write: (name, all) => (name === 'head' ? Promise.reject(new Error('gone')) : storage.write(name, all)) };
  await expect((await Journal.open(failing))!.begin(8, bytes('new'))).rejects.toThrow('gone');
  const journal = (await Journal.open(storage))!; // as if nothing had happened
  expect([journal.epoch, await words(journal), await storage.names()]).toEqual([7, [1, 2, 3], ['base.7', 'log.7', 'head']]);

  await journal.begin(9, bytes('new'), { head: { n: 'first' }, blobs: {} }, [{ epoch: 7, until: 5 }]);
  expect([journal.epoch, await words(journal), await words(journal, 7)]).toEqual([9, ['first'], [1, 2, 3]]);
  await journal.begin(10, bytes('newer'));
  expect((await storage.names()).toSorted()).toEqual(['base.10', 'head', 'log.10']);
});

test('several can be in one storage', async () => {
  const storage = memoryStorage(), [one, two] = [await Journal.create(storage, 7, bytes('1'), '1.'), await Journal.create(storage, 8, bytes('2'), '2.')];
  await one.append({ n: 1 }, {});
  await two.begin(9, bytes('3'));
  expect([await words(one), await words(two)]).toEqual([[1], []]);
  expect((await storage.names()).toSorted()).toEqual(['1.base.7', '1.head', '1.log.7', '2.base.9', '2.head', '2.log.9']);
});
