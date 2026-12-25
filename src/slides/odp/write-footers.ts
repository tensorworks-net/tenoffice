// Headers, footers, dates and numbers for the file. A master page has the shapes, and a page says what is in them where all
// that its own shape says is a text; else it is a box of its own.
import type { Drawing, Shape, TextField } from '../../core/drawing/model.ts';
import { setEntry } from '../../core/entries.ts';
import { equal } from '../../core/equal.ts';
import { writeDataStyle } from '../../core/odf/data-styles.ts';
import { codeOfField } from '../../core/odf/date-fields.ts';
import type { OdfOutput } from '../../core/odf/output.ts';
import { isElement, xml, type XmlElement } from '../../core/package/xml.ts';
import type { CharacterProps } from '../../core/text/properties.ts';
import { isParagraph, type Inline, type Paragraph, type RichText } from '../../core/text/text.ts';
import { resolveDrawing, type Sheet } from '../resolve/index.ts';
import { isEdge, type Edge } from './arrangements.ts';

const STANDS: Readonly<Partial<Record<Edge, string>>> = { header: 'presentation:header', footer: 'presentation:footer', date: 'presentation:date-time' };
const USE: Readonly<Partial<Record<Edge, string>>> = { header: 'presentation:use-header-name', footer: 'presentation:use-footer-name', date: 'presentation:use-date-time-name' };
const SHOWN: Readonly<Record<Edge, string>> = { header: 'presentation:display-header', footer: 'presentation:display-footer', date: 'presentation:display-date-time', slideNumber: 'presentation:display-page-number' };
const NAMES: Readonly<Partial<Record<Edge, string>>> = { header: 'hdr', footer: 'ftr', date: 'dtd' };

// The first of each kind: pages show no more.
export function edgesOf(drawings: readonly Drawing[]): ReadonlyMap<Edge, Shape> {
  const found = new Map<Edge, Shape>();
  for (const drawing of drawings) {
    const { placeholder } = drawing;
    if (drawing.type === 'shape' && placeholder && isEdge(placeholder.type) && !found.has(placeholder.type)) found.set(placeholder.type, drawing);
  }
  return found;
}

const fieldOf = ({ embed }: Inline): TextField | undefined => (embed?.type === 'field' ? embed as TextField : undefined);
const isStand = (inline: Inline): boolean => fieldOf(inline)?.text === ''; // the date, as footers.ts reads it
const NUMBER: TextField = { type: 'field', field: 'slidenum', text: '<number>' };

// ---- on masters ----

// A master of ours prompts with words that no page shows. In a file of OpenDocument all pages show those of its master.
export function patternText(text: RichText | undefined, edge: Edge, fromOdf: boolean): RichText {
  const paragraphs = text?.blocks.filter(isParagraph) ?? [], [first = { type: 'paragraph', props: {}, content: [] }] = paragraphs, isNumber = edge === 'slideNumber';
  if (paragraphs.length && (fromOdf || (isNumber && paragraphs.some(({ content }) => content.some((inline) => fieldOf(inline)?.field === 'slidenum'))))) {
    return isNumber ? text! : { blocks: paragraphs.map((block) => { const [stand] = block.content.filter(isStand); return { ...block, ...(stand && { mark: stand.props }), content: block.content.filter((inline) => !isStand(inline)) }; }) };
  }
  const props = first.content[0]?.props ?? first.mark ?? {}, content: Inline[] = isNumber ? [{ embed: NUMBER, props }] : [];
  return { blocks: [{ type: 'paragraph', props: first.props, ...(Object.keys(props).length && { mark: props }), content } satisfies Paragraph] };
}

// With what stands for the words of the page, after those of the master.
export function withStands(element: XmlElement | undefined, edge: Edge): XmlElement | undefined {
  const name = STANDS[edge];
  if (!element || !name) return element;
  let isDone = false;
  const visit = (node: XmlElement): XmlElement => ({ ...node, children: node.children.toReversed().map((inner) => {
    if (isDone || !isElement(inner)) return inner;
    if (inner.name !== 'text:p') return visit(inner);
    isDone = true;
    return { ...inner, children: [...inner.children, xml(name)] };
  }).toReversed() });
  return visit(element);
}

// ---- on pages ----

interface Said { readonly text: string; readonly field?: string }

export class Footers {
  readonly #out: OdfOutput;
  readonly #declared = new Map<string, { readonly name: string; readonly edge: Edge; readonly said: Said }>();
  readonly #counts = new Map<Edge, number>();

  constructor(out: OdfOutput) {
    this.#out = out;
  }

  // What a page names and shows of its master, and the drawings that remain its own. `under`: where the master's shapes stand.
  page(drawings: readonly Drawing[], sheet: Sheet, edges: ReadonlyMap<Edge, Shape>, under: Sheet, fromOdf: boolean): { readonly attributes: Readonly<Record<string, string>>; readonly look: Readonly<Record<string, string>>; readonly own: readonly Drawing[] } {
    const attributes: Record<string, string> = {}, look: Record<string, string> = Object.fromEntries((['header', 'footer', 'slideNumber', 'date'] as const).map((edge) => [SHOWN[edge], 'false'])), done = new Set<Edge>();
    const own = drawings.filter((drawing) => {
      const { placeholder } = drawing, edge = placeholder && isEdge(placeholder.type) && !done.has(placeholder.type) ? placeholder.type : undefined, pattern = edge && edges.get(edge);
      if (!edge || !pattern || drawing.type !== 'shape') return true;
      const said = isSamePlace(resolveDrawing(drawing, sheet), resolveDrawing(pattern, under)) ? saidIn(drawing.text, patternText(pattern.text, edge, fromOdf), edge) : undefined;
      if (!said) return true;
      done.add(edge);
      setEntry(look, SHOWN[edge], 'true');
      if (USE[edge] && (said.text || said.field)) setEntry(attributes, USE[edge], this.#declare(edge, said));
      return false;
    });
    return { attributes, look, own };
  }

  #declare(edge: Edge, said: Said): string {
    const key = JSON.stringify([edge, said]), known = this.#declared.get(key), count = (this.#counts.get(edge) ?? 0) + 1;
    if (known) return known.name;
    const name = `${NAMES[edge]}${count}`;
    this.#counts.set(edge, count);
    this.#declared.set(key, { name, edge, said });
    return name;
  }

  get declarations(): XmlElement[] {
    return [...this.#declared.values()].map(({ name, edge, said: { text, field } }) => xml(`${STANDS[edge]}-decl`, {
      'presentation:name': name, ...(edge === 'date' && { 'presentation:source': field ? 'current-date' : 'fixed' }), 'style:data-style-name': field && this.#out.content.add('N', (own) => writeDataStyle(codeOfField(field), own)),
    }, field ? undefined : text)).sort((a, b) => ORDER.indexOf(a.name) - ORDER.indexOf(b.name));
  }
}
const ORDER = ['presentation:header-decl', 'presentation:footer-decl', 'presentation:date-time-decl'];

const lookOf = ({ frame, fill, line, effects, geometry, body, listStyle, style, link }: Shape): unknown => [frame && [frame.x, frame.y, frame.width, frame.height, frame.rotation ?? 0], fill, line, effects, geometry, body, listStyle?.levels.length, style, link];
const isSamePlace = (a: Shape, b: Shape): boolean => equal(lookOf({ ...a, ...(b.listStyle && !a.listStyle && { listStyle: b.listStyle }) }), lookOf(b));

// What a page's own text says beyond the master's, if that is all in which they differ.
function saidIn(text: RichText | undefined, pattern: RichText, edge: Edge): Said | undefined {
  const blocks = text?.blocks ?? [], block = blocks.at(-1), last = pattern.blocks.at(-1);
  if (blocks.length !== pattern.blocks.length || !block || !last || !isParagraph(block) || !isParagraph(last) || !equal(blocks.slice(0, -1), pattern.blocks.slice(0, -1)) || !equal(plain(block.props), plain(last.props))) return undefined;
  const look = plain(last.content.at(-1)?.props ?? last.mark ?? {}), rest = block.content.slice(last.content.length);
  if (!equal(block.content.slice(0, last.content.length).map(content), last.content.map(content)) || rest.some(({ props }) => !equal(plain(props), look))) return undefined;
  if (edge === 'slideNumber') return rest.length ? undefined : { text: '' };
  const [first] = rest, field = edge === 'date' && rest.length === 1 && first ? fieldOf(first)?.field : undefined;
  if (field) return /^datetime/.test(field) ? { text: '', field } : undefined;
  return rest.every(({ text: letters }) => letters !== undefined) ? { text: rest.map(({ text: letters }) => letters).join('') } : undefined;
}
const plain = ({ language: _, ...props }: CharacterProps): object => props;
const content = ({ embed, ...inline }: Inline): unknown => [embed?.type === 'field' ? (embed as TextField).field : embed, inline.text, plain(inline.props)];
