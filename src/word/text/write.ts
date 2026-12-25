// Writes plain text that can be read: lists have their numbers and are indented, tables are drawn with lines, and notes stand
// at the end with a number where they belong.
import type { WriteOptions } from '../../core/document/document.ts';
import { symbolText } from '../../core/fonts/symbols.ts';
import { child, elements, parseXml, textContent, type XmlElement } from '../../core/package/xml.ts';
import { isWide } from '../../core/text/unicode/line-break.ts';
import { isParagraph, type Embed, type Inline, type Paragraph, type RichText } from '../../core/text/text.ts';
import { tellLosses } from './losses.ts';
import type { InlineDrawing, MathEmbed, Note, Ruby, Table, WordDocument } from '../model.ts';
import { labelsOf, resolveParagraph, resolveRun, resolveTable, type Label, type Place, type TextLabels } from '../resolve/index.ts';
import { drawingsIn } from '../walk.ts';

export interface WriteTextOptions extends WriteOptions {
  readonly lineEnd?: '\n' | '\r\n';
  readonly encoding?: 'utf-8' | 'utf-16le';
  readonly mark?: boolean;                 // begin with a byte order mark
  readonly width?: number;                 // of tables, in characters: longer lines in them are broken
}

const WIDTH = 96, INDENT = 4, NARROWEST = 3, NOWHERE: Place = {};

export function write(document: WordDocument, { lineEnd = '\n', encoding = 'utf-8', mark = encoding === 'utf-16le', width = WIDTH, onWarning }: WriteTextOptions = {}): Uint8Array<ArrayBuffer> {
  tellLosses(document, onWarning, ['looks', 'pictures', 'shapes', 'objects', 'comments', 'headers', 'sections', 'revisions', 'controls', 'fields', 'parts']);
  const text = `${mark ? '\ufeff' : ''}${plainLines(document, document.body, width).join(lineEnd)}${lineEnd}`;
  if (encoding === 'utf-8') return new TextEncoder().encode(text);
  const units = new Uint8Array(text.length * 2), view = new DataView(units.buffer);
  for (let i = 0; i < text.length; i++) view.setUint16(i * 2, text.charCodeAt(i), true);
  return units;
}

// Any text of a document, for the clipboard as well.
export function plainLines(document: WordDocument, text: RichText, width = WIDTH): string[] {
  const writer = new PlainWriter(document), lines = writer.blocks(text, width, NOWHERE, labelsOf(document, text));
  return [...lines, ...writer.notes(width)];
}

class PlainWriter {
  readonly #document: WordDocument;
  readonly #notes: { readonly mark: string; readonly note: Note }[] = [];
  readonly #counts = { footnote: 0, endnote: 0 };

  constructor(document: WordDocument) {
    this.#document = document;
  }

  blocks({ blocks }: RichText, width: number, place: Place, labels: TextLabels | undefined): string[] {
    return blocks.flatMap((block, i) => (isParagraph(block) ? this.#paragraph(block, place, labels?.paragraphs.get(i)) : block.type === 'table' ? this.#table(block as unknown as Table, width, place, labels?.tables.get(i)) : []));
  }

  notes(width: number): string[] {
    const lines: string[] = [];
    for (let i = 0; i < this.#notes.length; i++) { // a note may have others
      const { mark, note: { content } } = this.#notes[i]!, [first = '', ...rest] = this.blocks(content, width, NOWHERE, labelsOf(this.#document, content));
      lines.push(...(i ? [] : ['', '']), `${mark} ${first.trimStart()}`, ...rest);
    }
    return lines;
  }

  #paragraph(block: Paragraph, place: Place, label: Label | undefined): string[] {
    const paragraph = resolveParagraph(this.#document, block.props, place), boxes: string[] = [];
    let text = '';
    for (const inline of block.content) {
      const { props } = resolveRun(this.#document, inline.props, paragraph);
      if (props.hidden || inline.props.deleted || inline.props.movedFrom) continue;
      text += inline.text === undefined ? this.#embed(inline.embed!, inline, boxes) : props.font?.symbol ? symbolText(props.font.symbol, inline.text) : inline.text;
    }
    const written = text.replace(/\u00ad/g, '').replace(/\x0e/g, '\f').split('\v');
    if (label && label.text + text) {
      const { font } = label.level.character ?? {}, sign = label.picture !== undefined ? '•' : label.level.format === 'bullet' && label.text === 'o' ? '◦' : symbolText(font?.symbol ?? font?.latin ?? '', label.text), indent = ' '.repeat(INDENT * (paragraph.props.list?.level ?? 0));
      const start = sign ? `${indent}${sign} ` : indent;
      return [...written.map((line, i) => (i ? ' '.repeat(start.length) : start) + line), ...boxes];
    }
    return [...written, ...boxes];
  }

  #embed(embed: Embed, { props }: Inline, boxes: string[]): string {
    switch (embed.type) {
      case 'footnote': case 'endnote': {
        const note = embed as Note, own = note.mark, mark = `[${own || (embed.type === 'endnote' ? 'e' : '') + String(++this.#counts[embed.type])}]`;
        this.#notes.push({ mark, note });
        return mark;
      }
      case 'drawing': {
        const { drawing } = embed as InlineDrawing;
        for (const shape of drawingsIn(drawing)) if (shape.type === 'shape' && shape.text) boxes.push(...this.blocks(shape.text, WIDTH, NOWHERE, labelsOf(this.#document, shape.text)).filter((line) => line.trim()));
        return drawing.description && !drawing.decorative ? `[${drawing.description.replace(/\s+/g, ' ')}]` : '';
      }
      case 'math': return linearMath(embed as MathEmbed);
      case 'ruby': return `${this.#inline((embed as Ruby).base, boxes)}(${this.#inline((embed as Ruby).text, boxes)})`;
      case 'positionedTab': return '\t';
      case 'clearingBreak': return '\v';
      default: return '';
    }
  }
  #inline({ blocks }: RichText, boxes: string[]): string {
    return blocks.map((block) => (isParagraph(block) ? block.content.map((inline) => inline.text ?? this.#embed(inline.embed!, inline, boxes)).join('') : '')).join(' ');
  }

  // ---- tables ----

  #table(table: Table, width: number, place: Place, labels: readonly (readonly (TextLabels | undefined)[])[] | undefined): string[] {
    const resolved = resolveTable(this.#document, table, place), count = Math.max(1, table.columns.length, ...table.rows.map(({ props, cells }) => cells.reduce((sum, cell) => sum + (cell.props.span ?? 1), props.columnsBefore ?? 0)));
    // What each cell says, one that goes on from above being empty.
    const rows = table.rows.map(({ props, cells }, r) => {
      let at = props.columnsBefore ?? 0;
      return cells.map(({ props: { span = 1, merge }, content }, c) => {
        const from = at;
        at += span;
        return { from, to: Math.min(count, at), below: merge === 'continue', lines: merge === 'continue' ? [] : this.blocks(content, Math.max(20, Math.floor(width / cells.length) - 3), resolved.rows[r]!.cells[c]!.place, labels?.[r]?.[c]) };
      });
    });
    const widths = fit(rows, count, width), inside = (from: number, to: number): number => widths.slice(from, to).reduce((sum, each) => sum + each + 3, -3);
    const rule = (above: (typeof rows)[number] | undefined, below: (typeof rows)[number] | undefined): string => {
      const line = Array.from({ length: count }, (_, i) => {
        const isOpen = below?.some((cell) => cell.below && i >= cell.from && i < cell.to);
        return (isOpen ? ' ' : '-').repeat(widths[i]! + 2);
      });
      const crosses = (i: number): boolean => i === 0 || i === count || [above, below].some((row) => row?.some(({ from, to }) => from === i || to === i));
      return `${line.map((part, i) => `${crosses(i) ? '+' : part[0]!}${part}`).join('')}+`;
    };
    const result = [rule(undefined, rows[0])];
    rows.forEach((row, r) => {
      const cells = row.map((cell) => ({ ...cell, lines: cell.lines.flatMap((line) => wrap(line.replace(/\t/g, ' '), Math.max(NARROWEST, inside(cell.from, cell.to)))) }));
      const height = Math.max(1, ...cells.map(({ lines }) => lines.length));
      for (let i = 0; i < height; i++) {
        let line = '', at = 0;
        const gap = (to: number): void => { if (to > at) line += `| ${' '.repeat(inside(at, to))} `; at = to; };
        for (const { from, to, lines } of cells) {
          gap(from);
          line += `| ${pad(lines[i] ?? '', inside(from, to))} `;
          at = to;
        }
        gap(count);
        result.push(`${line}|`);
      }
      result.push(rule(row, rows[r + 1]));
    });
    return result;
  }
}

// ---- measures ----

const columnsOf = (text: string): number => { let count = 0; for (const letter of text) count += /\p{M}/u.test(letter) ? 0 : isWide(letter.codePointAt(0)!) && !/[\uff61-\uffdc]/.test(letter) ? 2 : 1; return count; };
const pad = (text: string, width: number): string => text + ' '.repeat(Math.max(0, width - columnsOf(text)));

interface CellText { readonly from: number; readonly to: number; readonly lines: readonly string[] }

// How wide the columns are: as their text needs, but if that is too much the widest are made narrower.
function fit(rows: readonly (readonly CellText[])[], count: number, width: number): number[] {
  const widths = Array.from({ length: count }, () => 1);
  for (const span of [1, 2]) {
    for (const row of rows) {
      for (const { from, to, lines } of row) {
        if ((to - from === 1) !== (span === 1) || to <= from) continue;
        const needed = Math.max(0, ...lines.map(columnsOf)) - widths.slice(from, to).reduce((sum, each) => sum + each + 3, -3);
        for (let i = 0, left = needed; left > 0; i++, left--) widths[from + (i % (to - from))]!++;
      }
    }
  }
  const room = Math.max(count * NARROWEST, width - count * 3 - 1);
  for (let total = widths.reduce((sum, each) => sum + each, 0); total > room; total--) widths[widths.indexOf(Math.max(...widths))]!--;
  return widths;
}

function wrap(line: string, width: number): string[] {
  if (columnsOf(line) <= width) return [line];
  const result: string[] = [];
  let now = '';
  for (const word of line.split(/(?<=\s)/)) {
    if (columnsOf(now + word.trimEnd()) <= width) { now += word; continue; }
    if (now.trim()) result.push(now.trimEnd());
    now = word;
    while (columnsOf(now.trimEnd()) > width) {
      let end = 0, used = 0;
      for (const letter of now) { const more = columnsOf(letter); if (used + more > width) break; used += more; end += letter.length; }
      result.push(now.slice(0, end || 1));
      now = now.slice(end || 1);
    }
  }
  return now.trim() || !result.length ? [...result, now.trimEnd()] : result;
}

// ---- formulas ----

// In one line, the way they are typed: a/b, x^2.
export function linearMath({ omml }: Pick<MathEmbed, 'omml'>): string {
  const arg = (element: XmlElement, name: string): string => { const found = child(element, `m:${name}`); return found ? all(found) : ''; };
  const group = (text: string): string => (/^(\p{L}|[\p{N}.,]+)?$/u.test(text) ? text : `(${text})`);
  const sign = (element: XmlElement, name: string, otherwise: string): string => child(element, `m:${element.name.slice(2)}Pr`, `m:${name}`)?.attributes['m:val'] ?? otherwise;
  const one = (element: XmlElement): string => {
    switch (element.name) {
      case 'm:r': return [...elements(element, 'm:t')].map(textContent).join('');
      case 'm:f': return `${group(arg(element, 'num'))}/${group(arg(element, 'den'))}`;
      case 'm:sSup': return `${group(arg(element, 'e'))}^${group(arg(element, 'sup'))}`;
      case 'm:sSub': return `${group(arg(element, 'e'))}_${group(arg(element, 'sub'))}`;
      case 'm:sSubSup': return `${group(arg(element, 'e'))}_${group(arg(element, 'sub'))}^${group(arg(element, 'sup'))}`;
      case 'm:sPre': return `_${group(arg(element, 'sub'))}^${group(arg(element, 'sup'))} ${arg(element, 'e')}`;
      case 'm:rad': return arg(element, 'deg') ? `√(${arg(element, 'deg')}&${arg(element, 'e')})` : `√${group(arg(element, 'e'))}`;
      case 'm:nary': { const [sub, sup] = [arg(element, 'sub'), arg(element, 'sup')]; return `${sign(element, 'chr', '∫')}${sub && `_${group(sub)}`}${sup && `^${group(sup)}`} ${arg(element, 'e')}`; }
      case 'm:d': return `${sign(element, 'begChr', '(')}${[...elements(element, 'm:e')].map(all).join(sign(element, 'sepChr', '|'))}${sign(element, 'endChr', ')')}`;
      case 'm:func': return `${arg(element, 'fName')} ${group(arg(element, 'e'))}`;
      case 'm:limLow': return `${arg(element, 'e')}_${group(arg(element, 'lim'))}`;
      case 'm:limUpp': return `${arg(element, 'e')}^${group(arg(element, 'lim'))}`;
      case 'm:m': return `[${[...elements(element, 'm:mr')].map((row) => [...elements(row, 'm:e')].map(all).join(' & ')).join('; ')}]`;
      case 'm:eqArr': return [...elements(element, 'm:e')].map(all).join('; ');
      default: return element.name.endsWith('Pr') ? '' : all(element);
    }
  };
  const all = (element: XmlElement): string => [...elements(element)].map(one).join('');
  try {
    return all(parseXml(omml));
  } catch {
    return '';
  }
}
