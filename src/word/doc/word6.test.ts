import { describe, expect, it } from 'vitest';
import type { Style } from '../model.ts';
import { AutoNumbers } from './auto-numbers.ts';
import type { Prl } from './sprm.ts';
import { upgradeBorder, upgradePrls } from './word6.ts';

const upgraded = (...bytes: number[]): readonly (readonly [string, readonly number[]])[] =>
  upgradePrls(Uint8Array.from(bytes)).map(({ code, value }) => [code.toString(16), [...value]]);

describe('formatting of Word 6 and 95', () => {
  it('gets the codes of Word 97', () => {
    expect(upgraded(85, 1, 99, 24, 0)).toEqual([['835', [1]], ['4a43', [24, 0]]]);
  });
  it('sets a font for both kinds of Latin text', () => {
    expect(upgraded(93, 3, 0)).toEqual([['4a4f', [3, 0]], ['4a51', [3, 0]]]);
  });
  it('steps over what means nothing now', () => {
    expect(upgraded(6, 1, 73, 1, 2, 3, 5, 1)).toEqual([['2403', [1]]]);
  });
  it('stops at a code that it does not know, and at a value that is cut off', () => {
    expect(upgraded(5, 1, 250, 5, 2)).toEqual([['2403', [1]]]);
    expect(upgraded(5, 1, 17, 9)).toEqual([['2403', [1]]]);
  });
  it('raises and lowers text, by a signed byte', () => {
    expect(upgraded(101, 0xfa)).toEqual([['4845', [0xfa, 0xff]]]);
  });
  it('gives borders a width in eighths of a point', () => {
    expect(upgradeBorder(1 | (1 << 3) | (2 << 6) | (4 << 11))).toEqual([6, 1, 2, 4]);
    expect(upgradeBorder(0)).toEqual([0, 0, 0, 0]);
  });
  it('gives cells the size they have now', () => {
    const [[code, value] = ['', []]] = upgraded(190, 16, 0, 1, 0, 0, 100, 0, 1, 0, ...Array<number>(8).fill(0));
    expect([code, value.length, value.slice(0, 7)]).toEqual(['d608', 25, [1, 0, 0, 100, 0, 2, 0]]);
  });
});

describe('numbers that paragraphs have of their own', () => {
  const paragraph = (level: number, before: string, after: string, bits: number, format = 0): Prl[] => {
    const value = new Uint8Array(52);
    value.set([format, before.length, after.length, bits, 0, 0, 0xff, 0xff, 0, 0, 1, 0]);
    value.set(Array.from(before + after, (character) => character.charCodeAt(0)), 20);
    return [{ code: 0xc63e, value }, { code: 0x2460, value: Uint8Array.of(level) }];
  };

  it('become a list, whose levels can include the number above', () => {
    const numbers = new AutoNumbers([]), one = paragraph(10, '', '.', 8), two = paragraph(2, '.', '', 12);
    (one[0]!.value as Uint8Array).set([104, 1, 40], 12);
    expect([one, two, two, one].map((prls) => numbers.next(prls))).toEqual([0, 1, 1, 0].map((level) => ({ list: { id: '1', level } })));
    const { listDefinitions, lists } = numbers.result();
    expect(lists).toEqual({ 1: { definition: '0' } });
    expect(listDefinitions['0']!.levels.map(({ format, text }) => [format, text])).toEqual([['decimal', '%1.'], ['decimal', '%1.%2']]);
    expect(listDefinitions['0']!.levels[0]!.room).toEqual({ width: 18, distance: 2 });
  });
  it('bring what stands after the number above, where a level has nothing before its own', () => {
    const numbers = new AutoNumbers([]);
    for (const prls of [paragraph(1, '', '.', 4), paragraph(2, '', '', 4), paragraph(4, '.', '', 4), paragraph(5, '', ')', 0)]) numbers.next(prls);
    expect(numbers.result().listDefinitions['0']!.levels.map(({ text }) => text)).toEqual(['%1.', '%1.%2', '', '%1.%2.%4', '%5)']);
  });
  it('go on in one that looks different, though not for its indent', () => {
    const numbers = new AutoNumbers([]), one = paragraph(10, '', '.', 8), two = paragraph(2, '.', '', 12), indented = paragraph(2, '.', '', 12), other = paragraph(2, '.', ')', 12);
    indented[0]!.value.set([0xd0, 2], 12);
    expect([one, two, indented, other, one].map((prls) => numbers.next(prls)?.list?.id)).toEqual(['1', '1', '1', '2', '1']);
    expect(numbers.result().lists['2']).toMatchObject({ definition: '0', overrides: { 1: { level: { text: '%1.%2)' } } } });
  });
  it('may be described by the style', () => {
    const [description, level] = paragraph(10, '', '.', 8), numbers = new AutoNumbers([], new Map([['List', [description!]]]));
    expect(numbers.next([level!], 'List')).toEqual({ list: { id: '1', level: 0 } });
    expect(numbers.next([level!])).toBeUndefined();
  });
  it('begin again after a paragraph without one', () => {
    const numbers = new AutoNumbers([]), one = paragraph(10, '', ')', 8);
    expect([one, [], one].map((prls) => numbers.next(prls)?.list?.id)).toEqual(['1', undefined, '2']);
  });
  it('go on after a paragraph whose number is only not shown, which has room for it', () => {
    const numbers = new AutoNumbers([]), one = paragraph(10, '', '.', 8), skipped = paragraph(12, '', '.', 8);
    skipped[0]!.value.set([0x68, 1], 12);
    expect([one, skipped, one].map((prls) => numbers.next(prls))).toEqual([{ list: { id: '1', level: 0 } }, { room: 18 }, { list: { id: '1', level: 0 } }]);
  });
  it('are those of the styles for headings, which go on through the document, and for bullets', () => {
    const [description, level] = paragraph(1, '', '.', 8), first = [description!, level!], second = paragraph(2, '.', '', 12), bullet = paragraph(11, '\xb7', '', 8, 11);
    const none: Prl = { code: 0x2460, value: Uint8Array.of(0) }, skipped: Prl = { code: 0x2460, value: Uint8Array.of(12) };
    const numbers = new AutoNumbers([], new Map([['One', first], ['Two', second], ['More', second], ['Bullet', bullet], ['Plain', [...bullet, none]]]));
    const style = (name: string, basedOn?: string): Style => ({ type: 'paragraph', name, ...(basedOn && { basedOn }) });
    const styles = numbers.withLists({ One: style('One'), Two: style('Two'), More: style('More', 'Two'), Bullet: style('Bullet'), Plain: style('Plain', 'Bullet'), Normal: style('Normal') });
    expect(Object.values(styles).map(({ paragraph: props }) => props?.list)).toEqual([{ id: '1', level: 0 }, { id: '1', level: 1 }, undefined, { id: '2', level: 0 }, null, undefined]);
    expect([numbers.next([], 'One'), numbers.next([]), numbers.next(first), numbers.next([], 'Two'), numbers.next([], 'Bullet')]).toEqual([undefined, undefined, { list: { id: '3', level: 0 } }, undefined, undefined]);
    expect([numbers.next([none], 'One'), numbers.next([skipped], 'Bullet')]).toEqual([{ list: null }, { list: null, room: 0 }]);
    expect(numbers.result().listDefinitions['0']!.levels.map(({ text, style: of }) => [text, of])).toEqual([['%1.', 'One'], ['%1.%2', 'Two']]);
  });
  it('are not ended by bullets', () => {
    const numbers = new AutoNumbers([]), one = paragraph(10, '', '.', 8), outline = paragraph(1, '', ')', 8), bullet = paragraph(11, '\xb7', '', 8, 11);
    expect([one, bullet, one, outline, bullet, one, outline].map((prls) => numbers.next(prls)?.list?.id)).toEqual(['1', '2', '1', '3', '2', '4', '3']);
  });
  it('go on down the columns of a table', () => {
    const numbers = new AutoNumbers([]), one = paragraph(10, '', '.', 8);
    const cell = (column: number | undefined, prls: Prl[]): string | undefined => {
      numbers.column(column);
      return numbers.next(prls)?.list?.id;
    };
    expect([cell(0, one), cell(1, []), cell(0, one), cell(1, one), cell(0, one), cell(undefined, one), cell(0, one)]).toEqual(['1', undefined, '1', '2', '1', '3', '4']);
  });
  it('do not begin again for the number of a font that is not there', () => {
    const numbers = new AutoNumbers([]), one = paragraph(10, '', '.', 8), other = paragraph(10, '', '.', 8);
    other[0]!.value.set([1, 0x80], 6);
    expect([one, other].map((prls) => numbers.next(prls)?.list?.id)).toEqual(['1', '1']);
  });
  it('take bullets from the font that is named', () => {
    const numbers = new AutoNumbers([{ name: 'Times', charset: 0, info: {} }, { name: 'Symbol', charset: 2, info: {} }]), bullet = paragraph(11, '\xb7', '', 8, 11);
    bullet[0]!.value.set([1, 0], 6);
    numbers.next(bullet);
    expect(numbers.result().listDefinitions['0']!.levels[0]).toMatchObject({ format: 'bullet', text: '\uf0b7', character: { font: { latin: 'Symbol' } } });
  });
});
