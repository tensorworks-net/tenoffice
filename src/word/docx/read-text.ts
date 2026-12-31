// The text of a document: what is in w:body, a cell, a header, a note, a comment or a text box, as a rich text. A table of
// readers by the names of elements for each of the places they are in: between paragraphs, in a paragraph, in a run.
import { ShapeIds } from '../../core/drawing/ooxml/ids.ts';
import { entryOf } from '../../core/entries.ts';
import type { CharacterProps, FontNames, Hyperlink, ParagraphProps } from '../../core/text/properties.ts';
import { richText, paragraph, run, type RichText } from '../../core/text/text.ts';
import { attribute, child, elements, isElement, textContent, type XmlElement, type XmlNode } from '../../core/package/xml.ts';
import { instructionOf, labelOf, lookOf } from '../fields/code.ts';
import { readRuby } from '../fields/ruby.ts';
import type { FieldStart, InlineDrawing, MathEmbed, Note, PositionedTab, Ruby, WordEmbed } from '../model.ts';
import { chooseContent, innermost } from './alternates.ts';
import { childProps, REVISION_KINDS } from './character.ts';
import { isOn, single, STANDARD } from './codec.ts';
import { keepRaw, type ReadContext } from './context.ts';
import { isControl, readControl } from './controls.ts';
import { Flow, NONE } from './flow.ts';
import { readForm } from './forms.ts';
import { outlineOf, type Outline } from './outline.ts';
import { readMarkOf, readParagraphProps } from './paragraph.ts';
import { readTable } from './read-table.ts';
import { halfPoints, integer, readColor, readRevision } from './values.ts';
import type { PictReader } from './vml.ts';

// What the text of one part shares with that of the others.
export interface Shared {
  readonly comments: ReadonlySet<string>;                          // the ids there are
  readonly commentSides: Set<string>;                              // starts and ends that have been met
  readonly note: (type: Note['type'], id: string) => RichText | undefined;
  readonly count: { next: number };                                // for the ids of bookmarks and the like
  readonly bookmarks: Set<string>;                                 // names that are taken
  hasChunks: boolean;                                              // there are files to be put into the text: chunks.ts
}

// A field whose end has not been met.
interface OpenField {
  readonly start: FieldStart;
  readonly props: CharacterProps;
  readonly code: Flow | undefined;                                 // until its result begins
  readonly outer: Flow;
}

type Handler = (reader: TextReader, element: XmlElement, props: CharacterProps) => void;
type Handlers = Readonly<Record<string, Handler>>;
const INLINE_TABLES = new Set(['w:txbxContent', 'w:footnote', 'w:endnote', 'w:comment']);

export class TextReader {
  readonly context: ReadContext;
  readonly shared: Shared;
  readonly outline: Outline;
  readonly #picts: PictReader | undefined;
  flow = new Flow();
  inlineTables = false;
  around: CharacterProps = NONE;           // of the link and the tracked change that one is in
  #fields: OpenField[] = [];
  readonly #ids = new Map<string, string>();
  readonly #preserve: boolean;
  markOf: { readonly note: Note; text: string; props?: CharacterProps } | undefined; // the note whose own mark is being read

  constructor(root: XmlElement, context: ReadContext, shared: Shared, scope = '') {
    this.context = { ...context, ids: new ShapeIds(root, scope), textBox: (content) => this.text(content) };
    this.shared = shared;
    this.outline = outlineOf(root);
    this.#picts = context.drawings?.PictReader && new context.drawings.PictReader(this.context, this.outline);
    this.#preserve = root.attributes['xml:space'] === 'preserve';
  }

  // A whole text. A table cell may already have markers or runs at its start.
  text(container: XmlElement | undefined, flow = new Flow()): RichText {
    return this.#within(flow, () => {
      const before = this.inlineTables;
      if (container && INLINE_TABLES.has(container.name)) this.inlineTables = true;
      this.blocks(container);
      this.inlineTables = before;
      return this.flow.finish();
    });
  }

  piece(container: XmlElement | undefined): RichText {
    return this.#within(new Flow(), () => {
      this.inlines(container);
      return this.flow.piece();
    });
  }

  #within<T>(flow: Flow, read: () => T): T {
    const { flow: outer, around } = this, fields = this.#fields;
    [this.flow, this.around, this.#fields] = [flow, NONE, []];
    const result = read();
    [this.flow, this.around, this.#fields] = [outer, around, fields];
    return result;
  }

  // ---- by place ----

  blocks(container: XmlElement | undefined): void {
    for (const element of elements(container)) this.#handle(BLOCKS, element, NONE);
  }

  inlines(container: XmlElement | undefined): void {
    for (const element of elements(container)) this.#handle(INLINES, element, this.around);
  }

  run(element: XmlElement): void {
    const own = childProps(element, this.context);
    const props = this.around === NONE ? own : this.context.shared({ ...own, ...this.around });
    this.contents(element, props);
    if (this.markOf) this.#endMark(props);
  }

  contents(container: XmlElement | undefined, props: CharacterProps): void {
    for (const element of elements(container)) this.#handle(CONTENTS, element, props);
  }

  // Word does not mind where an element stands: a break between two runs is one, a paragraph in a paragraph ends the outer
  // one. It passes over elements that it does not know, but not over what is in them.
  #handle(handlers: Handlers, element: XmlElement, props: CharacterProps): void {
    const { name } = element, handler = entryOf(handlers, name) ?? entryOf(ANYWHERE, name);
    if (handler) handler(this, element, props);
    else if (!STANDARD.test(name) && handlers !== CONTENTS) keep(this, element, NONE);
    else if (!IGNORED.has(name)) {
      this.context.warn?.({ message: `<${name}> is not known here`, where: this.context.source });
      if (name.startsWith('w:')) for (const inner of elements(element)) this.#handle(handlers, inner, props);
    }
  }

  // One that stands where there is no text, between the rows or cells of a table.
  marker(element: XmlElement): boolean {
    const handler = entryOf(MARKERS, element.name);
    handler?.(this, element, NONE);
    return handler !== undefined;
  }

  // Everything inside, with something more said about it.
  inside(more: CharacterProps, read: () => void): void {
    const { around } = this;
    this.around = this.context.shared({ ...around, ...more });
    read();
    this.around = around;
  }

  // ---- what stands in the text ----

  characters(text: string, props: CharacterProps): void {
    if (this.markOf) this.markOf = { ...this.markOf, text: this.markOf.text + text, props };
    else this.flow.text(text, props);
  }

  // Text, in which there may be a break, or more text, but nothing else.
  written(element: XmlElement, props: CharacterProps): void {
    const space = element.attributes['xml:space'], trimmed = space === undefined ? !this.#preserve : space !== 'preserve';
    for (const node of element.children) {
      if (isElement(node)) { if (IN_TEXT.has(node.name)) entryOf(CONTENTS, node.name)!(this, node, props); } else if (typeof node === 'string') this.characters((trimmed ? node.replace(/^[ \n\t]+|(?<![ \n\t])[ \n\t]+$/g, '') : node).replace(/[\n\v\f\x0e\r]/g, ' '), props);
    }
  }

  // The code of a field. Without any field it is text like all other.
  code(element: XmlElement, props: CharacterProps): void {
    if (this.outline.hasFields && !this.inCode) return;
    for (const node of element.children) {
      if (isElement(node)) { if (IN_TEXT.has(node.name)) entryOf(CONTENTS, node.name)!(this, node, props); } else if (typeof node === 'string') this.flow.text(node.replace(/[\n\r]/g, ' '), props);
    }
  }

  embed(embed: WordEmbed, props: CharacterProps): void {
    this.flow.embed(embed, props);
  }

  raw(element: XmlElement, props: CharacterProps): void {
    this.flow.embed({ type: 'raw', xml: keepRaw(element, this.context) } as WordEmbed, props);
  }

  // w:drawing, or VML, in which there may be several.
  drawings(element: XmlElement): InlineDrawing[] {
    if (element.name !== 'w:drawing') return this.#picts?.read(element) ?? [];
    const drawing = this.context.drawings?.readWordDrawing?.(element, this.context);
    return drawing ? [drawing] : [];
  }

  note(type: Note['type'], element: XmlElement, props: CharacterProps): void {
    const id = element.attributes['w:id'] ?? '', content = this.shared.note(type, id);
    if (!content) return;
    const own = element.attributes['w:customMarkFollows'], note: Note = { type, content };
    if (own === undefined || !isOn(own)) this.flow.embed(note, props);
    else this.markOf = { note, text: '' };
  }

  #endMark(own: CharacterProps): void {
    const { note, text, props = own } = this.markOf!;
    this.markOf = undefined;
    this.flow.embed({ ...note, mark: text } as Note, props);
  }

  // The start of a range that has an id, and its end. One that is never ended ends where it starts; an end without a
  // start is nothing.
  start(end: string, element: XmlElement, make: (id: string) => readonly [start: WordEmbed, end: WordEmbed]): void {
    const own = element.attributes['w:id'] ?? '', key = `${end} ${own}`;
    if (this.#ids.has(key)) return;
    const id = String(this.shared.count.next++), [first, last] = make(id);
    this.flow.marker(first);
    if (this.outline.ends.has(key)) this.#ids.set(key, id);
    else this.flow.marker(last);
  }
  end(element: XmlElement, make: (id: string) => WordEmbed): void {
    const key = `${element.name} ${element.attributes['w:id']}`, id = this.#ids.get(key);
    if (id === undefined) return;
    this.#ids.set(key, '');
    if (id) this.flow.marker(make(id));
  }

  // ---- comments ----

  commentStart(element: XmlElement): void {
    const id = element.attributes['w:id'] ?? '';
    if (this.outline.ends.has(`w:commentRangeEnd ${id}`) && this.#isFirst(`start ${id}`)) this.flow.marker({ type: 'commentStart', id } as WordEmbed);
  }
  // The mark that refers to the comment is right after its end, or stands alone.
  commentEnd(element: XmlElement, props?: CharacterProps): void {
    const id = element.attributes['w:id'] ?? '', reference = this.outline.references.get(id);
    if ((props && this.outline.ends.has(`w:commentRangeEnd ${id}`)) || !this.#isFirst(`end ${id}`)) return;
    this.flow.marker({ type: 'commentEnd', id } as WordEmbed, props ?? (reference ? childProps(reference, this.context) : NONE));
  }

  // Whether the comment is one, and this has not been met before.
  #isFirst(side: string): boolean {
    const { comments, commentSides: known } = this.shared;
    if (known.has(side) || !comments.has(side.slice(side.indexOf(' ') + 1))) return false;
    known.add(side);
    return true;
  }

  // ---- fields ----

  fieldCharacter(element: XmlElement, props: CharacterProps): void {
    if (!this.outline.fields.has(element)) return;
    const { attributes } = element;
    switch (attributes['w:fldCharType']) {
      case 'begin': {
        const form = readForm(child(element, 'w:ffData'), this.context);
        this.#fields.push({
          start: { type: 'fieldStart', instruction: '', ...fieldState(element), ...(form && { form }) },
          props, outer: this.flow, code: (this.flow = new Flow()),
        });
        break;
      }
      case 'separate':
        this.#endCode();
        break;
      case 'end': {
        const guide = this.#endCode(true);
        this.#fields.pop();
        if (!guide) this.flow.embed({ type: 'fieldEnd' } as WordEmbed, props);
      }
    }
  }

  // An EQ phonetic guide from an older Word document has no result of its own.
  #guide(start: FieldStart, code: RichText, look: CharacterProps): boolean {
    if (start.form || start.dirty || start.locked || start.data || !/^EQ\s/i.test(start.instruction) || !/\\\*\s*(?:jc|hps)\d/i.test(start.instruction)) return false;
    const ruby = readRuby(code);
    if (!ruby) return false;
    this.flow.embed(ruby, look);
    return true;
  }

  #endCode(noResult = false): boolean {
    const field = this.#fields.at(-1);
    if (!field?.code) return false;
    const code = field.code.piece(), look = lookOf(code) ?? field.props;
    this.flow = field.outer;
    const start: FieldStart = { ...field.start, ...instructionOf(code, look) };
    if (noResult && this.#fields.length === 1 && this.#guide(start, code, look)) return true;
    this.flow.embed(start, look);
    if (noResult) this.#label(code);
    else this.#fields[this.#fields.length - 1] = { ...field, code: undefined };
    return false;
  }

  // What a button shows, whose field has no result.
  #label(code: RichText): void {
    for (const { text, embed, props } of labelOf(code)) if (embed) this.flow.embed(embed, props); else this.flow.text(text!, props);
  }

  // `element` says more about the field: a `w:fldSimple`, or the `w:fldChar` that begins one.
  field(instruction: string, props: CharacterProps, element?: XmlElement, result?: () => void): void {
    const start: FieldStart = { type: 'fieldStart', instruction: instruction.trim().replace(/\r\n?|\n/g, '\v'), ...(element && fieldState(element)) };
    const code = element && !elements(element).length ? richText([paragraph([run(instruction, props)])]) : undefined;
    if (code && !this.#fields.length && this.#guide(start, code, props)) return;
    this.flow.embed(start, props);
    if (code) this.#label(code);
    else result?.();
    this.flow.embed({ type: 'fieldEnd' } as WordEmbed, props);
  }

  // In the code of a field, or in the result of one that is in the code of another.
  get inCode(): boolean { return this.#fields.some(({ code }) => code !== undefined); }
}

function fieldState(element: XmlElement): Pick<FieldStart, 'locked' | 'dirty' | 'data'> {
  const { 'w:fldLock': locked, 'w:dirty': dirty } = element.attributes, data = textContent(child(element, 'w:fldData')).replace(/\s+/g, '');
  return { ...(locked !== undefined && isOn(locked) && { locked: true }), ...(dirty !== undefined && isOn(dirty) && { dirty: true }), ...(data && { data }) };
}

// ---- between paragraphs ----

const BLOCKS: Handlers = {
  'w:p': (reader, element) => {
    const props = single(element, 'w:pPr');
    reader.flow.begin();
    reader.inlines(element);
    reader.flow.end(readParagraphProps(props, reader.context), readMarkOf(props, reader.context));
  },
  'w:tbl': (reader, element) => {
    const { table, waiting } = readTable(element, reader);
    if (table) reader.flow.block(table);
    for (const { embed, props } of waiting) reader.flow.marker(embed!, props);
  },
  'w:sdt': blockControl,
  'w:customXml': blockControl,
  'w:altChunk': (reader, element) => {
    reader.shared.hasChunks = true;
    reader.flow.block({ type: 'raw', xml: keepRaw(element, reader.context) } as WordEmbed);
  },
  'mc:AlternateContent': (reader, element) => reader.blocks(chooseContent(element).content),
  'm:oMathPara': (reader, element) => { paragraphOf(reader, () => INLINES['m:oMathPara']!(reader, element, NONE)); },
  'm:oMath': (reader, element) => { paragraphOf(reader, () => INLINES['m:oMath']!(reader, element, NONE)); },
  'w:r': (reader, element) => { paragraphOf(reader, () => reader.run(element)); },
  ...tracked((reader, element) => reader.blocks(element)),
};

function paragraphOf(reader: TextReader, read: () => void): void {
  reader.flow.begin();
  read();
  reader.flow.end(NONE as ParagraphProps);
}

function blockControl(reader: TextReader, element: XmlElement): void {
  const { control, content } = readControl(element, reader.context);
  reader.flow.block(control);
  // There is always a paragraph to write in.
  if (!elements(content).length) reader.flow.end(NONE);
  else reader.blocks(content);
  reader.flow.block({ type: 'controlEnd' } as WordEmbed);
}

// ---- in a paragraph ----

const INLINES: Handlers = {
  'w:r': (reader, element) => reader.run(element),
  'w:hyperlink': (reader, element) => {
    const link = readHyperlink(element, reader.context);
    reader.inside(link ? { link } : NONE, () => reader.inlines(element));
  },
  'w:fldSimple': (reader, element, props) => reader.field(element.attributes['w:instr'] ?? '', props, element, () => reader.inlines(element)),
  'w:sdt': inlineControl,
  'w:customXml': inlineControl,
  'w:smartTag': inlineControl,
  ...tracked((reader, element) => reader.inlines(element)),
  // Direction set by hand, for which there are characters.
  'w:dir': (reader, element, props) => directed(reader, element, props, '\u202a', '\u202b'),
  'w:bdo': (reader, element, props) => directed(reader, element, props, '\u202d', '\u202e'),
  'm:oMath': (reader, element, props) => reader.embed({ type: 'math', omml: keepRaw(mathColors(element), reader.context) }, props),
  'm:oMathPara': (reader, element, props) => {
    const align = attribute(child(element, 'm:oMathParaPr', 'm:jc'), 'm:val');
    const display = (['left', 'right', 'center'] as const).find((word) => word === align) ?? 'centerGroup';
    for (const inner of elements(element)) {
      if (inner.name === 'm:oMath') reader.embed({ type: 'math', omml: keepRaw(mathColors(inner), reader.context), display } as MathEmbed, props);
      else if (inner.name !== 'm:oMathParaPr') entryOf(INLINES, inner.name)?.(reader, inner, props); // tracked changes, line breaks
    }
  },
  'mc:AlternateContent': (reader, element) => reader.inlines(chooseContent(element).content),
  'w:subDoc': (reader, element, props) => reader.raw(element, props),
};

// Equations keep their XML, including Word properties on operators deep inside them.
// Accept the same color spellings as for regular text and discard invalid overrides.
function mathColors(element: XmlElement): XmlElement {
  let changed: XmlNode[] | undefined;
  for (const [index, node] of element.children.entries()) {
    let next: XmlNode | undefined = node;
    if (isElement(node)) {
      if (node.name !== 'w:color') next = mathColors(node);
      else if (!/^(?:[a-fA-F0-9]{6}|auto)$/.test(node.attributes['w:val'] ?? '')) {
        const color = readColor(node);
        next = color && { ...node, attributes: { ...node.attributes, 'w:val': 'rgb' in color ? color.rgb : 'auto' } };
      }
    }
    if (next !== node) changed ??= element.children.slice(0, index);
    if (next !== undefined) changed?.push(next);
  }
  return changed ? { ...element, children: changed } : element;
}

function tracked(read: (reader: TextReader, element: XmlElement) => void): Handlers {
  return Object.fromEntries(REVISION_KINDS.map(([name, kind]): [string, Handler] => [name, (reader, element) => reader.inside({ [kind]: readRevision(element) }, () => read(reader, element))]));
}

function inlineControl(reader: TextReader, element: XmlElement): void {
  const { control, content } = readControl(element, reader.context);
  reader.flow.marker(control);
  reader.inlines(content);
  reader.flow.marker({ type: 'controlEnd' } as WordEmbed);
}

function directed(reader: TextReader, element: XmlElement, props: CharacterProps, ltr: string, rtl: string): void {
  reader.characters(element.attributes['w:val'] === 'rtl' ? rtl : ltr, props);
  reader.inlines(element);
  // Word writes the character that ends it into the text itself, others do not.
  if (openAt(element) >= 0) reader.characters('\u202c', props);
}

// How many more such characters begin something in an element than end it: below zero if the element itself is ended.
function openAt(element: XmlElement): number {
  if (element.name === 'w:t') return [...textContent(element).matchAll(/[\u202a-\u202e]/g)].reduce((open, [character]) => open + (character === '\u202c' ? -1 : 1), 0);
  let open = 0;
  for (const inner of elements(element)) {
    const own = openAt(inner);
    open += own < 0 && (inner.name === 'w:dir' || inner.name === 'w:bdo') ? own + 1 : own;
  }
  return open;
}

function readHyperlink({ attributes }: XmlElement, context: ReadContext): Hyperlink | undefined {
  const found = context.package.relationship(context.source, attributes['r:id']);
  const place = attributes['w:anchor'] ?? attributes['w:docLocation'];
  const [url, inside] = !found ? [] : found.target.startsWith('#') ? [undefined, found.target.slice(1)] : [found.external ? found.target : undefined];
  const anchor = place || inside, tooltip = attributes['w:tooltip'], target = attributes['w:tgtFrame'];
  return url || anchor ? { ...(url && { url }), ...(anchor && { anchor }), ...(tooltip && { tooltip }), ...(target && { target }) } : undefined;
}

// ---- in a run ----

const FIELD_OF: Readonly<Record<string, string>> = {
  'w:pgNum': 'PAGE', 'w:dayShort': 'DATE \\@ "dd"', 'w:dayLong': 'DATE \\@ "dddd"', 'w:monthShort': 'DATE \\@ "MM"', 'w:monthLong': 'DATE \\@ "MMMM"', 'w:yearShort': 'DATE \\@ "yy"', 'w:yearLong': 'DATE \\@ "yyyy"',
};

const DRAWINGS: ReadonlySet<string> = new Set(['w:drawing', 'w:pict', 'w:object']);
const drawing: Handler = (reader, element, props) => {
  const read = reader.drawings(element);
  for (const one of read) reader.embed(one, props);
  if (!read.length) reader.raw(element, props);
};

const IN_TEXT: ReadonlySet<string> = new Set(['w:t', 'w:br', 'w:cr']);

const CONTENTS: Handlers = {
  'w:t': (reader, element, props) => reader.written(element, props),
  'w:delText': (reader, element, props) => reader.written(element, props),
  'w:instrText': (reader, element, props) => reader.code(element, props),
  'w:delInstrText': (reader, element, props) => reader.code(element, props),
  'w:tab': (reader, _, props) => reader.characters('\t', props),
  'w:cr': (reader, _, props) => reader.characters('\v', props),
  'w:noBreakHyphen': (reader, _, props) => reader.characters('\u2011', props),
  'w:softHyphen': (reader, _, props) => reader.characters('\u00ad', props),
  'w:br': (reader, { attributes: { 'w:type': type, 'w:clear': side } }, props) => {
    if (type === 'page') reader.characters('\f', props);
    else if (type === 'column') reader.characters('\x0e', props);
    else if (side === 'left' || side === 'right' || side === 'all') reader.embed({ type: 'clearingBreak', side }, props);
    else reader.characters('\v', props);
  },
  'w:sym': (reader, { attributes: { 'w:font': symbol, 'w:char': code = '' } }, props) => {
    const value = Number.parseInt(code, 16);
    if (!(value > 0 && value <= 0xffff)) return;
    const font: FontNames = { ...props.font, ...(symbol && { symbol }) };
    reader.characters(String.fromCharCode(value < 0x100 ? value + 0xf000 : value), reader.context.shared({ ...props, font }));
  },
  'w:ptab': (reader, { attributes: { 'w:alignment': align = 'left', 'w:relativeTo': to, 'w:leader': leader } }, props) =>
    reader.embed({ type: 'positionedTab', align, relativeTo: to === 'indent' ? 'indent' : 'margin', ...(leader && leader !== 'none' && { leader }) } as PositionedTab, props),
  'w:fldChar': (reader, element, props) => reader.fieldCharacter(element, props),
  'w:footnoteReference': (reader, element, props) => reader.note('footnote', element, props),
  'w:endnoteReference': (reader, element, props) => reader.note('endnote', element, props),
  'w:footnoteRef': (reader, _, props) => reader.embed({ type: 'noteMark' }, props),
  'w:endnoteRef': (reader, _, props) => reader.embed({ type: 'noteMark' }, props),
  'w:separator': (reader, _, props) => reader.embed({ type: 'separator' }, props),
  'w:continuationSeparator': (reader, _, props) => reader.embed({ type: 'separator', continued: true }, props),
  'w:commentReference': (reader, element, props) => reader.commentEnd(element, props),
  'w:drawing': drawing,
  'w:pict': drawing,
  'w:object': drawing,
  'w:contentPart': (reader, element, props) => reader.raw(element, props),
  'w:ruby': (reader, element, props) => {
    const own = child(element, 'w:rubyPr'), at = (name: string): string | undefined => child(own, name)?.attributes['w:val'];
    const align = at('w:rubyAlign'), raise = halfPoints(at('w:hpsRaise')), size = halfPoints(at('w:hps')), baseSize = halfPoints(at('w:hpsBaseText')), language = at('w:lid');
    reader.embed({
      type: 'ruby', base: reader.piece(child(element, 'w:rubyBase')), text: reader.piece(child(element, 'w:rt')),
      ...(align && { align }), ...(raise !== undefined && { raise }), ...(size !== undefined && { size }),
      ...(baseSize !== undefined && { baseSize }), ...(language && { language }),
    } as Ruby, props);
  },
  'mc:AlternateContent': (reader, element, props) => {
    const { content, understood, fallback: instead, unknown } = chooseContent(element), fallback = innermost(instead);
    const found = [understood, fallback, unknown].some((choice) => child(choice, 'w:drawing')) && reader.context.drawings?.readAlternative?.(understood, fallback, unknown, reader.context, (inner) => (DRAWINGS.has(inner.name) ? reader.drawings(inner)[0] : undefined));
    if (found) reader.embed(found, props);
    else reader.contents(content, props);
  },
  ...Object.fromEntries(Object.entries(FIELD_OF).map(([name, instruction]): [string, Handler] => [name, (reader, _, props) => reader.field(instruction, props)])),
};

// ---- anywhere ----

const columns = ({ attributes }: XmlElement): { columns?: readonly [number, number] } => {
  const first = integer(attributes['w:colFirst']), last = integer(attributes['w:colLast']);
  return first === undefined || last === undefined ? {} : { columns: [first, last] };
};
const move = (from: 'moveFrom' | 'moveTo'): Handler => (reader, element) => reader.start(`w:${from}RangeEnd`, element, (id) => {
  const name = element.attributes['w:name'];
  return [{ type: `${from}Start`, id, ...(name && { name }), revision: readRevision(element) }, { type: `${from}End`, id }];
});
const keep: Handler = (reader, element) => reader.flow.marker({ type: 'raw', xml: keepRaw(element, reader.context) } as WordEmbed);

const MARKERS: Handlers = {
  'w:bookmarkStart': (reader, element) => {
    const name = element.attributes['w:name'] ?? '', key = name.toLowerCase(), { bookmarks } = reader.shared;
    if (!name || bookmarks.has(key)) return; // the first of a name is the one
    bookmarks.add(key);
    reader.start('w:bookmarkEnd', element, (id) => [{ type: 'bookmarkStart', id, name, ...columns(element) }, { type: 'bookmarkEnd', id }]);
  },
  'w:bookmarkEnd': (reader, element) => reader.end(element, (id) => ({ type: 'bookmarkEnd', id })),
  'w:permStart': (reader, element) => reader.start('w:permEnd', element, (id) => {
    const { 'w:ed': editor, 'w:edGrp': group } = element.attributes;
    return [{ type: 'permissionStart', id, ...(editor && { editor }), ...(group && { group }), ...columns(element) }, { type: 'permissionEnd', id }];
  }),
  'w:permEnd': (reader, element) => reader.end(element, (id) => ({ type: 'permissionEnd', id })),
  'w:moveFromRangeStart': move('moveFrom'),
  'w:moveFromRangeEnd': (reader, element) => reader.end(element, (id) => ({ type: 'moveFromEnd', id })),
  'w:moveToRangeStart': move('moveTo'),
  'w:moveToRangeEnd': (reader, element) => reader.end(element, (id) => ({ type: 'moveToEnd', id })),
  'w:commentRangeStart': (reader, element) => reader.commentStart(element),
  'w:commentRangeEnd': (reader, element) => reader.commentEnd(element),
  ...Object.fromEntries(['Ins', 'Del', 'MoveFrom', 'MoveTo'].flatMap((what) => ['Start', 'End'].map((end): [string, Handler] => [`w:customXml${what}Range${end}`, keep]))),
};

const ANYWHERE: Handlers = { ...BLOCKS, ...CONTENTS, ...INLINES, ...MARKERS };

// Properties, which are read elsewhere, and what is only of use to the program that wrote it.
const IGNORED: ReadonlySet<string> = new Set([
  'w:pPr', 'w:rPr', 'w:sectPr', 'w:tcPr', 'w:trPr', 'w:tblPr', 'w:tblPrEx', 'w:tblGrid', 'w:sdtPr', 'w:sdtEndPr', 'w:sdtContent', 'w:customXmlPr', 'w:smartTagPr', 'w:fldData',
  'w:proofErr', 'w:lastRenderedPageBreak', 'w:annotationRef',
]);

// ---- the main part ----

// Word takes a main part whatever it begins with: a choice between versions, a paragraph, elements it does not know. All
// texts in it follow one another, and the last section counts.
export function documentOf(root: XmlElement): XmlElement {
  const body = child(root, 'w:body');
  if (root.name === 'w:document' && body && ![...elements(root, 'w:body')][1] && !child(body, 'w:body')) return root;
  const content: XmlElement[] = [];
  let background: XmlElement | undefined;
  const visit = (element: XmlElement): void => {
    if (element.name === 'mc:AlternateContent') for (const inner of elements(chooseContent(element).content)) visit(inner);
    else if (element.name === 'w:background') background = element;
    else if (Object.hasOwn(BLOCKS, element.name) || Object.hasOwn(MARKERS, element.name) || element.name === 'w:sectPr') content.push(element);
    else if (element.name.startsWith('w:') && !OTHER_ROOTS.has(element.name)) for (const inner of elements(element)) visit(inner);
  };
  visit(root);
  return { name: 'w:document', attributes: root.attributes, children: [...(background ? [background] : []), { name: 'w:body', attributes: {}, children: content }] };
}
const OTHER_ROOTS: ReadonlySet<string> = new Set(['w:hdr', 'w:ftr', 'w:styles', 'w:numbering', 'w:settings', 'w:footnotes', 'w:endnotes', 'w:comments', 'w:fonts', 'w:glossaryDocument']);

