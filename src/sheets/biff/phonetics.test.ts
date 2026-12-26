import { expect, test } from 'vitest';
import { Reader, Writer } from '../../core/ole/biff/bytes.ts';
import { phoneticsOf, phoneticXml, readPhonetics, writePhonetics, type Phonetics } from './phonetics.ts';

const SOUNDS: Phonetics = { type: 2, align: 2, text: 'とうきょうえき', runs: [[0, 0, 2], [5, 2, 1]] };

test('what is written is read again', () => {
  const out = new Writer();
  writePhonetics(out, SOUNDS);
  expect(readPhonetics(new Reader(out.done))).toEqual(SOUNDS);
});

test('each part is above its characters, as in xlsx', () => {
  const text = phoneticXml(SOUNDS);
  expect(text).toContain('<x:rPh sb="0" eb="2"><x:t>とうきょう</x:t></x:rPh><x:rPh sb="2" eb="3"><x:t>えき</x:t></x:rPh>');
  expect(phoneticsOf(text)).toEqual(SOUNDS);
});

test('are not made of whatever is there: the length of the text is said twice', () => {
  const out = new Writer();
  writePhonetics(out, SOUNDS);
  const data = out.done.slice();
  data[10]!++;
  expect(readPhonetics(new Reader(data))).toBeUndefined();
});
