// Compares how things look in what we read from a .doc and in what we read from LibreOffice's conversion of it to .docx, with
// all that styles and defaults say taken in: `./dev node test/doc-looks-against-docx.corpus.ts <directory of conversions>
// [part of a path] [--every <n>] [--from <n>] [--examples <n>]`. Says for each property how often the two agree.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { DocumentError } from '../src/core/error.ts';
import { equal } from '../src/core/equal.ts';
import { isParagraph, type Paragraph } from '../src/core/text/text.ts';
import { doc } from '../src/word/doc/index.ts';
import { docx } from '../src/word/docx/index.ts';
import type { Table, WordDocument } from '../src/word/model.ts';
import { resolveParagraph, resolveRun, resolveTable, type Place } from '../src/word/resolve/index.ts';
import { corpus } from '../tools/documents.ts';
import { LAB } from '../tools/corpus/source.ts';

const { values: { every = '1', from = '0', examples = '3' }, positionals: [conversions = '', wanted = ''] } = parseArgs({
  allowPositionals: true, options: { every: { type: 'string' }, from: { type: 'string' }, examples: { type: 'string' } },
});

// What it means if something is not said: LibreOffice says it all the same.
const USUAL: Readonly<Record<string, unknown>> = {
  'paragraph.rtl': false, 'paragraph.widowControl': true, 'paragraph.tabs': [], 'paragraph.indentStart': 0, 'paragraph.indentEnd': 0, 'paragraph.indentFirst': 0, 'paragraph.spaceBefore': 0,
  'paragraph.spaceAfter': 0, 'paragraph.align': 'start', 'paragraph.lineSpacing': { multiple: 1 }, 'paragraph.indentEndChars': 0, 'paragraph.snapToGrid': true, 'character.color': { auto: true }, 'character.size': 10,
  'character.sizeComplex': 10, 'section.formProtected': false, 'section.start': 'nextPage', 'section.direction': 'horizontal', 'section.pageNumbers': { format: 'decimal' },
  'table.align': 'start', 'table.indent': 0, 'table.rtl': false, 'cell.borders': {},
};
// What it has its own ways with: hyphens and headers of pages that are not used, languages, the grid, widths that are to be found out.
const LEFT_OUT: ReadonlySet<string> = new Set([
  'paragraph.suppressHyphens', 'paragraph.snapToGrid', 'paragraph.autoSpaceNumbers', 'paragraph.adjustRightIndent', 'character.snapToGrid', 'character.sizeComplex', 'paragraph.formatChange', 'character.languageEastAsian', 'character.languageComplex', 'character.noProof', 'character.kerning', 'section.headerDistance',
  'section.footerDistance', 'section.paper', 'section.rtl', 'section.grid', 'section.headers', 'section.footers', 'table.layout', 'table.look', 'table.borders', 'cell.width', 'table.width',
]);

interface Tally { same: number; readonly others: string[]; different: number }
const tallies = new Map<string, Tally>();
function compare(kind: string, ours: object, theirs: object, where: string): void {
  for (const key of new Set([...Object.keys(ours), ...Object.keys(theirs)])) {
    if (key === 'extra' || key === 'style' || key === 'list' || key === 'section') continue;
    const name = `${kind}.${key}`;
    if (LEFT_OUT.has(name)) continue;
    const [a, b] = [ours, theirs].map((side) => plain(name, rounded(side[key as keyof typeof side] ?? USUAL[name]))), tally = tallies.get(name) ?? { same: 0, others: [], different: 0 };
    tallies.set(name, tally);
    if (equal(a, b)) { tally.same++; continue; }
    tally.different++;
    const example = `${where}: ${JSON.stringify(a)} | ${JSON.stringify(b)}`;
    if (tally.others.length < Number(examples) && !tally.others.some((other) => other.split(':')[0] === where.split(':')[0])) tally.others.push(example.slice(0, 260));
  }
}
// Lines that are not there, and tabs that are cleared, are the same as none; LibreOffice writes black for the automatic color
// of a line, and mixes the two colors of a pattern.
const line = (value: unknown): unknown => {
  const { style, width } = (value ?? {}) as { style?: string; width?: number };
  return style === undefined || style === 'none' ? undefined : { style, width };
};
function plain(name: string, value: unknown): unknown {
  if (name.endsWith('.borders')) return Object.fromEntries(Object.entries(value ?? {}).map(([side, own]) => [side, line(own)]).filter(([, own]) => own));
  if (/\.border/.test(name)) return line(value);
  if (name.endsWith('.shading')) { const { pattern, fill } = (value ?? {}) as { pattern?: string; fill?: unknown }; return pattern === undefined || pattern === 'clear' ? fill : 'pattern'; }
  if (name === 'paragraph.tabs') return (value as { at: number; align?: string }[]).filter(({ at, align }) => align !== 'clear' && at !== 0);
  return name === 'character.font' ? { latin: (value as { latin?: string } | undefined)?.latin?.split(';')[0] } : value;
}
// Twips and halves of a point come out a little different.
function rounded(value: unknown): unknown {
  if (typeof value === 'number') return Math.round(value * 5) / 5;
  if (Array.isArray(value)) return value.map(rounded);
  return value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).filter(([key]) => key !== 'extra').map(([key, inner]) => [key, rounded(inner)])) : value;
}

interface Look { readonly text: string; readonly paragraph: object; readonly runs: ReadonlyMap<number, object> }
interface Looks { readonly paragraphs: Look[]; readonly tables: { readonly props: object; readonly cells: object[] }[] }
function looksOf(document: WordDocument): Looks {
  const looks: Looks = { paragraphs: [], tables: [] };
  const paragraph = ({ props, content }: Paragraph, place?: Place): void => {
    const resolved = resolveParagraph(document, props, place), runs = new Map<number, object>();
    let text = '';
    for (const { text: own, props: look } of content) {
      if (own?.trim()) runs.set(text.length, resolveRun(document, look, resolved).props);
      text += own ?? '';
    }
    looks.paragraphs.push({ text, paragraph: resolved.props, runs });
  };
  const blocks = (list: WordDocument['body']['blocks'], place?: Place): void => {
    for (const block of list) {
      if (isParagraph(block)) paragraph(block, place);
      else if (block.type === 'table') {
        const table = block as unknown as Table, resolved = resolveTable(document, table, place), cells: object[] = [];
        looks.tables.push({ props: resolved.props, cells });
        table.rows.forEach((row, r) => row.cells.forEach((cell, c) => {
          const own = resolved.rows[r]?.cells[c];
          if (own) cells.push(own.props);
          blocks(cell.content.blocks, own?.place);
        }));
      }
    }
  };
  blocks(document.body.blocks);
  return looks;
}

let compared = 0, number = 0;
for (const { path, format, sha256, password } of await corpus()) {
  const converted = join(conversions, `${sha256.slice(0, 12)}.docx`);
  if ((format !== 'doc' && format !== 'dot') || !path.includes(wanted) || !existsSync(converted) || (number++ + Number(from)) % Number(every)) continue;
  try {
    const ours = await doc.read!(readFileSync(join(LAB, 'corpus', path)), password === undefined ? {} : { password }), theirs = await docx.read!(readFileSync(converted));
    const [a, b] = [looksOf(ours), looksOf(theirs)], name = path.split('/').at(-1)!;
    // Only where both have the same paragraphs.
    if (a.paragraphs.length !== b.paragraphs.length || a.tables.length !== b.tables.length) continue;
    compared++;
    a.paragraphs.forEach((one, i) => {
      const other = b.paragraphs[i]!;
      if (one.text !== other.text) return;
      compare('paragraph', one.paragraph, other.paragraph, `${name}: ${one.text.slice(0, 20)}`);
      for (const [at, look] of one.runs) { const theirs = other.runs.get(at); if (theirs) compare('character', look, theirs, `${name}: ${one.text.slice(at, at + 20)}`); }
    });
    a.tables.forEach((table, i) => {
      compare('table', table.props, b.tables[i]!.props, `${name}: table ${i}`);
      if (table.cells.length === b.tables[i]!.cells.length) table.cells.forEach((cell, c) => { compare('cell', cell, b.tables[i]!.cells[c]!, `${name}: table ${i} cell ${c}`); });
    });
    compare('section', ours.section, theirs.section, name);
  } catch (error) {
    if (!(error instanceof DocumentError)) console.log(path, String(error).slice(0, 200));
  }
}
console.log({ compared });
for (const [name, { same, different, others }] of [...tallies].sort(([, a], [, b]) => b.different - a.different)) if (different) console.log(`${name}: ${same} same, ${different} different\n${others.map((other) => `    ${other}`).join('\n')}`);
