// Where Word's pages began, as it says itself: it leaves a mark in the file for each (w:lastRenderedPageBreak). And where ours
// begin, counted in the same way: by the letters of the body before them.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isZip, readZip } from '../src/core/package/zip.ts';
import { isParagraph, type Block, type RichText } from '../src/core/text/text.ts';
import type { WordLayout } from '../src/word/layout/index.ts';
import type { Cursor, PageStart } from '../src/word/layout/types.ts';
import type { Table, WordDocument } from '../src/word/model.ts';

const TOKENS = new RegExp('<(/?)(w:txbxContent|mc:Fallback|w:del|w:moveFrom|w:lastRenderedPageBreak|w:p|w:tr|w:tc|w:t)(?=[\\s/>])([^>]*)>'
  + '(?:([^<]*)</w:t>)?', 'g');

export interface WordPages {
  readonly text: string;                   // of the body, without spaces
  readonly starts: readonly number[];      // so many letters are before each page but the first
  readonly inside: ReadonlySet<number>;    // those of them that are in the middle of a paragraph
  readonly expected: number;               // how many pages there are
  readonly xml: string;
}

// What Word's pages began with, from the XML itself: no reader keeps that.
export function wordPages(data: Uint8Array): WordPages | string {
  if (!isZip(data)) return 'not a package';
  const files = readZip(data), decode = (name: string): string => new TextDecoder().decode(files.get(name)?.read());
  const app = decode('docProps/app.xml'), xml = decode('word/document.xml');
  if (!/<Application>Microsoft (Office )?Word<\/Application>/.test(app) || !xml) return 'not by Word';
  const expected = Number(/<Pages>(\d+)<\/Pages>/.exec(app)?.[1] ?? 0);
  if (!expected) return 'no count of pages';
  let text = '', skip = 0;
  const ends = new Set([0]), starts: number[] = [], rows: { marks: number; most: number }[] = [];
  // A row that breaks has a mark in each of its cells: only the cell that goes on the furthest tells of new pages.
  const isNew = (): boolean => rows.toReversed().every((row) => ++row.marks > row.most && (row.most = row.marks) > 0);
  for (const [token, closing, name, , content] of xml.matchAll(TOKENS)) {
    if (name === 'w:t') { if (!skip && !token.startsWith('</')) text += clean(unescape(content ?? '')); }
    else if (name === 'w:lastRenderedPageBreak') { if (!skip && isNew() && starts.at(-1) !== text.length) starts.push(text.length); }
    else if (name === 'w:p') { if (!skip && token.endsWith('/w:p>')) ends.add(text.length); }
    else if (name === 'w:tr') { if (closing) rows.pop(); else rows.push({ marks: 0, most: 0 }); }
    else if (name === 'w:tc') { if (rows.length) rows.at(-1)!.marks = 0; }
    else if (!token.endsWith('/>')) skip += closing ? -1 : 1;
  }
  return { text, starts, inside: new Set(starts.filter((at) => !ends.has(at))), expected, xml: xml + decode('word/styles.xml') + decode('word/theme/theme1.xml') };
}

const unescape = (text: string): string => text.replace(/&(lt|gt|amp|quot|apos);/g, (_, name: string) =>
  ({ lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" })[name]!).replace(/&#(x?)([\da-f]+);/gi, (_, hex, code) =>
  String.fromCodePoint(parseInt(code, hex ? 16 : 10)));
const clean = (text: string): string => text.replace(/[\s\p{C}\u00ad]/gu, '');

const index = JSON.parse(readFileSync(join(import.meta.dirname, '../tools/reference/fonts.json'), 'utf8')) as { families: object;
  aliases: Record<string, { kind: string }> };
const same = new Set([...Object.keys(index.families), ...Object.keys(index.aliases).filter((name) =>
  index.aliases[name]!.kind === 'metric')].map((name) => name.toLowerCase()));
export const sameMetrics = (name: string): boolean => same.has(name.toLowerCase()) || /^(symbol|wingdings|webdings)/i.test(name);
export const fontsOf = (xml: string): string[] => {
  const themed = ['major', 'minor'].filter((role) => new RegExp(`w:asciiTheme="${role}`).test(xml)).map((role) =>
    new RegExp(`<a:${role}Font>.*?<a:latin typeface="([^"]*)"`, 's').exec(xml)?.[1] ?? 'Times New Roman');
  return [...new Set([...themed, ...[...xml.matchAll(/w:ascii="([^"]*)"/g)].map(([, name]) => name!)])];
};

// ---- our pages ----

export const textOf = (text: RichText): string => {
  let result = '';
  for (const { content } of piecesOf(text)) result += content;
  return result;
};

// The text of the body as Word's marks are counted in, with where each paragraph is.
function* piecesOf(text: RichText): Generator<{ readonly block: number; readonly offset: number; readonly content: string }> {
  for (const [index, block] of text.blocks.entries()) {
    if (isParagraph(block)) {
      let offset = 0;
      for (const { text: own, props } of block.content) {
        if (own !== undefined && !props.deleted && !props.movedFrom) yield { block: index, offset, content: clean(own) };
        offset += own?.length ?? 1;
      }
    } else if (block.type === 'table') {
      for (const { cells } of (block as unknown as Table).rows) for (const cell of cells) yield { block: index, offset: 0,
        content: textOf(cell.content) };
    }
  }
}

export const startsOf = ({ pages, document }: WordLayout): number[] => {
  const lengthBefore = lengthsOf(document);
  return pages.filter((page) => !page.blank).map(({ start }) => lengthBefore(start));
};

// How many letters of a document are before a page.
export function lengthsOf({ body }: WordDocument): (start: Pick<PageStart, 'at' | 'tables'>) => number {
  const { blocks } = body, before = new Float64Array(blocks.length + 1);
  for (const { block, content } of piecesOf(body)) before[block + 1]! += content.length;
  for (let i = 0; i < blocks.length; i++) before[i + 1]! += before[i]!;
  return (start) => {
    const at = start.tables?.[0] ?? start.at;          // Word's mark is in the table, not in the text beside it
    return before[at.block]! + (blocks[at.block] ? lengthBefore(blocks[at.block]!, at) : 0);
  };
}

// How much text of a block is before a cursor in it. Of a broken row the first cell that goes on counts, which may be a
// merged one that began further up.
function lengthBefore(block: Block, at: Cursor): number {
  let length = 0, after = 0;
  if (isParagraph(block)) {
    let offset = 0;
    for (const { text, props } of block.content) {
      if (text !== undefined && !props.deleted && !props.movedFrom && offset < (at.offset ?? 0)) length += clean(text.slice(0,
        at.offset! - offset)).length;
      offset += text?.length ?? 1;
    }
  } else if (block.type === 'table') {
    const { rows } = block as unknown as Table;
    for (const [r, { cells }] of rows.entries()) {
      for (const [c, { content }] of cells.entries()) {
        const from = at.cells?.find((rest) => rest.row === r && rest.cell === c)?.from, whole = textOf(content).length;
        if (from) {
          const own = textOf({ ...content, blocks: content.blocks.slice(0, from.block) }).length + (content.blocks[from.block]
            ? lengthBefore(content.blocks[from.block]!, from) : 0);
          if (own < whole) return length + after + own;
        }
        if (r < (at.row ?? 0)) length += whole;
        else after += whole;
      }
      if (r === at.row) break;
    }
    if (at.cells?.some((rest) => rest.row === at.row)) length += after; // all text of the row is on the page before
  }
  return length;
}
