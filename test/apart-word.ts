// A long text that people write in for days (apart.ts): sentences and paragraphs, other words for some, paragraphs and rows elsewhere.
// Every word says what it belongs to and which it is of that, so what is torn apart shows.
import type { Path } from '../src/core/document/op.ts';
import type { TextSelection } from '../src/core/text/edit/index.ts';
import { blockStarts, isParagraph, paragraph, plainText, richText, type Block } from '../src/core/text/text.ts';
import * as word from '../src/word/edit/index.ts';
import { moveParagraphs } from '../src/word/edit/document/index.ts';
import * as tables from '../src/word/edit/tables/index.ts';
import type { Table, TableCell, WordDocument } from '../src/word/model.ts';
import { createDocument } from '../src/word/index.ts';
import { readWords, twice, wordsOf, type Person, type Trade, type Word } from './apart.ts';

const cell = (text: string): TableCell => ({ props: {}, content: richText(text) });
const table = (name: string, rows: number): Table => ({
  type: 'table', block: true, columns: [100, 100, 100, 100], props: {},
  rows: Array.from({ length: rows }, (_, i) => ({ props: {}, cells: wordsOf(`${name}${i}`, 4).map(cell) })),
});
function original(): WordDocument {
  const blocks: Block[] = [];
  for (let i = 0; i < 300; i++) {
    if (i % 15 === 0) blocks.push(paragraph(wordsOf(`head${i}`, 3).join(' '), { outlineLevel: 0 }));
    if (i % 60 === 30) blocks.push(table(`t${'abcdefg'[Math.floor(i / 60)]}x`, 12));
    blocks.push(paragraph(wordsOf(`o${i}`, 24).join(' ')));
  }
  return createDocument(blocks);
}

type Writer = Person<WordDocument>;
const BODY = ['body'];

// One of the paragraphs: where it begins, and its mark.
interface Line { readonly from: number; readonly to: number; readonly index: number }
function lineOf(who: Writer): Line {
  const { body } = who.document, starts = blockStarts(body);
  return who.pick(body.blocks.flatMap((block, index) => (isParagraph(block) ? { from: starts[index]!, to: starts[index + 1]! - 1, index } : [])))!;
}
function someWords(who: Writer, most: number): TextSelection | undefined {
  const { from, index } = lineOf(who), found = [...linesOf(who.document)[index]!.matchAll(/\S+/g)];
  const first = who.roll(found.length), last = found[Math.min(found.length - 1, first + who.roll(most))];
  return last && word.select(BODY, from + found[first]!.index, from + last.index + last[0].length);
}
function type(who: Writer, path: Path, offset: number, count: number, before = ''): void {
  for (const [i, text] of wordsOf(who.thing(), count).entries()) {
    const written = `${i ? ' ' : before}${text}`;
    who.do(word.typeText(who.document, word.select(path, offset), written));
    offset += written.length;
  }
}
// The first cell of a row in one of the tables.
function rowOf(who: Writer): { readonly path: Path; readonly row: number; readonly rows: number; readonly selection: TextSelection } | undefined {
  const { body } = who.document, starts = blockStarts(body), found = who.pick(body.blocks.flatMap((block, i) => (isTable(block) ? { block, at: starts[i]! } : [])));
  if (!found) return undefined;
  const { length: rows } = found.block.rows, row = who.roll(rows), path = [...BODY, found.at, 'rows'];
  return { path, row, rows, selection: word.select([...path, row, 'cells', 0, 'content'], 0) };
}

export const writing: Trade<WordDocument> = {
  original, edit: (document, options) => word.editDocument(document, options),
  habits: {
    'a sentence at the end': [30, (who) => type(who, BODY, lineOf(who).to, 4 + who.roll(8), ' ')],
    'a paragraph': [15, (who) => {
      const { to } = lineOf(who);
      who.do(word.enter(who.document, word.select(BODY, to)));
      type(who, BODY, to + 1, 6 + who.roll(12));
    }],
    'a word instead of some': [20, (who) => {
      const words = someWords(who, 3);
      if (words) who.do(word.typeText(who.document, words, `${who.thing()}.0`));
    }],
    'some words gone': [8, (who) => { const words = someWords(who, 6); if (words) who.do(word.deleteSelection(who.document, words)); }],
    'bold': [10, (who) => { const words = someWords(who, 6); if (words) who.do(word.toggleText(who.document, words, 'bold')); }],
    'a paragraph gone': [4, (who) => { const { from, to } = lineOf(who); who.do(word.deleteSelection(who.document, word.select(BODY, from, to + 1))); }],
    'a paragraph elsewhere': [5, (who) => {
      const { from, to } = lineOf(who);
      who.do(word.drop(who.document, word.select(BODY, from, to + 1), { path: BODY, offset: lineOf(who).from }));
    }],
    'a paragraph up or down': [3, (who) => who.do(moveParagraphs(who.document, word.select(BODY, lineOf(who).from), who.roll(2) ? 1 : -1))],
    'a list': [2, (who) => who.do(word.toggleList(who.document, word.select(BODY, lineOf(who).from), 'bullet'))],
    'a row': [6, (who) => {
      const at = rowOf(who);
      if (!at) return;
      who.do(tables.insertRows(who.document, at.selection));
      wordsOf(who.thing(), 4).forEach((text, i) => who.do(word.typeText(who.document, word.select([...at.path, at.row + 1, 'cells', i, 'content'], 0), text)));
    }],
    'a row gone': [2, (who) => { const at = rowOf(who); if (at) who.do(tables.deleteRows(who.document, at.selection)); }],
    'a row elsewhere': [2, (who) => { const at = rowOf(who); if (at) who.do(tables.moveRows(who.document, at.selection, who.roll(at.rows))); }],
    'a table sorted': [1, (who) => { const at = rowOf(who); if (at) who.do(tables.sort(who.document, at.selection, [{ column: who.roll(4) }])); }],
    'undone': [6, (who) => who.undo()],
  },
  things: (document) => linesOf(document).flatMap((line) => readWords(line).map(({ text }) => text)),
  odd(document) {
    const { blocks } = document.body, lines = linesOf(document), words = lines.map(readWords);
    const known = (line: readonly Word[]): string[] => [...new Set(line.map(({ thing }) => thing))];
    const counted = Map.groupBy(words.flat(), ({ thing }) => thing), sentences = new Map(words.flatMap((line, i) => known(line).map((thing) => [thing, i])));
    const isTorn = (thing: string): boolean => {
      const at = words.flatMap((line, i) => line.flatMap((word, j) => (word.thing === thing ? { i, j } : [])));
      return at.some(({ i, j }, n) => n > 0 && (i !== at[n - 1]!.i || j < at[n - 1]!.j));
    };
    const rows = blocks.flatMap((block) => (isTable(block) ? block.rows.map(({ cells }) => cells.map(({ content }) => plainText(content).trim())) : []));
    return {
      'sentences in several paragraphs, or in another order': [...counted.keys()].filter(isTorn).map((thing) => `${thing}: ${lines[sentences.get(thing)!]}`),
      'words without a space between': lines.filter((line) => /\.\d+[a-z]/.test(line)),
      'rows of several': rows.filter((cells) => known(cells.flatMap(readWords)).length > 1).map((cells) => cells.join(' | ')),
      'in rows twice': twice(rows.flat().filter(Boolean)),
      'rows with nothing in some cells': rows.filter((cells) => cells.some((text) => !text)).map((cells) => cells.join(' | ')),
      'empty paragraphs': blocks.flatMap((block, i) => (isParagraph(block) && !lines[i]!.trim() ? [`behind ${lines[i - 1] ?? 'nothing'}`] : [])),
    };
  },
};

const isTable = (block: Block): block is Table => block.type === 'table';
// Of what is no paragraph, nothing.
const linesOf = ({ body }: WordDocument): string[] => body.blocks.map((block) => (isParagraph(block) ? plainText({ ...body, blocks: [block] }) : ''));
