// Which versions of a document are remembered.
import { expect, test } from 'vitest';
import { Moments } from './moments.ts';

const MINUTE = 60_000, DAY = 86_400_000, DAYS = 60;

test('the longer ago, the fewer there are, each with its version, and it is no matter if they were stored in between', () => {
  const version = new Map<number, number>(), versions = new Map<number, object>();
  let moments = new Moments();
  for (let time = 0, i = 0; time < DAYS * DAY; time += 10 * MINUTE, i++) {
    version.set(100 + (i >> 9), i + 1);    // now and then somebody else goes on
    moments.add(time, version, i === 1000 ? 'Draft' : undefined);
    versions.set(time, Object.fromEntries(version));
    if (i === 5000) moments = new Moments(moments.marks);
  }
  const { all } = moments, from = (first: number, last: number): number => all.filter(({ time }) => time >= first * DAY && time < last * DAY).length;
  expect(all.map(({ version }) => version)).toEqual(all.map(({ time }) => versions.get(time)));
  expect(all.filter(({ name }) => name).map(({ time }) => time)).toEqual([1000 * 10 * MINUTE]);
  expect([from(59, 60), from(40, 50), from(0, 20)]).toEqual([144, 240, 21]);
});

test('nothing new is nothing to remember, unless it has a name', () => {
  const moments = new Moments(), version = [[1, 5]] as const;
  moments.add(0, version);
  moments.add(DAY, version);
  moments.add(DAY, version, 'Final');
  expect([moments.all.map(({ time, name }) => [time, name]), moments.isDue(DAY + MINUTE), moments.isDue(DAY + 10 * MINUTE)]).toEqual([[[0, undefined], [DAY, 'Final']], false, true]);
});
