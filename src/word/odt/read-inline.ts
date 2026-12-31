// What stands in a paragraph besides text and spans: links, notes, fields, marks, drawings (§6.1–6.4, §7).
import { entryOf, setEntry } from '../../core/entries.ts';
import { readFormula } from '../../core/odf/formulas.ts';
import { linkTo } from '../../core/odf/links.ts';
import { DRAWINGS, readDrawing, styleOf } from '../../core/odf/shapes.ts';
import { graphicOf } from '../../core/odf/look.ts';
import type { InlineReader } from '../../core/odf/inline.ts';
import type { Drawing } from '../../core/drawing/model.ts';
import { child, elements, isElement, serialize, textContent, xml, type XmlElement } from '../../core/package/xml.ts';
import type { CharacterProps } from '../../core/text/properties.ts';
import { isEmpty, isParagraph, paragraph, type Embed, type Inline, type RichText } from '../../core/text/text.ts';
import { boolean, defined, length, round } from '../../core/odf/values.ts';
import type { BookmarkEnd, BookmarkStart, ClearingBreak, Comment, CommentEnd, CommentStart, FieldStart, InlineDrawing, MathEmbed, Note, Ruby } from '../model.ts';
import { readAnchor, readRaise } from './anchors.ts';
import { toWordDate, type ChangeMark } from './changes.ts';
import { NO_PROPS, type OdtInput } from './context.ts';
import { readControl, readDropDown, readFieldMark } from './controls.ts';
import { readField, sequenceMark } from './fields.ts';
import { metadataOf } from './metadata.ts';
import type { TextReader } from './read-text.ts';
import { PARAGRAPH } from './styles.ts';

type Handler = (element: XmlElement, props: CharacterProps, reader: InlineReader, text: TextReader) => void;

const FIELD_END: Embed = { type: 'fieldEnd' }, CONTROL_END: Embed = { type: 'controlEnd' };
const start = (id: string, name: string): BookmarkStart => ({ type: 'bookmarkStart', id, name }), end = (id: string): BookmarkEnd => ({ type: 'bookmarkEnd', id });

// True if the element is seen to; what is in others is read as if they were not there.
export function readInline(element: XmlElement, props: CharacterProps, reader: InlineReader, text: TextReader): boolean {
  const { name } = element, handler = entryOf(HANDLERS, name);
  if (handler) {
    handler(element, props, reader, text);
    return true;
  }
  if (DRAWINGS.has(name)) {
    readDrawings(element, props, reader, text);
    return true;
  }
  const known = readField(element, text.input.shared.fields);
  if (!known) return SKIPPED.has(name) || !OWN.test(name);
  const { instruction, extra, locked, shown } = known, sequence = name === 'text:sequence' ? element.attributes['text:ref-name'] : undefined;
  const marks = sequence === undefined ? undefined : text.input.shared.referred.get(sequence);
  if (marks?.has('')) reader.mark(start(`seq:${sequence}`, sequence!), NO_PROPS);
  const field = { type: 'fieldStart', instruction, ...(extra && { extra }), ...(locked && { locked }) } as FieldStart;
  if (shown !== false && !locked && !element.children.length) text.input.shared.empty.add(field);
  reader.mark(field, props);
  if (shown !== false) reader.read(element, props);
  reader.mark(FIELD_END, props);
  if (marks?.has('')) reader.mark(end(`seq:${sequence}`), NO_PROPS);
  if (marks) markCaption(sequence!, marks, reader, text);
  return true;
}

// Bookmarks over what is referred to of a caption: up to the number, behind it, or all of the paragraph.
function markCaption(name: string, marks: ReadonlySet<string>, reader: InlineReader, text: TextReader): void {
  for (const format of marks) {
    if (!format) continue;
    const mark = sequenceMark(name, format), id = `seq:${mark}`;
    if (format === 'caption') reader.mark(start(id, mark), NO_PROPS);
    else reader.content.unshift({ embed: start(id, mark), props: NO_PROPS });
    if (format === 'category-and-value') reader.mark(end(id), NO_PROPS);
    else text.closing.push({ embed: end(id), props: NO_PROPS });
  }
}

// What other vocabularies have in a text, such as scripts, is no part of it.
const OWN = /^(anim|chart|dr3d|draw|field|form|loext|meta|number|office|officeooo|presentation|style|svg|table|text|textooo):/;
const SKIPPED: ReadonlySet<string> = new Set(['text:number', 'office:event-listeners', 'text:tracked-changes', 'field:param', 'loext:list-item', 'text:label', 'field:fieldmark-separator', 'office:forms', 'svg:title', 'svg:desc']);

const raw: Handler = (element, props, reader) => reader.mark({ type: 'raw', xml: serialize(element) } as Embed, props);
const change = (at: ChangeMark['at']): Handler => ({ attributes }, props, reader) => reader.mark({ type: 'change', at, id: attributes['text:change-id'] ?? '' } as ChangeMark, props);

// A metadata field shows the surrounding words from RDF. Keep them as text when the marks fall away.
const spoken: Handler = (element, props, reader, { input }) => {
  input.warn({ message: 'Marks around text that metadata (RDF) speaks of are left out', where: element.name });
  const id = element.attributes['xml:id'], words = element.name === 'text:meta-field' && id ? metadataOf(input, id) : undefined;
  if (words?.prefix) reader.literal(words.prefix, props);
  const before = reader.content.length;
  reader.read(element, props);
  if (!words?.suffix) return;
  // Writer lays the suffix under an annotation that reaches the end of the field (TESTMETA.odt).
  const last = reader.content.at(-1);
  if (reader.content.length > before && last?.embed?.type === 'ruby') {
    const ruby = last.embed as Ruby, [base] = ruby.base.blocks;
    if (isParagraph(base)) {
      const changed: Ruby = { ...ruby, base: { blocks: [{ ...base, content: [...base.content, { text: words.suffix, props }] }] } };
      reader.content[reader.content.length - 1] = { ...last, embed: changed };
      return;
    }
  }
  reader.literal(words.suffix, props);
};

const HANDLERS: Readonly<Record<string, Handler>> = {
  'text:meta': spoken, 'text:meta-field': spoken,
  'text:a': (element, props, reader, { input }) => {
    const { attributes } = element, { 'xlink:href': href = '', 'office:target-frame-name': target, 'office:title': title } = attributes, usual = input.styles.find('text', 'Internet_20_link') ? 'Internet_20_link' : undefined;
    const link = { ...linkTo(href, {}, title || undefined), ...(target && { target }) };
    reader.read(element, input.look.span(attributes['text:style-name'] ?? usual, { ...props, link }, {}));
  },
  'text:line-break': ({ attributes: { 'loext:clear': side } }, props, reader) => (side === 'left' || side === 'right' || side === 'all' ? reader.embed({ type: 'clearingBreak', side } as ClearingBreak, props) : reader.literal('\v', props)),
  'text:note': readNote,
  'office:annotation': readAnnotation,
  'office:annotation-end': ({ attributes }, _, reader, { input }) => {
    const id = attributes['office:name'] ?? '';
    if (entryOf(input.shared.comments, id)) reader.mark({ type: 'commentEnd', id } as CommentEnd, NO_PROPS);
  },
  'text:bookmark': ({ attributes: { 'text:name': name = '' } }, _, reader) => {
    reader.mark(start(name, name), NO_PROPS);
    reader.mark(end(name), NO_PROPS);
  },
  'text:bookmark-start': ({ attributes: { 'text:name': name = '' } }, _, reader) => reader.mark(start(name, name), NO_PROPS),
  'text:bookmark-end': ({ attributes: { 'text:name': name = '' } }, _, reader) => reader.mark(end(name), NO_PROPS),
  'text:reference-mark': ({ attributes: { 'text:name': name = '' } }, _, reader) => {
    reader.mark(start(`ref:${name}`, name), NO_PROPS);
    reader.mark(end(`ref:${name}`), NO_PROPS);
  },
  'text:reference-mark-start': ({ attributes: { 'text:name': name = '' } }, _, reader) => reader.mark(start(`ref:${name}`, name), NO_PROPS),
  'text:reference-mark-end': ({ attributes: { 'text:name': name = '' } }, _, reader) => reader.mark(end(`ref:${name}`), NO_PROPS),
  'text:change': change('point'), 'text:change-start': change('start'), 'text:change-end': change('end'),
  'text:toc-mark-end': raw, 'text:user-index-mark-end': raw, 'text:alphabetical-index-mark-end': raw, 'text:script': raw, 'text:hidden-paragraph': raw,
  'text:ruby': (element, props, reader, text) => {
    const { attributes } = element, style = text.input.styles.attributes(text.input.styles.find('ruby', attributes['text:style-name']), 'style:ruby-properties'), above = child(element, 'text:ruby-text');
    const inline = (of: XmlElement | undefined, own: CharacterProps): RichText => ({ blocks: [paragraph(of ? textOf(of, own, text) : [])] });
    reader.embed({
      type: 'ruby', base: inline(child(element, 'text:ruby-base'), props), text: inline(above, text.input.look.span(above?.attributes['text:style-name'], props, {})), ...(style['style:ruby-align'] && { align: entryOf(RUBY, style['style:ruby-align']) ?? 'center' }),
      ...(style['loext:ruby-position'] === 'inter-character' ? { position: 'beside' } : style['style:ruby-position'] === 'below' && { position: 'below' }),
    } as Ruby, props);
  },
  'loext:content-control': (element, props, reader) => {
    reader.mark(readControl(element), props);
    reader.read(element, props);
    reader.mark(CONTROL_END, props);
  },
  'text:drop-down': (element, props, reader) => {
    const { control, shown } = readDropDown(element);
    reader.mark(control, props);
    reader.literal(shown, props);
    reader.mark(CONTROL_END, props);
  },
  'field:fieldmark-start': (element, props, reader) => reader.mark(readFieldMark(element), props),
  'field:fieldmark-end': (_, props, reader) => {
    // It ends what the last mark that is still open began: a field, or the control that a date is.
    let depth = 0;
    const open = reader.content.findLast(({ embed }) => {
      if (embed?.type === 'fieldEnd' || embed?.type === 'controlEnd') depth++;
      return (embed?.type === 'fieldStart' || embed?.type === 'controlStart') && depth-- === 0;
    });
    reader.mark(open?.embed?.type === 'controlStart' ? CONTROL_END : FIELD_END, props);
  },
  'field:fieldmark': (element, props, reader) => {
    const field = readFieldMark(element);
    reader.mark(field, props);
    reader.mark(field.type === 'controlStart' ? CONTROL_END : FIELD_END, props);
  },
};
const RUBY: Readonly<Record<string, string>> = { left: 'left', center: 'center', right: 'right', 'distribute-letter': 'distributeLetter', 'distribute-space': 'distributeSpace' };

const textOf = (element: XmlElement, props: CharacterProps, text: TextReader): readonly Inline[] => {
  const { blocks } = text.nested(isEmpty(props) ? undefined : props).read(xml('text:section', null, xml('text:p', null, element.children)));
  return blocks.flatMap((block) => (isParagraph(block) ? block.content : []));
};

// ---- notes and comments ----

function readNote(element: XmlElement, props: CharacterProps, reader: InlineReader, text: TextReader): void {
  const { shared, look, styles } = text.input, { attributes } = element, type = attributes['text:note-class'] === 'endnote' ? 'endnote' : 'footnote', { anchor, symbol } = shared.noteStyles[type];
  const id = attributes['text:id'] ?? '', label = child(element, 'text:note-citation')?.attributes['text:label'], body = child(element, 'text:note-body') ?? xml('text:note-body'), { blocks } = text.nested().read(body), [first] = blocks;
  // The number is not in the text of a note there, but shown before it.
  const mark: Inline = label === undefined ? { embed: { type: 'noteMark' }, props: symbol ? { style: symbol } : {} } : { text: label, props: symbol ? { style: symbol } : {} };
  // In a first line that hangs it is as wide as that hangs over, and with us followed by a tab.
  const [opener] = elements(body), indent = opener && styles.attributes(styles.find('paragraph', opener.attributes['text:style-name']), PARAGRAPH)['fo:text-indent'], hangs = (length(indent) ?? 0) < 0;
  const content = isParagraph(first) ? [{ ...first, content: [mark, ...(hangs && shared.gapAfterNotes ? [{ text: '\t', props: NO_PROPS }] : []), ...first.content] }, ...blocks.slice(1)] : [paragraph([mark]), ...blocks], note = shared.notes.has(id);
  if (note) reader.mark(start(`note:${id}`, id), NO_PROPS);
  reader.embed({ type, content: { blocks: content }, ...(label !== undefined && { mark: label }) } as Note, anchor ? look.span(anchor, props, {}) : props);
  if (note) reader.mark(end(`note:${id}`), NO_PROPS);
}

function readAnnotation(element: XmlElement, props: CharacterProps, reader: InlineReader, text: TextReader): void {
  const { comments, count } = text.input.shared, { attributes } = element, name = attributes['office:name'], get = (of: string): string | undefined => textContent(child(element, of)) || undefined;
  const date = get('dc:date') ?? attributes['office:create-date'], id = name !== undefined && !(Object.hasOwn(comments, name)) ? name : `comment${count('comment')}`;
  setEntry(comments, id, defined<Comment>({
    author: get('dc:creator') ?? attributes['office:author'] ?? '', initials: get('meta:creator-initials') ?? get('loext:sender-initials'), date: date && toWordDate(date), parent: attributes['loext:parent-name'] || undefined,
    resolved: boolean(attributes['loext:resolved']) || undefined, content: text.nested().read({ ...element, children: element.children.filter((node) => isElement(node) && /^text:(p|h|list)$/.test(node.name)) }),
  }));
  // One with a name goes up to an end of its own, if there is one.
  reader.mark({ type: name === undefined ? 'commentEnd' : 'commentStart', id } as CommentStart | CommentEnd, NO_PROPS);
}

// Comments without an end in the text are at a point.
export function closeComments(text: RichText): RichText {
  const ended = new Set<string>();
  const each = (blocks: RichText['blocks']): void => {
    for (const block of blocks) {
      if (isParagraph(block)) for (const { embed } of block.content) if (embed?.type === 'commentEnd') ended.add((embed as CommentEnd).id);
    }
  };
  each(text.blocks);
  let changed = false;
  const blocks = text.blocks.map((block) => {
    if (!isParagraph(block) || !block.content.some(({ embed }) => embed?.type === 'commentStart' && !ended.has((embed as CommentStart).id))) return block;
    changed = true;
    return { ...block, content: block.content.map((inline) => (inline.embed?.type === 'commentStart' && !ended.has((inline.embed as CommentStart).id) ? { ...inline, embed: { type: 'commentEnd', id: (inline.embed as CommentStart).id } as CommentEnd } : inline)) };
  });
  return changed ? { blocks } : text;
}

// ---- drawings ----

function readDrawings(element: XmlElement, props: CharacterProps, reader: InlineReader, text: TextReader): void {
  const { input } = text, object = child(element, 'draw:object'), formula = object && readFormula(object, input.file);
  if (formula) {
    const { omml, size, isDisplay, margin: within } = formula, look = graphicOf(styleOf(element, input), input).attributes;
    const [left = 0, right = 0] = (['left', 'right'] as const).map((side) => round((length(look[`fo:margin-${side}`] ?? look['fo:margin']) ?? 0) + (within?.[side] ?? 0)));
    const math: MathEmbed = { type: 'math', omml, ...(isDisplay && { display: 'center' }), ...((left || right) && { margin: { left, right } }) };
    return reader.embed(math, { ...props, size });
  }
  const drawing = readDrawing(element, { ...input, text: text.shapeText });
  if (!drawing) return;
  const holder = element.name === 'draw:a' ? [...elements(element)].find(({ name }) => DRAWINGS.has(name)) ?? element : element, isShape = holder.name !== 'draw:frame';
  const { x = 0, y = 0 } = drawing.frame ?? {}, look = graphicOf(styleOf(holder, input), input).attributes, placed = readAnchor(holder.attributes, look, { x, y }, isShape, { above: text.countsFrom, area: text.area, height: drawing.frame?.height });
  const embed: InlineDrawing = { type: 'drawing', drawing: { ...drawing, ...(drawing.frame && { frame: { ...drawing.frame, x: 0, y: 0 } }) } as Drawing, ...placed };
  if (placed.anchor && !(drawing.type === 'shape' && drawing.textFlow) && holder.attributes['loext:may-break-between-pages'] === 'true' && text.float(embed)) return;
  if (placed.anchor) reader.mark(embed, props);
  else {
    const raise = readRaise(look, y, { height: drawing.frame?.height ?? 0, size: props.size ?? 12 }), { raise: _, ...others } = props;
    reader.embed(embed, raise ? { ...others, raise } : others);
  }
}

// A formula is set as by itself only where it is: in a paragraph with nothing else, on the side where that has its text.
export function placeEquations(content: Inline[], align: string | undefined): Inline[] {
  const isAlone = content.length === 1;
  return content.map((inline) => {
    if (inline.embed?.type !== 'math') return inline;
    const { display, ...math } = inline.embed as MathEmbed;
    return { ...inline, embed: display && isAlone ? { ...math, display: entryOf(SIDES, align ?? '') ?? 'left' } as MathEmbed : math };
  });
}
const SIDES: Readonly<Record<string, NonNullable<MathEmbed['display']>>> = { center: 'center', end: 'right', right: 'right' };
