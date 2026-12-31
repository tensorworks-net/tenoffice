// A rich text as WordprocessingML. What is flat in the model has to be nested here: controls around text and paragraphs,
// links and tracked changes around runs. Markers without a partner, which editing may leave, are not written: Word
// repairs or refuses files that have them.
import { equal } from '../../core/equal.ts';
import type { Drawing } from '../../core/drawing/model.ts';
import { ShapeNumbers } from '../../core/drawing/ooxml/ids.ts';
import { append } from '../../core/lists.ts';
import type { CharacterProps, Hyperlink, ParagraphProps, Revision } from '../../core/text/properties.ts';
import { isParagraph, plainText, type Block, type Embed, type Inline, type Paragraph, type RichText } from '../../core/text/text.ts';
import { xml, type XmlElement, type XmlNode } from '../../core/package/xml.ts';
import type { ControlStart, FieldStart, InlineDrawing, MathEmbed, MoveMarker, Note, Ruby, Table, WordEmbed } from '../model.ts';
import { shortName, withShortCode, withShortName } from '../bookmark-names.ts';
import { drawingsIn, embedsIn } from '../walk.ts';
import { REVISION_KINDS, writeCharacter } from './character.ts';
import { restoreRaw, type WriteContext } from './context.ts';
import { isControl, writeControl } from './controls.ts';
import { keepsCanvas, writeWordDrawing } from './drawings.ts';
import { lastContent } from './flow.ts';
import { writeForm } from './forms.ts';
import { writeParagraphProps } from './paragraph.ts';
import { limitedName, revisionAttributes, toHalfPoints } from './values.ts';
import { isUnchanged } from './unchanged.ts';
import { isTextPath, withObjectBoxes, writePict } from './vml.ts';
import { writeTable } from './write-table.ts';

// What the text of one part shares with that of the others.
interface SharedNumbers {
  readonly comments: ReadonlyMap<string, number>;                  // by id: the number each is written with
  readonly placed: Set<string>;                                    // comments that have their place in the text
  readonly note: ((note: Note) => number) | undefined;             // takes a note in, gives its number. Where there can be none it is absent
  readonly bookmarks: Set<string>;                                 // names that are taken
}

// An inline, or what a field start with its code turns into.
interface Item extends Inline { readonly code?: true }
type Part =
  | { readonly type: 'fieldCharacter'; readonly kind: 'begin' | 'separate' | 'end'; readonly field?: FieldStart }
  | { readonly type: 'paragraphEnd'; readonly props: ParagraphProps; readonly mark?: CharacterProps };

const NONE: Readonly<Record<string, never>> = Object.freeze({});
const WITHOUT_BOXES = /\/(?:foot|end)notes|\/comments/;       // the parts
const RANGES: Readonly<Record<string, string>> = {
  bookmarkStart: 'bookmark', bookmarkEnd: 'bookmark', permissionStart: 'permission', permissionEnd: 'permission', commentStart: 'comment', commentEnd: 'comment',
  moveFromStart: 'moveFrom', moveFromEnd: 'moveFrom', moveToStart: 'moveTo', moveToEnd: 'moveTo',
};

export class TextWriter {
  readonly context: WriteContext;
  readonly #shared: SharedNumbers;
  readonly #changedFlows = new Set<string>();
  #groupsWithObjects?: WeakSet<Drawing>;
  readonly #ranges = new Map<string, { start: boolean; end: boolean; number: number }>(); // of this part. `start`, `end`: still to be written

  #objects = 0;                            // written so far
  #isInBox = false;                        // where Word passes over notes ([MS-OI29500] 2.1.302)
  readonly #looks = new Map<CharacterProps, XmlElement | undefined>(); // w:rPr of properties that many runs share
  readonly #layouts = new Map<ParagraphProps, Map<CharacterProps | undefined, XmlElement | undefined>>(); // and w:pPr, by the mark

  // For all the texts of one part.
  constructor(texts: readonly RichText[], context: WriteContext, shared: SharedNumbers) {
    const drawings: string[] = [], starts = new Map<string, string>(), whole = new Set<string>();
    for (const text of texts) {
      for (const { embed } of embedsIn(text)) {
        const range = RANGES[embed.type];
        if (embed.type === 'drawing') {
          for (const shape of drawingsIn(embed.drawing)) {
            drawings.push(shape.id);
            if (shape.type === 'object' && embed.drawing.type === 'group' && (shape.data || shape.url)) (this.#groupsWithObjects ??= new WeakSet()).add(embed.drawing);
            if (shape.type === 'shape' && shape.textFlow && (!embed.vml || !isUnchanged(embed, embed.vml))) this.#changedFlows.add(shape.textFlow.id);
          }
        } else if (range) {
          const key = `${range} ${(embed as { id: string }).id}`;
          if (embed.type.endsWith('Start')) starts.set(key, embed.type === 'bookmarkStart' ? shortName(embed.name).toLowerCase() : '');
          const name = starts.get(key);
          if (!embed.type.endsWith('End') || name === undefined || whole.has(key) || shared.bookmarks.has(name)) continue; // the first of a name is the one
          whole.add(key);
          if (name) shared.bookmarks.add(name);
        }
      }
    }
    for (const key of whole) this.#ranges.set(key, { start: true, end: true, number: context.nextId() });
    this.context = { ...context, ids: new ShapeNumbers(drawings), textBox: (text) => this.#textBox(text) };
    this.#shared = shared;
  }

  // A whole text, which has to end with a paragraph.
  text({ blocks }: RichText): XmlElement[] {
    const written = this.#blocks(blocks), last = written.at(-1)?.name;
    if (last === 'w:p' || (last && isControl(last) && isParagraph(blocks[lastContent(blocks)]))) return written;
    return [...written, xml('w:p')];
  }

  #textBox(text: RichText): XmlElement {
    const was = this.#isInBox;
    this.#isInBox = true;
    const box = xml('w:txbxContent', null, this.text(text));
    this.#isInBox = was;
    return box;
  }

  // CT_RubyContent allows runs but no hyperlinks. The link around the ruby
  // already applies to its base text and pronunciation.
  #rubyRuns({ blocks }: RichText): XmlElement[] {
    return blocks.flatMap((block) => (isParagraph(block) ? this.#inlines(this.#expand(block.content, wholeFields([block])), true) : []));
  }

  #blocks(blocks: readonly Block[]): XmlElement[] {
    const fields = wholeFields(blocks), whole = controlsIn(blocks);
    const open: { control: ControlStart; content: XmlElement[] }[] = [], result: XmlElement[] = [];
    blocks.forEach((block, index) => {
      const into = open.at(-1)?.content ?? result;
      if (isParagraph(block)) append(into, this.#paragraph(block, fields));
      else if (!whole.has(index) && isControlMarker(block)) return;
      else if (block.type === 'controlStart') open.push({ control: block as unknown as ControlStart, content: [] });
      else if (block.type === 'controlEnd') {
        const { control, content } = open.pop()!;
        (open.at(-1)?.content ?? result).push(writeControl(control, content.length ? content : [xml('w:p')], this.context));
      } else append(into, this.#block(block));
    });
    return result;
  }

  #block(block: Embed): XmlElement[] {
    if (block.type === 'table') {
      const table = writeTable(block as Table, this);
      return table ? [table] : [];
    }
    if (block.type === 'raw') return this.#raw(block as WordEmbed & { type: 'raw' });
    const marker = this.#marker(block as WordEmbed);
    return marker ? [marker] : [];
  }

  #raw({ xml: kept }: { readonly xml: string }): XmlElement[] {
    return restoreRaw(kept, this.context).filter((node): node is XmlElement => typeof node === 'object' && 'name' in node);
  }

  // More than one paragraph if there are paragraphs in the code of a field.
  #paragraph({ content, props, mark }: Paragraph, fields: ReadonlySet<Inline>): XmlElement[] {
    const result: XmlElement[] = [];
    let line: Item[] = [];
    const end = (own: ParagraphProps, ownMark: CharacterProps | undefined): void => {
      result.push(xml('w:p', null, this.#layout(own, ownMark), this.#inlines(line)));
      line = [];
    };
    for (const item of this.#expand(content, fields)) {
      const part = item.embed as Part | Table | undefined;
      if (part?.type === 'paragraphEnd') end(part.props, part.mark);
      else if (part?.type === 'table') {
        if (line.length) end(NONE, undefined);
        append(result, this.#block(part));
      } else line.push(item);
    }
    end(props, mark);
    return result;
  }

  // Fields with their codes in place, as they are in the file.
  #expand(content: readonly Inline[], fields: ReadonlySet<Inline>, code?: true): Item[] {
    return content.flatMap((inline, index): Item[] => {
      const { embed, props } = inline;
      if (embed?.type === 'fieldStart') {
        if (!fields.has(inline)) return [];
        const field = embed as FieldStart, item = (part: Part): Item => ({ embed: part, props });
        return [
          item({ type: 'fieldCharacter', kind: 'begin', field }),
          ...(field.code ? this.#codeOf(withShortCode(field.code)) : [...instructionItems(field.instruction, props)]),
          ...(content[index + 1]?.embed?.type === 'fieldEnd' ? [] : [item({ type: 'fieldCharacter', kind: 'separate' })]),
        ];
      }
      if (embed?.type === 'fieldEnd') return fields.has(inline) ? [{ embed: { type: 'fieldCharacter', kind: 'end' } as Part, props }] : [];
      if ((embed?.type === 'footnote' || embed?.type === 'endnote') && (!this.#shared.note || this.#isInBox)) return [{ text: ` [${saidIn((embed as Note).content)}]`, props: revisionsOf(props) }];
      if (embed?.type === 'drawing') {
        let drawing = embed as InlineDrawing;
        if (this.#groupsWithObjects?.has(drawing.drawing) && !keepsCanvas(drawing) && !(drawing.vml && isUnchanged(drawing, drawing.vml))) {
          drawing = { ...drawing, drawing: withObjectBoxes(drawing.drawing) };
          inline = { ...inline, embed: drawing };
        }
        if (this.#isInBox || WITHOUT_BOXES.test(this.context.source)) {
          const kept = this.#isInBox && (isTextPath(drawing) || (drawing.canvas && !drawing.alternative && !drawing.canvas.xml.includes('<w:txbxContent') && keepsCanvas(drawing)));
          if (!kept && hasText(drawing.drawing)) return this.#besideText(drawing, props);
        }
      }
      return [code ? { ...inline, code } : inline];
    });
  }

  // A shape without its text, and the text beside it: Word ends when there is text in a shape that is in a text box, a note or a comment.
  #besideText(embed: InlineDrawing, props: CharacterProps): Item[] {
    const { drawing } = embed, isBox = drawing.type === 'shape' && drawing.textBox, revisions = revisionsOf(props);
    const texts = [...drawingsIn(drawing)].flatMap((one) => (one.type === 'shape' && one.text ? [one.text] : []));
    const said = texts.flatMap((text) => [...paragraphsIn(text)]).filter(({ content }) => content.length).flatMap(({ content }): Item[] =>
      [...this.#expand(content, wholeFields([{ type: 'paragraph', props: NONE, content }])), { text: '\v', props: NONE }]);
    return [...(isBox ? [] : [{ embed: { ...embed, drawing: withoutText(drawing) } as InlineDrawing, props }]), ...said.map((item) => ({ ...item, props: { ...item.props, ...revisions } }))];
  }

  #codeOf({ blocks }: RichText): Item[] {
    const fields = wholeFields(blocks);
    return blocks.flatMap((block): Item[] => (isParagraph(block)
      ? [...this.#expand(block.content, fields, true), ...(block.open ? [] : [{ embed: { type: 'paragraphEnd', props: block.props, ...(block.mark && { mark: block.mark }) } as Part, props: NONE }])]
      : [{ embed: block, props: NONE }]));
  }

  // ---- properties ----

  #look(props: CharacterProps): XmlElement | undefined {
    if (isUnique(props)) return writeCharacter(props, this.context);
    let look = this.#looks.get(props);
    if (!look && !this.#looks.has(props)) this.#looks.set(props, (look = writeCharacter(props, this.context)));
    return look;
  }

  #layout(props: ParagraphProps, mark: CharacterProps | undefined): XmlElement | undefined {
    if (isUnique(props) || (mark && isUnique(mark))) return writeParagraphProps(props, mark, this.context);
    let marks = this.#layouts.get(props);
    if (!marks) this.#layouts.set(props, (marks = new Map()));
    if (!marks.has(mark)) marks.set(mark, writeParagraphProps(props, mark, this.context));
    return marks.get(mark);
  }

  // ---- in a paragraph ----

  #inlines(items: readonly Item[], inRuby = false): XmlElement[] {
    const ends = new Map<number, number>(), open: number[] = [];
    items.forEach(({ embed }, index) => {
      if (embed?.type === 'controlStart') open.push(index);
      else if (embed?.type === 'controlEnd' && open.length) ends.set(open.pop()!, index);
    });

    const cut = ofCutFields(items);
    const write = (from: number, to: number, inLink: boolean): XmlElement[] => {
      const runs = new Runs(this.context);
      for (let i = from; i < to; i++) {
        const item = items[i]!, { embed, props } = item, end = ends.get(i);
        const link = inLink || cut.has(i) ? undefined : linkOf(item), linked = link ? this.#linkEnd(items, i, to, link, ends, cut) : i;
        if (linked > i) {
          runs.add([this.#link(link!, write(i, linked, true))]);
          i = linked - 1;
        } else if (embed?.type === 'controlStart') {
          if (end === undefined) continue;
          runs.add([writeControl(embed as unknown as ControlStart, write(i + 1, end, inLink), this.context)]);
          i = end;
        } else if (embed?.type === 'math') {
          let last = i + 1;
          const { display } = embed as MathEmbed, of = ({ embed: other }: Item): string | undefined => (other?.type === 'math' ? (other as MathEmbed).omml : undefined);
          while (display && last < to && of(items[last]!) !== undefined && (items[last]!.embed as MathEmbed).display === display) last++;
          const math = items.slice(i, last).flatMap((each) => this.#raw({ xml: of(each)! }));
          runs.add(display ? [xml('m:oMathPara', null, xml('m:oMathParaPr', null, xml('m:jc', { 'm:val': display })), math)] : math, props);
          i = last - 1;
        } else {
          const { bare, content } = this.#content(item);
          if (bare) runs.add(content as readonly XmlElement[], embed?.type === 'commentEnd' ? props : NONE);
          else if (content.length) runs.add([xml('w:r', null, this.#look(props), content)], props);
        }
      }
      return runs.finish();
    };
    return write(0, items.length, inRuby);
  }

  // How far a link goes that begins here: not into a part of a control. Markers in it belong to it.
  #linkEnd(items: readonly Item[], from: number, to: number, link: Hyperlink, ends: ReadonlyMap<number, number>, cut: ReadonlySet<number>): number {
    let end = from;
    for (let i = from; i < to && !cut.has(i); i++) {
      const { embed } = items[i]!, own = linkOf(items[i]!);
      if (embed?.type === 'controlStart' && ends.has(i)) {
        const last = ends.get(i)!;
        if (last >= to || !items.slice(i, last).every((item, k) => !cut.has(i + k) && (isMarker(item) || equal(linkOf(item), link)))) break;
        i = last;
      } else if (embed?.type === 'controlEnd' || (!isMarker(items[i]!) && !equal(own, link))) break;
      if (own || embed?.type === 'controlStart') end = i + 1;
    }
    return end;
  }

  #link({ url, anchor, tooltip, target }: Hyperlink, content: readonly XmlElement[]): XmlElement {
    const { package: file, source } = this.context;
    return xml('w:hyperlink', {
      'r:id': url === undefined ? undefined : file.relate(source, 'hyperlink', url, { external: true }), 'w:anchor': url === undefined && anchor !== undefined ? shortName(anchor) : anchor, 'w:tooltip': tooltip, 'w:tgtFrame': target, 'w:history': 1,
    }, content);
  }

  // What goes into a run, or beside runs if `bare`.
  #content({ text, embed, props, code }: Item): { readonly bare?: boolean; readonly content: readonly XmlNode[] } {
    if (text !== undefined) return { content: writeCharacters(text, props, code) };
    const word = embed as WordEmbed | Part;
    switch (word.type) {
      case 'fieldCharacter': return { content: [this.#fieldCharacter(word)] };
      case 'footnote': case 'endnote': {
        const id = this.#shared.note!(word), own = word.mark !== undefined;
        return { content: [xml(`w:${word.type}Reference`, { 'w:customMarkFollows': own ? 1 : undefined, 'w:id': id }), ...(own ? writeCharacters(word.mark!, props) : [])] };
      }
      case 'noteMark': return { content: [xml(this.context.source.includes('endnotes') ? 'w:endnoteRef' : 'w:footnoteRef')] };
      case 'separator': return { content: [xml(word.continued ? 'w:continuationSeparator' : 'w:separator')] };
      case 'positionedTab': return { content: [xml('w:ptab', { 'w:relativeTo': word.relativeTo, 'w:alignment': word.align, 'w:leader': word.leader ?? 'none' })] };
      case 'clearingBreak': return { content: [xml('w:br', { 'w:type': 'textWrapping', 'w:clear': word.side })] };
      case 'drawing': {
        const drawing = writePict(word, () => ++this.#objects, this.context, this.#changedFlows) ?? writeWordDrawing(word, this.context), other = word.alternative;
        return { content: [other && isUnchanged(word, other, true) ? xml('mc:AlternateContent', null, this.#raw(other), xml('mc:Fallback', null, drawing)) : drawing] };
      }
      case 'ruby': return { content: [this.#ruby(word, props)] };
      case 'raw': {
        const content = this.#raw(word);
        return { content, bare: !IN_RUNS.has(content[0]?.name ?? '') };
      }
      case 'commentEnd': {
        const id = this.#shared.comments.get(word.id), marker = this.#marker(word);
        // Tracked changes may leave it twice, in what was deleted and what was inserted instead. Word refuses a file with two references to one comment.
        const reference = id !== undefined && !this.#shared.placed.has(word.id) && xml('w:r', null, this.#look(props), xml('w:commentReference', { 'w:id': id }));
        if (reference) this.#shared.placed.add(word.id);
        return { bare: true, content: [marker, reference].filter((one) => one !== undefined && one !== false) };
      }
      default: {
        const marker = this.#marker(word as WordEmbed);
        return { bare: true, content: marker ? [marker] : [] };
      }
    }
  }

  #fieldCharacter({ kind, field }: Extract<Part, { type: 'fieldCharacter' }>): XmlElement {
    return xml('w:fldChar', { 'w:fldCharType': kind, 'w:fldLock': field?.locked, 'w:dirty': field?.dirty },
      field?.data && xml('w:fldData', { 'xml:space': 'preserve' }, field.data), field?.form && writeForm(field.form, this.context));
  }

  #ruby({ base, text, align, raise, size, baseSize, language }: Ruby, props: CharacterProps): XmlElement {
    const large = baseSize ?? props.size ?? 10.5, small = size ?? large / 2;
    return xml('w:ruby', null,
      xml('w:rubyPr', null,
        xml('w:rubyAlign', { 'w:val': align ?? 'distributeSpace' }), xml('w:hps', { 'w:val': toHalfPoints(small) }), xml('w:hpsRaise', { 'w:val': toHalfPoints(raise ?? large - 1) }),
        xml('w:hpsBaseText', { 'w:val': toHalfPoints(large) }), xml('w:lid', { 'w:val': language ?? props.languageEastAsian ?? 'ja-JP' })),
      xml('w:rt', null, this.#rubyRuns(text)), xml('w:rubyBase', null, this.#rubyRuns(base)));
  }

  // The start or end of a range. Each is written once, and only if there is the other.
  #marker(embed: WordEmbed): XmlElement | undefined {
    const kind = RANGES[embed.type];
    if (!kind) return undefined;
    const { id } = embed as MoveMarker, range = this.#ranges.get(`${kind} ${id}`), side = embed.type.endsWith('Start') ? 'start' : 'end';
    if (!range?.[side] || (side === 'end' && range.start)) return undefined;
    range[side] = false;
    const at = { 'w:id': range.number };
    const between = ({ columns }: { readonly columns?: readonly [number, number] }) => ({ 'w:colFirst': columns?.[0], 'w:colLast': columns?.[1] });
    switch (embed.type) {
      case 'bookmarkStart': return xml('w:bookmarkStart', { ...at, 'w:name': shortName(embed.name), ...between(embed) });
      case 'permissionStart': return xml('w:permStart', { ...at, 'w:edGrp': embed.group, 'w:ed': embed.editor, ...between(embed) });
      case 'permissionEnd': return xml('w:permEnd', at);
      case 'moveFromStart': case 'moveToStart': {
        const revision = revisionAttributes(embed.revision ?? {}, this.context);
        return xml(`w:${kind}RangeStart`, { ...revision, 'w:date': revision['w:date'] ?? '1970-01-01T00:00:00Z', ...at, 'w:name': embed.name ?? `move${range.number}` });
      }
      case 'moveFromEnd': case 'moveToEnd': return xml(`w:${kind}RangeEnd`, at);
      case 'commentStart': case 'commentEnd': {
        const number = this.#shared.comments.get(id);
        return number === undefined ? undefined : xml(side === 'start' ? 'w:commentRangeStart' : 'w:commentRangeEnd', { 'w:id': number });
      }
      default: return xml('w:bookmarkEnd', at);
    }
  }
}

// What has numbers of its own, or may lead to other parts, is written anew each time.
const isUnique = (props: CharacterProps & ParagraphProps): boolean => ['formatChange', 'inserted', 'deleted', 'movedFrom', 'movedTo', 'section', 'extra'].some((key) => Object.hasOwn(props, key));

const IN_RUNS: ReadonlySet<string> = new Set(['w:pict', 'w:object', 'w:contentPart', 'w:drawing', 'mc:AlternateContent']);

// The characters and the code of fields that a link does not have as a whole, by where they are in the paragraph. They are not
// written into the link: Word does not open a document in which a field begins in one and ends outside of it.
function ofCutFields(items: readonly Item[]): ReadonlySet<number> {
  const cut = new Set<number>(), open: { readonly begin: number; separate?: number }[] = [];
  const add = (from: number, to: number): void => { for (let i = from; i <= to; i++) cut.add(i); };
  items.forEach(({ embed }, i) => {
    const part = embed as Part | undefined;
    if (part?.type !== 'fieldCharacter') return;
    if (part.kind === 'begin') return void open.push({ begin: i });
    const field = open.at(-1);
    if (part.kind === 'separate') return void (field ? (field.separate = i) : add(0, i)); // its code began in another paragraph
    open.pop();
    const link = field && linkOf(items[field.begin]!);
    if (link && items.slice(field.begin, i + 1).every((item) => isMarker(item) || equal(linkOf(item), link))) return;
    if (field) add(field.begin, field.separate ?? i);
    cut.add(i);
  });
  for (const { begin, separate = items.length - 1 } of open) add(begin, separate);
  return cut;
}

const isMarker = ({ embed }: Item): boolean => embed !== undefined && (Object.hasOwn(RANGES, embed.type) || isControlMarker(embed)) && embed.type !== 'commentEnd';
const isControlMarker = ({ type }: Embed): boolean => type === 'controlStart' || type === 'controlEnd';
const linkOf = ({ props: { link } }: Item): Hyperlink | undefined => (link && (link.url !== undefined || link.anchor !== undefined) ? link : undefined);

// ---- what has a partner ----

// The starts and ends of fields that are whole.
function wholeFields(blocks: readonly Block[]): Set<Inline> {
  const whole = new Set<Inline>(), open: Inline[] = [];
  for (const block of blocks) {
    if (!isParagraph(block)) continue;
    for (const inline of block.content) {
      if (inline.embed?.type === 'fieldStart') open.push(inline);
      else if (inline.embed?.type === 'fieldEnd' && open.length) whole.add(open.pop()!).add(inline);
    }
  }
  return whole;
}

// The same for controls around blocks, by index.
function controlsIn(blocks: readonly Block[]): Set<number> {
  const whole = new Set<number>(), open: number[] = [];
  blocks.forEach(({ type }, index) => {
    if (type === 'controlStart') open.push(index);
    else if (type === 'controlEnd' && open.length) whole.add(open.pop()!).add(index);
  });
  return whole;
}

// ---- characters ----

// 'PAGE', and with fields within: 'IF \x13 PAGE \x14 1 \x15 = 1 "a"'.
function* instructionItems(instruction: string, props: CharacterProps): Generator<Item> {
  const character = (kind: 'begin' | 'separate' | 'end'): Item => ({ embed: { type: 'fieldCharacter', kind } as Part, props });
  for (const part of ` ${withShortName(instruction)} `.split(/([\x13-\x15])/)) {
    if (part === '\x13') yield character('begin');
    else if (part === '\x14') yield character('separate');
    else if (part === '\x15') yield character('end');
    else if (part) yield { text: part, props, code: true };
  }
}

const SPECIAL = /([\t\n\v\f\x0e\u00ad\u2011]|[\uf000-\uf0ff]+)/;
// What a note says that stands where Word knows none: in another one, in a comment or in a text box.
const hasText = (drawing: Drawing): boolean => [...drawingsIn(drawing)].some((one) => one.type === 'shape' && one.text !== undefined);
function withoutText(drawing: Drawing): Drawing {
  if (drawing.type === 'group') return { ...drawing, children: drawing.children.map(withoutText) };
  if (drawing.type !== 'shape') return drawing;
  const { text: _, textFlow: _flow, ...rest } = drawing;
  return rest;
}
function* paragraphsIn({ blocks }: RichText): Generator<Paragraph> {
  for (const block of blocks) {
    if (isParagraph(block)) yield block;
    else if (block.type === 'table') for (const { cells } of (block as Table).rows) for (const { content } of cells) yield* paragraphsIn(content);
  }
}
const saidIn = (text: RichText): string => plainText(text, (embed) => ('content' in embed ? ` [${saidIn(embed.content as RichText)}]` : '')).replace(/\s+/g, ' ').trim();
const revisionsOf = ({ inserted, deleted }: CharacterProps): CharacterProps => ({ ...(inserted && { inserted }), ...(deleted && { deleted }) });

function writeCharacters(text: string, props: CharacterProps, code?: true): XmlNode[] {
  const name = code ? (props.deleted ? 'w:delInstrText' : 'w:instrText') : props.deleted ? 'w:delText' : 'w:t';
  const symbol = props.font?.symbol;
  const plain = (part: string): XmlElement => xml(name, { 'xml:space': /^\s|\s$/.test(part) ? 'preserve' : undefined }, part);
  return text.split(SPECIAL).flatMap((part): XmlElement[] => {
    switch (part) {
      case '': return [];
      case '\t': return [xml('w:tab')];
      case '\n': case '\v': return [xml(code ? 'w:cr' : 'w:br')]; // as Word has them in ADDRESSBLOCK
      case '\f': return [xml('w:br', { 'w:type': 'page' })];
      case '\x0e': return [xml('w:br', { 'w:type': 'column' })];
      case '\u00ad': return [xml('w:softHyphen')];
      case '\u2011': return [xml('w:noBreakHyphen')];
    }
    if (symbol === undefined || part[0]! < '\uf000' || part[0]! > '\uf0ff') return [plain(part)];
    return [...part].map((char) => xml('w:sym', { 'w:font': limitedName(symbol, 31), 'w:char': char.charCodeAt(0).toString(16).toUpperCase() }));
  });
}

// ---- tracked changes ----

type Tracked = readonly (readonly [name: string, revision: Revision])[];

// Collects runs, and puts those of one tracked change into one element.
class Runs {
  readonly #context: WriteContext;
  readonly #result: XmlElement[] = [];
  #tracked: Tracked = [];
  #inside: XmlElement[] = [];

  constructor(context: WriteContext) {
    this.#context = context;
  }

  add(nodes: readonly XmlElement[], props: CharacterProps = NONE): void {
    const tracked = REVISION_KINDS.flatMap(([name, kind]) => (props[kind] ? [[name, props[kind]] as const] : []));
    if (!equal(tracked, this.#tracked)) {
      this.#flush();
      this.#tracked = tracked;
    }
    append(this.#inside, nodes);
  }

  finish(): XmlElement[] {
    this.#flush();
    return this.#result;
  }

  #flush(): void {
    const { length } = this.#inside;
    if (length) append(this.#result, this.#tracked.reduceRight((inside, [name, revision]) => [xml(name, revisionAttributes(revision, this.#context), inside)], this.#inside));
    this.#inside = [];
  }
}
