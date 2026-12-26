// What somebody finds after pasting, as lines to read: `# ` before headings, lists with their numbers and two blanks for each
// level, tables with | between the cells, [links](https://…), ![pictures] and **what is bold**. An empty paragraph is an empty line.
import type { Drawing, DrawingTable } from '../../src/core/drawing/model.ts';
import { bulletNumber } from '../../src/core/drawing/paint/numbering.ts';
import type { CharacterProps } from '../../src/core/text/properties.ts';
import { isParagraph, isRichText, type Inline, type RichText } from '../../src/core/text/text.ts';
import { formatAt } from '../../src/sheets/format.ts';
import type { Workbook } from '../../src/sheets/model.ts';
import { formatValue } from '../../src/sheets/number/index.ts';
import { cellName, parseRange } from '../../src/sheets/refs.ts';
import type { Presentation } from '../../src/slides/model.ts';
import type { InlineDrawing, Table, WordDocument } from '../../src/word/model.ts';
import { labelsOf, resolveParagraph, resolveRun, type TextLabels } from '../../src/word/resolve/index.ts';

type Look = (props: CharacterProps) => CharacterProps;

// Pieces that look the same are one, so that a word in several pieces is still a word.
function lineOf(content: readonly Inline[], look: Look): string {
  const pieces: { text: string; readonly marks: string; readonly link?: string }[] = [];
  for (const { text, embed, props } of content) {
    const drawing = embed?.type === 'drawing' ? (embed as InlineDrawing).drawing : undefined, said = text ?? (drawing ? pictureOf(drawing) : '');
    const { bold, italic, strike, underline, script, link } = look(props), to = link ? link.url ?? `#${link.anchor}` : undefined;
    const marks = [bold && '**', italic && '*', strike && strike !== 'none' && '~~', underline && underline !== 'none' && !to && '__', script === 'super' && '^', script === 'sub' && '~'].filter(Boolean).join(' '), last = pieces.at(-1);
    if (last?.marks === marks && last.link === to) last.text += said;
    else if (said) pieces.push({ text: said, marks, ...(to && { link: to }) });
  }
  return pieces.map(({ text, marks, link }) => {
    const [before, after] = [marks.split(' ').join(''), marks.split(' ').reverse().join('')], all = text.trim() ? `${before}${text}${after}` : text;
    return link ? `[${all}](${link})` : all;
  }).join('').replaceAll('\v', '\\\n').replaceAll('\t', '→').replaceAll('\u00a0', '°');
}

const pictureOf = ({ type, description, frame }: Drawing): string => `![${description ?? type}${frame ? ` ${Math.round(frame.width)}×${Math.round(frame.height)}` : ''}]`;
const spanOf = (columns = 1, rows = 1): string => (columns > 1 || rows > 1 ? ` (${columns}×${rows})` : '');

// ---- a document ----

export function outlineOfWord(document: WordDocument): string {
  const linesOf = ({ blocks }: RichText, labels: TextLabels | undefined): string[] => blocks.flatMap((block, i): string[] => {
    if (block.type === 'table') return tableOf(block as Table, labels?.tables.get(i));
    if (!isParagraph(block)) return [];
    const resolved = resolveParagraph(document, block.props), label = labels?.paragraphs.get(i), line = lineOf(block.content, (own) => resolveRun(document, own, resolved).props), level = resolved.props.outlineLevel;
    const isHeading = level !== undefined && level < 9;
    return [`${label ? `${'  '.repeat(label.numbers.length - 1)}${label.text.replace(/[\uf000-\uf0ff·]/g, '•')} ` : ''}${isHeading ? `${'#'.repeat(level + 1)} ` : ''}${isHeading ? line.replaceAll('**', '') : line}`];
  });
  const tableOf = ({ rows }: Table, labels: readonly (readonly (TextLabels | undefined)[])[] | undefined): string[] => rows.map(({ cells }, r) => `| ${cells.map(({ props, content }, c) => {
    if (props.merge === 'continue') return '^';
    let high = 1;
    const at = cells.slice(0, c).reduce((sum, { props: { span = 1 } }) => sum + span, 0);
    if (props.merge === 'start') for (const { cells: below } of rows.slice(r + 1)) {
      let column = 0;
      if (below.find(({ props: { span = 1 } }) => { column += span; return column > at; })?.props.merge !== 'continue') break;
      high++;
    }
    return linesOf(content, labels?.[r]?.[c]).join(' / ') + spanOf(props.span, high);
  }).join(' | ')} |`);
  return linesOf(document.body, labelsOf(document, document.body)).join('\n');
}

// ---- a sheet ----

export function outlineOfSheet(workbook: Workbook): string {
  const sheet = workbook.sheets[0]!, { grid, merges = [], links = [], drawings = [] } = sheet, lines: string[] = [];
  for (const [row, column, { value }] of grid.cells()) {
    const name = cellName(row, column), format = formatAt(workbook, sheet, row, column), font = (format.font ?? {}) as CharacterProps;
    const text = isRichText(value) ? value.blocks.filter(isParagraph).map(({ content }) => lineOf(content, (props) => ({ ...font, ...props }))).join('\\\n') : lineOf([{ text: formatValue(value, format.number).text.replaceAll('\n', '\v'), props: font }], (props) => props), link = links.find(({ range }) => { const area = parseRange(range); return area?.top === row && area.left === column; })?.link;
    const merge = merges.map((range) => parseRange(range)!).find(({ top, left }) => top === row && left === column);
    if (text || merge) lines.push(`${name}: ${'  '.repeat(format.align?.indent ?? 0)}${link ? `[${text}](${link.url ?? `#${link.anchor}`})` : text}${merge ? spanOf(merge.right - merge.left + 1, merge.bottom - merge.top + 1) : ''}`);
  }
  return [...lines, ...drawings.map(({ drawing }) => pictureOf(drawing))].join('\n');
}

// ---- a slide ----

export function outlineOfSlide({ slides: [slide] }: Presentation): string {
  return slide!.shapes.map((shape) => (shape.type === 'table' ? tableOnSlide(shape.table) : shape.type === 'shape' && shape.text ? textOnSlide(shape.text) : pictureOf(shape))).join('\n---\n');
}

// Numbers go on where the paragraphs of a level follow each other, with nothing but deeper ones between them.
function textOnSlide({ blocks }: RichText): string {
  const counts: { readonly kind: string; value: number }[] = [];
  return blocks.filter(isParagraph).map(({ content, props: { bullet, level = 0 } }) => {
    const kind = `${bullet?.scheme} ${bullet?.start}`, before = counts[level];
    counts.length = Math.min(counts.length, level);
    if (bullet?.type === 'number') counts[level] = { kind, value: before?.kind === kind ? before.value + 1 : bullet.start ?? 1 };
    const sign = bullet?.type === 'number' ? bulletNumber(bullet.scheme!, counts[level]!.value) : bullet?.type === 'character' ? bullet.text : undefined;
    return `${'  '.repeat(level)}${sign ? `${sign} ` : ''}${lineOf(content, (props) => props)}`;
  }).join('\n');
}

const tableOnSlide = ({ rows }: DrawingTable): string => rows.map(({ cells }) => `| ${cells.map(({ text, merged, columnSpan, rowSpan }) =>
  (merged ? '^' : textOnSlide(text).replaceAll('\n', ' / ') + spanOf(columnSpan, rowSpan))).join(' | ')} |`).join('\n');
