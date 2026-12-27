import { expect, test } from 'vitest';
import { allFunctions } from '../metadata/index.ts';
import { fewestArguments, mostArguments, paramAt } from '../signature.ts';
import { categoryOf, findFunction, functionNames, inputsOf, isKnownFunction, loadFunctions } from './index.ts';

test('every function is where it is said to be, with a description that fits', async () => {
  await loadFunctions();
  const names = functionNames(), described = allFunctions();
  expect(names.filter((name) => !findFunction(name))).toEqual([]);
  expect(new Set(names).size).toBe(names.length);
  expect(names.filter((name) => !described.has(name))).toEqual([]);
  expect([...described.keys()].filter((name) => !isKnownFunction(name) && name !== 'LET' && name !== 'LAMBDA')).toEqual([]);
  // A description may leave out what only old files have, but not promise what is not there.
  expect(names.filter((name) => {
    const { args, repeats } = described.get(name)!, definition = findFunction(name)!;
    return args.findLastIndex(({ optional }) => !optional) + 1 < fewestArguments(definition) || (repeats ? 255 : args.length) > mostArguments(definition);
  })).toEqual([]);
});

test('the editor knows how every argument takes ranges without loading the implementation', async () => {
  await loadFunctions();
  const different: string[] = [];
  for (const name of functionNames()) {
    const definition = findFunction(name)!, inputs = inputsOf(name)!;
    for (let i = 0; i < mostArguments(definition); i++) {
      const expected = paramAt(definition, i), actual = paramAt(inputs, i);
      if (expected.takes !== actual.takes || !!expected.refusesRanges !== !!actual.refusesRanges) different.push(`${name} argument ${i + 1}`);
    }
  }
  expect(different).toEqual([]);
});

test('names are found whatever their case', () => {
  expect(categoryOf('Sum')).toBe('math');
  expect(isKnownFunction('nothing')).toBe(false);
});
