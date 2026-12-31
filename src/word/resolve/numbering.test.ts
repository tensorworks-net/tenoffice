import { expect, test } from 'vitest';
import { NO_LIST } from '../../core/text/properties.ts';
import { embedded, paragraph, richText, run, type Block, type Inline, type Paragraph } from '../../core/text/text.ts';
import { createDocument } from '../create.ts';
import type { FieldStart, ListLevel, Table, WordDocument } from '../model.ts';
import { labelsOf, type TextLabels } from './numbering.ts';

const level = (text: string, more: Partial<ListLevel> = {}): ListLevel => ({ start: 1, format: 'decimal', text, ...more });
const DEFINITIONS: WordDocument['listDefinitions'] = {
  legal: { levels: [level('%1.'), level('%1.%2'), level('%1.%2.%3')] },
  sections: { levels: [level('%1.')], restartAfterBreak: true },
  zeros: { levels: [level('%1.', { format: 'upperRoman' }), level('%1.%2', { format: 'decimalZero', legal: true })] },
  mixed: { levels: [level('%1)', { format: 'upperRoman' }), level('%1.%2', { format: 'lowerLetter' }), level('%1.%2.%3', { legal: true })] },
  bullets: { levels: [level('\uf0b7', { format: 'bullet' })] },
  going: { levels: [level('%1.'), level('%2.', { restart: 0 }), level('%3.', { restart: 1 })] },
};

const at = (id: string, index: number): Block => paragraph('x', { list: { id, level: index } });
function numbers(blocks: readonly Block[], lists: WordDocument['lists'], more: Partial<WordDocument> = {}): (string | undefined)[] {
  const document = createDocument(blocks, { listDefinitions: DEFINITIONS, lists, ...more });
  const { paragraphs } = labelsOf(document, document.body);
  return blocks.map((_, index) => paragraphs.get(index)?.text);
}

test('levels count for themselves and start again below a higher one', () => {
  const list = { a: { definition: 'legal' } };
  expect(numbers([at('a', 0), at('a', 1), at('a', 1), at('a', 2), at('a', 0), at('a', 1)], list)).toEqual(['1.', '1.1', '1.2', '1.2.1', '2.', '2.1']);
});

test('levels that were skipped count as begun', () => {
  expect(numbers([at('a', 2), at('a', 1)], { a: { definition: 'legal' } })).toEqual(['1.1.1', '1.2']);
});

test('formats, and legal numbering that overrules them', () => {
  expect(numbers([at('a', 0), at('a', 1), at('a', 2)], { a: { definition: 'mixed' } })).toEqual(['I)', 'I.a', '1.1.1']);
});

test('a level may go on through higher ones, or restart after certain ones only', () => {
  const list = { a: { definition: 'going' } };
  expect(numbers([at('a', 0), at('a', 1), at('a', 2), at('a', 0), at('a', 1), at('a', 2), at('a', 1), at('a', 2)], list)).toEqual(['1.', '1.', '1.', '2.', '2.', '1.', '3.', '2.']);
});

test('lists of one definition share its count, unless one says where to start', () => {
  const lists = { a: { definition: 'legal' }, b: { definition: 'legal' }, c: { definition: 'legal', overrides: { 0: { start: 5 } } } };
  expect(numbers([at('a', 0), at('b', 0), at('c', 0), at('c', 0), at('a', 0)], lists)).toEqual(['1.', '2.', '5.', '6.', '7.']);
});

test('bullets, and paragraphs that are in no list', () => {
  expect(numbers([at('a', 0), paragraph('x'), paragraph('x', { list: null }), at('nowhere', 0)], { a: { definition: 'bullets' } })).toEqual(['\uf0b7', undefined, undefined, undefined]);
});

test('a style may name the list, and a paragraph another level of it', () => {
  const styles = { Item: { type: 'paragraph', name: 'Item', paragraph: { list: { id: 'a', level: 0 } } } } as const;
  const blocks = [paragraph('x', { style: 'Item' }), paragraph('x', { style: 'Item', list: { id: '', level: 1 } }), paragraph('x', { style: 'Item', list: null }), paragraph('x', { style: 'Item', list: NO_LIST })];
  expect(numbers(blocks, { a: { definition: 'legal' } }, { styles })).toEqual(['1.', '1.1', undefined, undefined]);
});

test('the end of a section alone has no number', () => {
  const end = (...content: Inline[]): Block => ({ type: 'paragraph', props: { list: { id: 'a', level: 0 }, section: {} }, content }) as Paragraph;
  const blocks = [at('a', 0), end(), at('a', 0), end(embedded({ type: 'bookmarkStart' })), end(run('x')), at('a', 0)];
  expect(numbers(blocks, { a: { definition: 'legal' } })).toEqual(['1.', undefined, '2.', undefined, '3.', '4.']);
});

test('a list may begin again in every section', () => {
  const end = (id: string): Block => paragraph('x', { list: { id, level: 0 }, section: {} });
  const lists = { a: { definition: 'sections' }, b: { definition: 'legal' } };
  expect(numbers([at('a', 0), end('a'), at('a', 0), at('b', 0), end('b'), at('b', 0)], lists)).toEqual(['1.', '2.', '1.', '1.', '2.', '3.']);
});

test('legal numbering leaves the zero of 01', () => {
  expect(numbers([at('a', 0), at('a', 1)], { a: { definition: 'zeros' } })).toEqual(['I.', '1.01']);
});

test('Word uses list restart limits for placeholders and omits placeholders in a literal bullet', () => {
  const listDefinitions = { latin: { levels: [level('%1.', { format: 'upperLetter', start: 780 })] },
    bullet: { levels: [level('•%1', { format: 'bullet' })] } };
  const lists = { a: { definition: 'latin' }, b: { definition: 'bullet' } };
  expect(numbers([at('a', 0), at('a', 0), at('b', 0)], lists, { listDefinitions })).toEqual(['Z'.repeat(30) + '.', 'A.', '•']);
});

test('a paragraph whose mark has been deleted belongs to the next and does not count', () => {
  const deleted = paragraph('x', { list: { id: 'a', level: 0 } }, { deleted: { author: 'Me' } });
  expect(numbers([at('a', 0), deleted, at('a', 0)], { a: { definition: 'legal' } }).filter((_, i) => i !== 1)).toEqual(['1.', '2.']);
});

test('each knows the paragraph it is under, also over a level that was left out', () => {
  const document = createDocument([at('a', 0), at('a', 2), at('a', 2), at('a', 0)], { listDefinitions: DEFINITIONS, lists: { a: { definition: 'legal' } } }), { paragraphs } = labelsOf(document, document.body);
  expect([0, 1, 2, 3].map((index) => paragraphs.get(index)!.under?.text)).toEqual([undefined, '1.', '1.', undefined]);
});

test('the same paragraph twice gets two numbers', () => {
  const same = at('a', 0);
  expect(numbers([same, same], { a: { definition: 'legal' } })).toEqual(['1.', '2.']);
});

test('the covered cells of a vertical merge do not advance the list in the visible cells', () => {
  const row = (merge: 'start' | 'continue') => ({ props: {}, cells: [{ props: { merge }, content: richText([at('a', 0)]) }] });
  const table: Block & Table = { type: 'table', block: true, props: {}, columns: [100], rows: [row('start'), row('continue'), row('continue'), row('start'), row('continue')] };
  const document = createDocument([table, at('a', 0)], { listDefinitions: DEFINITIONS, lists: { a: { definition: 'legal' } } });
  const { paragraphs, tables } = labelsOf(document, document.body);
  expect(tables.get(0)!.map(([cell]) => cell?.paragraphs.get(0)?.text)).toEqual(['1.', undefined, undefined, '2.', undefined]);
  expect(paragraphs.get(1)?.text).toBe('3.');
});

test('lists go on through tables, and are numbered again when the text changes', () => {
  const cell = (...blocks: Block[]) => ({ props: {}, content: richText(blocks) });
  const table: Block & Table = { type: 'table', block: true, props: {}, columns: [100, 100], rows: [{ props: {}, cells: [cell(at('a', 0)), cell(paragraph('x'))] }, { props: {}, cells: [cell(paragraph('x')), cell(at('a', 0))] }] };
  const document = createDocument([at('a', 0), table, at('a', 0)], { listDefinitions: DEFINITIONS, lists: { a: { definition: 'legal' } } });
  const texts = ({ paragraphs, tables }: TextLabels): unknown[] => [[...paragraphs.values()].map(({ text }) => text), [...tables.values()].map((rows) => rows.map((row) => row.map((inner) => inner && texts(inner)[0])))];
  expect(texts(labelsOf(document, document.body))).toEqual([['1.', '4.'], [[[['2.'], undefined], [undefined, ['3.']]]]]);
  expect(labelsOf(document, document.body)).toBe(labelsOf({ ...document, comments: {} }, document.body));
  const shorter = { ...document, body: richText(document.body.blocks.slice(1)) };
  expect(texts(labelsOf(shorter, shorter.body))[0]).toEqual(['3.']);
});

test('numbers are carried over an edit that does not touch them, and counted again after others', () => {
  const lists = { a: { definition: 'legal' } }, cell = (block: Block) => ({ props: {}, content: richText([block]) });
  const table = (block: Block): Block => ({ type: 'table', block: true, props: {}, columns: [9], rows: [{ props: {}, cells: [cell(block)] }] }) as Block;
  const start = Array.from({ length: 300 }, (_, i) => (i % 50 === 7 ? table(at('a', 1)) : i % 3 ? paragraph(`text ${i}`) : at('a', i % 2)));
  const document = createDocument(start, { listDefinitions: DEFINITIONS, lists }), before = labelsOf(document, document.body);
  const replaced = (from: number, count: number, ...blocks: Block[]) => [labelsOf(document, richText(start.toSpliced(from, count, ...blocks))), labelsOf(createDocument('', { listDefinitions: { ...DEFINITIONS }, lists }), richText(start.toSpliced(from, count, ...blocks)))] as const;
  expect(labelsOf(document, richText(start.with(100, paragraph('typed'))))).toBe(before);
  expect(labelsOf(document, richText(start.with(120, paragraph('typed', { list: { id: 'a', level: 0 } }))))).toBe(before);
  const edits: [number, number, ...Block[]][] = [[100, 1, paragraph('a'), paragraph('b')], [100, 3], [99, 2, paragraph('x'), at('a', 1)], [99, 1, at('a', 0)], [57, 1, table(paragraph('x'))], [58, 1, table(at('a', 2))], [0, 0, at('a', 0)], [300, 0, at('a', 0)], [0, 300, at('a', 0)]];
  for (const [from, count, ...blocks] of edits) {
    const [carried, counted] = replaced(from, count, ...blocks);
    expect(carried).toEqual(counted);
  }
});

const field = (instruction: string): Inline[] => [embedded({ type: 'fieldStart', instruction } as FieldStart), embedded({ type: 'fieldEnd' })];
function fieldsOf(blocks: readonly (string | Paragraph)[], more: Partial<WordDocument> = {}): string[] {
  const made = blocks.map((block) => (typeof block === 'string' ? paragraph(block.split(/(\{[^}]*\})/).filter(Boolean).flatMap((part) => (part.startsWith('{') ? field(part.slice(1, -1)) : [run(part)]))) : block));
  const document = createDocument(made, more), { fields } = labelsOf(document, document.body);
  return made.map((_, index) => [...fields.get(index)?.values() ?? []].join(' '));
}

test('LISTNUM: the examples of the standard', () => {
  expect(fieldsOf(['following functions: {LISTNUM NumberDefault \\l 3 \\s 1} Get approval. {LISTNUM} Arrange. {LISTNUM} Hire.'])).toEqual(['i) ii) iii)']);
  expect(fieldsOf(['{LISTNUM} {LISTNUM} test {LISTNUM} test2 {LISTNUM} {LISTNUM}'])).toEqual(['1) a) i) ii) iii)']);
  expect(fieldsOf(['{LISTNUM LegalDefault}', '{LISTNUM LegalDefault} {LISTNUM LegalDefault} x', '{LISTNUM LegalDefault \\l 2}', '{LISTNUM OutlineDefault}'])).toEqual(['1.', '2. 2.1.', '2.2.', 'I.']);
});

test('LISTNUM goes on with the list of its paragraph, or one that has the name', () => {
  const lists = { listDefinitions: { ...DEFINITIONS, named: { levels: [level('(%1)')], name: 'Mine' } }, lists: { a: { definition: 'legal' }, b: { definition: 'named' } } };
  const numbered = (...content: Inline[]): Paragraph => paragraph(content, { list: { id: 'a', level: 0 } });
  expect(fieldsOf([numbered(run('x '), ...field('LISTNUM'), run(' y '), ...field('LISTNUM')), numbered(...field('LISTNUM Mine')), '{LISTNUM}', '{LISTNUM Mine}'], lists)).toEqual(['1.1 1.2', '2.1', '2.2', '(1)']);
});

test('AUTONUM and its kin count by headings', () => {
  const heading = (level: number, instruction: string): Paragraph => paragraph([...field(instruction), run('x')], { style: `Heading${level}` });
  expect(fieldsOf(['{AUTONUM}', '{AUTONUM \\* Arabic \\s :}', '{AUTONUM \\* ROMAN}', '{AUTONUMLGL \\e}'])).toEqual(['1.', '2:', 'III.', '4']);
  expect(fieldsOf([heading(1, 'AUTONUMLGL'), heading(2, 'AUTONUMLGL'), heading(2, 'AUTONUMLGL'), '{AUTONUMLGL}', heading(1, 'AUTONUMLGL')])).toEqual(['1.', '1.1.', '1.2.', '1.2.1.', '2.']);
  expect(fieldsOf([heading(1, 'AUTONUMOUT'), heading(2, 'AUTONUMOUT'), heading(2, 'AUTONUMOUT'), heading(1, 'AUTONUMOUT')])).toEqual(['I.', 'A.', 'B.', 'II.']);
});

test('a document that defines no lists gets numbers all the same, each of its lists beginning anew', () => {
  expect(numbers([at('2', 0), at('1', 0), at('1', 0), at('2', 0), at('1', 1)], {})).toEqual(['1.', '1.', '2.', '3.', '1.']);
  expect(numbers([at('2', 0)], { a: { definition: 'legal' } })).toEqual([undefined]);
});
