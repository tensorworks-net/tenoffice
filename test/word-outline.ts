// A Word document as lines of text, one to a paragraph, for people and scripts to compare: what the text is, with its
// objects as tags, and what is said about it.
import type { CharacterProps } from '../src/core/text/properties.ts';
import { isParagraph, type Embed, type RichText } from '../src/core/text/text.ts';
import type { Drawing } from '../src/core/drawing/model.ts';
import type { FieldStart, InlineDrawing, Note, Table, WordDocument } from '../src/word/model.ts';

export interface OutlineOptions {
  readonly props?: boolean;                // say how things are formatted
  readonly newer?: boolean;                // say what .doc has not: content controls, headers with names
}

// Properties by their names, so that two that say the same look the same.
const sorted = (value: unknown): unknown => (value && typeof value === 'object' && !Array.isArray(value) ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1))) : value);
const json = (value: unknown): string => JSON.stringify(value, (key, inner: unknown) => (key === 'section' || key === 'extra' ? undefined : typeof inner === 'number' ? Math.round(inner * 100) / 100 : sorted(inner)));

export function outline(document: WordDocument, options: OutlineOptions = {}): string {
  const lines: string[] = [], { props = true, newer = true } = options;
  const character = (own: CharacterProps): string => (props && Object.keys(own).length ? json(own) : '');

  const drawing = (shape: Drawing, indent: string): string => {
    const { frame } = shape, box = frame ? ` ${Math.round(frame.width)}x${Math.round(frame.height)}` : '';
    if (shape.type === 'group') return `<group${box} ${shape.children.map((child) => drawing(child, indent)).join('')}>`;
    const inner = shape.type === 'shape' && shape.text ? `{${nested(shape.text, indent)}}` : '';
    return `<drawing ${shape.type}${shape.type === 'object' ? ` ${shape.program}` : ''}${box}${inner}>`;
  };
  const nested = (text: RichText, indent: string): string => {
    const from = lines.length;
    write(text, `${indent}  `);
    return `\n${lines.splice(from).join('\n')}\n${indent}`;
  };
  const embed = (inner: Embed, indent: string): string => {
    if (!newer && inner.type.startsWith('control')) return '';
    switch (inner.type) {
      case 'fieldStart': return `[${(inner as FieldStart).instruction.replace(/[\x13-\x15]/g, '|')}: `;
      case 'fieldEnd': return ']';
      case 'footnote': case 'endnote': return `<${inner.type}${(inner as Note).mark === undefined ? '' : ` "${(inner as Note).mark}"`}${nested((inner as Note).content, indent)}>`;
      case 'drawing': return drawing((inner as InlineDrawing).drawing, indent) + (props && (inner as InlineDrawing).anchor ? json((inner as InlineDrawing).anchor) : '');
      default: { const { type, id: _, block: __, ...rest } = inner as Embed & { id?: string }; return `<${type}${Object.keys(rest).length ? ` ${json(rest)}` : ''}>`; }
    }
  };
  function write(text: RichText, indent = ''): void {
    for (const block of text.blocks) {
      if (isParagraph(block)) {
        const content = block.content.map(({ text: run, embed: inner, props: own }) => (run === undefined ? embed(inner!, indent) : `${character(own)}${props ? `"${run.replace(/[\x00-\x1f]/g, (char) => `\\x${char.charCodeAt(0)}`)}"` : run}`)).join('');
        lines.push(`${indent}${props ? `¶${json(block.props)} ` : ''}${content}`);
        if (block.props.section && props) lines.push(`${indent}=== ${json(block.props.section)}`);
      } else if (block.type === 'table') {
        const { props: own, columns, rows } = block as Table;
        lines.push(`${indent}<table${props ? ` ${json(own)} ${json(columns)}` : ''}>`);
        for (const row of rows) {
          lines.push(`${indent}<row${props ? ` ${json(row.props)}` : ''}>`);
          for (const cell of row.cells) {
            lines.push(`${indent}<cell${props ? ` ${json(cell.props)}` : ''}>`);
            write(cell.content, `${indent}  `);
          }
        }
        lines.push(`${indent}</table>`);
      } else {
        const object = embed(block, indent);
        if (object) lines.push(indent + object);
      }
    }
  }

  write(document.body);
  if (props) lines.push(`=== ${json(document.section)}`);
  for (const [id, text] of Object.entries(document.headers)) { lines.push(newer ? `-- ${id}` : '-- header'); write(text, '  '); }
  for (const [id, { author, content }] of Object.entries(document.comments)) { lines.push(`-- comment ${id} by ${author}`); write(content, '  '); }
  if (props) {
    for (const [id, style] of Object.entries(document.styles)) lines.push(`-- style ${id} ${json(style)}`);
    for (const [id, list] of Object.entries(document.listDefinitions)) lines.push(`-- list definition ${id} ${json(list)}`);
    lines.push(`-- lists ${json(document.lists)}`, `-- settings ${json(document.settings)}`, `-- defaults ${json(document.defaults)}`, `-- properties ${json(document.properties)}`);
  }
  return lines.join('\n');
}
