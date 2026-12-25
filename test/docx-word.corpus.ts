// The corpus has files made to be difficult, with what Word itself wrote after it had opened each: `x.docx` and
// `x-word365.docx`. Who reads the one as Word does finds the same text with the same look in both. `./dev node
// test/docx-word.corpus.ts [part of a path] [--lines <n>]` says where that is not so.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { parseArgs } from 'node:util';
import type { CharacterProps, Revision, Shading } from '../src/core/text/properties.ts';
import { isParagraph, isRichText, type Embed, type RichText } from '../src/core/text/text.ts';
import { DEFAULT_SECTION } from '../src/word/docx/section.ts';
import { docx } from '../src/word/docx/index.ts';
import type { BookmarkStart, ControlStart, Table, WordDocument } from '../src/word/model.ts';
import { labelsOf, resolveParagraph, resolveRun, resolveTable, type Place, type TextLabels } from '../src/word/resolve/index.ts';
import { LAB } from '../tools/corpus/source.ts';

const { values: { lines: shown }, positionals: [wanted = ''] } = parseArgs({ allowPositionals: true, options: { lines: { type: 'string', default: '3' } } });
const RESULT = /(<fieldStart [^>]*>)[^<]*/g; // which test/fields.corpus.ts compares
const CORPUS = join(LAB, 'corpus'), WORD = /-word(365|20\d\d)\.docx$/;

// A document as lines, one for each paragraph, with its look as it finally is.
function look(document: WordDocument): string[] {
  const lines: string[] = [];
  // Without what depends on the computer Word ran on: languages, and the fonts it takes for the scripts of others. That
  // something is off is as good as nothing.
  const character = ({ noProof: _1, language: _2, languageEastAsian: _3, languageComplex: _4, style: _5, font, ...props }: CharacterProps): unknown =>
    ({ ...Object.fromEntries(Object.entries(props).filter(([key, value]) => value !== 'none' && !(key === 'color' && isAuto(value)) && !(key === 'shading' && isAuto((value as Shading).fill)) && !(key === 'highlight' && isAuto(value))).map(([key, value]) => [key, isRevision(value) ? { ...value, date: value.date?.slice(0, 16), utc: undefined } : value])),
      font: font?.latin ?? 'Times New Roman' });
  const add = (text: RichText, indent: string, place?: Place, labels: TextLabels | undefined = labelsOf(document, text)): void => {
    for (const [index, block] of text.blocks.entries()) {
      if (!isParagraph(block)) {
        if (block.type === 'table') addTable(block as unknown as Table, indent, place, labels?.tables.get(index));
        else lines.push(`${indent}<${block.type}>`);
        continue;
      }
      const resolved = resolveParagraph(document, block.props, place), runs: { text: string; look: string }[] = [], inside: RichText[] = [];
      for (const { text: letters, embed, props } of block.content) {
        const style = JSON.stringify(sorted(character(resolveRun(document, props, resolved).props))), last = runs.at(-1);
        const content = letters ?? describe(embed!, inside);
        if (last?.look === style) last.text += content;
        else if (content) runs.push({ text: content, look: style });
      }
      const { style: _, list, ...props } = resolved.props, label = labels?.paragraphs.get(index);
      lines.push(`${indent}${label ? `(${label.text}) ` : list ? '(…) ' : ''}${JSON.stringify(sorted(props))} | ${runs.map((run) => `${JSON.stringify(run.text.replace(RESULT, '$1'))} ${run.look}`).join(' | ')}`);
      for (const text of inside) add(text, `${indent}  `);
    }
  };
  const addTable = (table: Table, indent: string, place?: Place, labels?: readonly (readonly (TextLabels | undefined)[])[]): void => {
    const { props, rows } = resolveTable(document, table, place), { style: _, look: _look, ...own } = props;
    // The rows say how the table is aligned too, and one that is has no indent.
    lines.push(`${indent}table ${JSON.stringify(sorted({ ...own, ...(own.align && { indent: 0 }), ...(own.width === 'auto' && { width: undefined }) }))}`);
    for (const [r, row] of rows.entries()) {
      lines.push(`${indent}row ${JSON.stringify(sorted({ ...row.props, align: undefined }))}`);
      for (const [c, cell] of row.cells.entries()) {
        lines.push(`${indent} cell ${JSON.stringify(sorted(cell.props))}`);
        add(table.rows[r]!.cells[c]!.content, `${indent}  `, cell.place, labels?.[r]?.[c]);
      }
    }
  };
  add(document.body, '');
  lines.push(`section ${JSON.stringify(sorted({ columns: { count: 1, gap: 36 }, ...document.section, headers: undefined, footers: undefined }))}`);
  for (const kind of ['headers', 'footers'] as const) {
    for (const [name, id] of Object.entries(document.section[kind] ?? {})) {
      lines.push(`${kind} ${name}`);
      add(document.headers[id as string]!, '  ');
    }
  }
  return lines;
}

const isAuto = (value: unknown): boolean => typeof value === 'object' && value !== null && 'auto' in value;
const isRevision = (value: unknown): value is Revision => typeof value === 'object' && value !== null && 'author' in value;

function describe(embed: Embed, inside: RichText[]): string {
  if (embed.type === 'bookmarkEnd' || (embed.type === 'bookmarkStart' && /^_(GoBack$|Ref\d)/.test((embed as BookmarkStart).name))) return ''; // Word sets some itself
  if (embed.type === 'controlStart' && (embed as ControlStart).kind === 'customXml') return ''; // which Word drops
  const { type, id: _, ...rest } = embed as Embed & Record<string, unknown>, { drawing } = rest as { drawing?: Record<string, unknown> };
  for (const text of [rest['content'], drawing?.['text']]) if (isRichText(text)) inside.push(text);
  if (drawing) return `<${drawing['type']} ${JSON.stringify(drawing['frame'])}>`;
  const plain = Object.entries(rest).filter(([key, value]) => typeof value !== 'object' && key !== 'dirty');
  return `<${type} ${JSON.stringify(Object.fromEntries(plain))}>`;
}

const sorted = (value: unknown): unknown => (typeof value !== 'object' || value === null ? typeof value === 'number' ? Math.round(value * 100) / 100 : value
  : Array.isArray(value) ? value.map(sorted)
  : Object.fromEntries(Object.entries(value).filter(([key, inner]) => key !== 'extra' && key !== 'exceptions' && inner !== undefined && inner !== false && inner !== 0).sort(([a], [b]) => (a < b ? -1 : 1)).map(([key, inner]) => [key, sorted(inner)])));

const pairs = readdirSync(CORPUS, { recursive: true, encoding: 'utf8' }).filter((path) => WORD.test(path) && path.includes(wanted) && existsSync(join(CORPUS, path.replace(WORD, '.docx')))).sort();
const counts = { pairs: pairs.length, same: 0, different: 0, refused: 0 };
for (const path of pairs) {
  const [ours, words] = await Promise.all([path.replace(WORD, '.docx'), path].map(async (path) => {
    try { return look(await docx.read!(readFileSync(join(CORPUS, path)), {})); } catch (error) { return String(error); }
  }));
  if (typeof ours === 'string' || typeof words === 'string') {
    counts.refused++;
    console.log(`${relative('docx4j/docx4j-core-tests/src/test/resources', path)}\n  refused: ${typeof ours === 'string' ? ours : ''} / ${typeof words === 'string' ? words : ''}`);
    continue;
  }
  const none = `section ${JSON.stringify(sorted({ columns: { count: 1, gap: 36 }, ...DEFAULT_SECTION }))}`; // that is up to Word's language
  const wrong = [...Array(Math.max(ours!.length, words!.length)).keys()].filter((i) => ours![i] !== words![i] && ours![i] !== none);
  if (!wrong.length) { counts.same++; continue; }
  counts.different++;
  console.log(relative('docx4j/docx4j-core-tests/src/test/resources', path) + `  (${ours!.length} and ${words!.length} lines)`);
  for (const i of wrong.slice(0, Number(shown))) console.log(`  ours: ${near(ours![i], words![i])}\n  Word: ${near(words![i], ours![i])}`);
}
console.log(counts);

// From a little before the two part.
function near(line: string | undefined, other: string | undefined): string {
  if (line === undefined) return '(nothing)';
  let from = 0;
  while (from < line.length && line[from] === other?.[from]) from++;
  return from > 90 ? `…${line.slice(from - 70, from + 130)}` : line.slice(0, 220);
}
