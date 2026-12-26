// What stands in a paragraph → text, spans and the elements among them.
import { entryOf } from '../../core/entries.ts';
import { writeFormula } from '../../core/odf/formulas.ts';
import { lastCharacter, writeText } from '../../core/odf/inline.ts';
import { parseKept } from '../../core/odf/kept.ts';
import { frameStyle, writeDrawing } from '../../core/odf/shapes-write.ts';
import { defined, toLength } from '../../core/odf/values.ts';
import { xml, type XmlElement, type XmlNode } from '../../core/package/xml.ts';
import { equal } from '../../core/equal.ts';
import { append } from '../../core/lists.ts';
import type { CharacterProps, Hyperlink } from '../../core/text/properties.ts';
import { isParagraph, type Inline, type RichText } from '../../core/text/text.ts';
import type { Anchor, AnchorPosition, ClearingBreak, Comment, CommentStart, ControlStart, FieldStart, InlineDrawing, MathEmbed, Note, RawEmbed, Ruby, WordDocument, WordEmbed } from '../model.ts';
import { formatNumber, resolveParagraph, resolveRun, withLetters } from '../resolve/index.ts';
import { linkOf } from '../fields/instruction.ts';
import { inLengths } from '../layout/anchors.ts';
import { keptFree } from '../layout/obstacles.ts';
import { writeAnchor } from './anchors.ts';
import { toOdfDate } from './changes.ts';
import { readFieldMark, writeControl, writeDropDown, writeFieldMark } from './controls.ts';
import { writeField } from './write-fields.ts';
import type { OdtTarget, SharedOutput } from './write-context.ts';
import { isFloating, type WrittenParagraph } from './write-styles.ts';

export type StoryWriter = (text: RichText, target: OdtTarget) => XmlElement[];

// Where text was deleted, which may be within a control.
export interface Gone { readonly type: 'gone'; readonly write: () => XmlElement }

export class InlineWriter {
  readonly #target: OdtTarget;
  readonly #look: WrittenParagraph;
  readonly #story: StoryWriter;

  constructor(target: OdtTarget, look: WrittenParagraph, story: StoryWriter) {
    this.#target = target;
    this.#look = look;
    this.#story = story;
  }

  // `after` is what stands before it in the same paragraph.
  write(content: readonly Inline[], after: readonly XmlNode[] = []): XmlNode[] {
    const nodes: XmlNode[] = [], { changes } = this.#target;
    const last = (): string => lastCharacter(nodes.length ? nodes : after);
    for (let i = 0; i < content.length;) {
      const inline = content[i]!, { props } = inline;
      if (inline.text !== undefined || !isMark(inline)) nodes.push(...changes.enter(props));
      if (props.link) {
        const end = endOfLink(content, i, props.link);
        nodes.push(this.#link(props.link, content.slice(i, end), last()));
        i = end;
      } else if (inline.text !== undefined) {
        nodes.push(...this.#run(inline.text, props, last()));
        i++;
      } else i = this.#embed(inline.embed as WordEmbed, props, content, i, nodes);
    }
    return nodes;
  }

  #run(text: string, props: CharacterProps, last: string): XmlNode[] {
    const { font } = props, own = font?.symbol && (font.latin ?? font.other) && /[\uf000-\uf0ff]/.test(text) ? { ...props, font: { ...font, latin: font.symbol } } : props;
    return this.#styled(writeText(text, last), own);
  }
  #styled = (nodes: XmlNode[], props: CharacterProps, without?: string): XmlNode[] =>
    (nodes.length ? this.#target.look.run(props, this.#look).filter((name) => name !== without).reduceRight<XmlNode[]>((inner, name) => [xml('text:span', { 'text:style-name': name }, inner)], nodes) : nodes);

  // ---- links ----

  // One style for all of it is the link's own, or none, for without it there would be one.
  #link(link: Hyperlink, content: readonly Inline[], last: string): XmlElement {
    const { names } = this.#target.shared, [first] = content, style = content.every(({ props }) => props.style === first!.props.style) ? names.of('character', first!.props.style) : undefined;
    const plain = content.map((inline): Inline => ({ ...inline, props: without(inline.props, 'link') })), nodes: XmlNode[] = [];
    for (let i = 0; i < plain.length;) {
      const { text, embed, props } = plain[i]!;
      if (i) nodes.push(...this.#target.changes.enter(props));
      if (text === undefined) i = this.#embed(embed as WordEmbed, props, plain, i, nodes);
      else {
        nodes.push(...this.#styled(writeText(text, nodes.length ? lastCharacter(nodes) : last), props, style));
        i++;
      }
    }
    return xml('text:a', { ...linkAttributes(link), 'text:style-name': style ?? '', 'text:visited-style-name': style }, nodes);
  }

  // ---- everything else ----

  // Returns where to go on: what a start and an end stand around is written with them.
  #embed(embed: WordEmbed | Gone, props: CharacterProps, content: readonly Inline[], at: number, nodes: XmlNode[]): number {
    const { shared, marks } = this.#target, next = at + 1;
    switch (embed.type) {
      case 'fieldStart': return this.#field(embed as FieldStart, props, content, at, nodes);
      case 'controlStart': return this.#control(embed as ControlStart, content, at, nodes);
      case 'gone': nodes.push((embed as Gone).write()); return next;
      case 'fieldEnd':
        if (marks.open > 0) {
          marks.open--;
          nodes.push(xml('field:fieldmark-end'));
        }
        return next;
      case 'bookmarkStart': case 'bookmarkEnd': {
        const { id } = embed as { readonly id: string }, [, kind = ''] = /^(ref|seq|note):/.exec(id) ?? [];
        if (kind === 'seq' || kind === 'note') return next;
        const tag = kind ? 'text:reference-mark' : 'text:bookmark', name = shared.bookmarks.get(id), following = content[next]?.embed as WordEmbed | undefined;
        if (name === undefined) return next;
        if (embed.type === 'bookmarkEnd') nodes.push(xml(`${tag}-end`, { 'text:name': name }));
        else if (following?.type === 'bookmarkEnd' && (following as { readonly id: string }).id === id) {
          nodes.push(xml(tag, { 'text:name': name }));
          return next + 1;
        } else nodes.push(xml(`${tag}-start`, { 'text:name': name }));
        return next;
      }
      case 'commentStart': case 'commentEnd': {
        const { id } = embed as CommentStart, comment = entryOf(shared.document.comments, id), begun = shared.begun.has(id);
        if (!comment) return next;
        if (!begun) nodes.push(this.#comment(id, comment, embed.type === 'commentStart'));
        else if (embed.type === 'commentEnd') nodes.push(xml('office:annotation-end', { 'office:name': id }));
        shared.begun.add(id);
        return next;
      }
      case 'footnote': case 'endnote': nodes.push(...this.#note(embed as Note, props)); return next;
      case 'drawing': {
        const drawn = this.#drawing(embed as InlineDrawing, props.raise);
        nodes.push(...(isFloating(embed) && !shared.fromOdf && !props.hidden ? drawn : this.#styled(drawn, without(props, 'raise'))));
        return next;
      }
      case 'math': nodes.push(...this.#styled([this.#formula(embed as MathEmbed, props)], props)); return next;
      case 'ruby': nodes.push(...this.#styled([this.#ruby(embed as Ruby)], props)); return next;
      case 'positionedTab': nodes.push(...this.#styled([xml('text:tab')], props)); return next;
      case 'clearingBreak': nodes.push(...this.#styled([xml('text:line-break', { 'loext:clear': (embed as ClearingBreak).side })], props)); return next;
      case 'raw': nodes.push(...parseKept((embed as RawEmbed).xml).filter(({ name }) => /^(text|office|field|loext):/.test(name))); return next;
      default: return next;
    }
  }

  // LibreOffice works out how large it is.
  #formula({ omml, display, margin }: MathEmbed, props: CharacterProps): XmlElement {
    const { out, book, shared } = this.#target, { size = 12 } = resolveRun(shared.document, props, this.#look.resolved).style;
    const style = book.style('graphic', [xml('style:graphic-properties', { ...(margin && { 'fo:margin-left': toLength(margin.left), 'fo:margin-right': toLength(margin.right) }), 'style:vertical-pos': 'middle', 'style:vertical-rel': 'text' })], { parent: frameStyle('Formula', out) });
    return xml('draw:frame', { 'draw:style-name': style, 'text:anchor-type': 'as-char' }, writeFormula({ omml, size, isDisplay: display !== undefined }, out));
  }

  // ---- fields ----

  #field(field: FieldStart, props: CharacterProps, content: readonly Inline[], at: number, nodes: XmlNode[]): number {
    const end = matching(content, at, 'fieldStart', 'fieldEnd'), inner = end < 0 ? [] : content.slice(at + 1, end), link = linkOf(field.instruction);
    if (end >= 0 && link) {
      if (inner.length) nodes.push(this.#link(link, inner, lastCharacter(nodes)));
      return end + 1;
    }
    const isPlain = end >= 0 && inner.every(({ embed }) => !embed || /^(field|bookmark)(Start|End)$/.test(embed.type)), element = isPlain ? writeField(field, shownText(inner), this.#target) : undefined;
    if (element) {
      nodes.push(...this.#styled([element], inner.find(({ text }) => text)?.props ?? props));
      return end + 1;
    }
    // A mark at its start and one at its end, with the text between them as it is.
    const { shared, marks } = this.#target, [kept] = field.extra ? parseKept(field.extra) : [], isKept = kept?.name.startsWith('field:') && equal(readFieldMark(kept), field), single = field.form?.type === 'checkbox' || field.form?.type === 'dropdown';
    const mark = isKept ? kept! : writeFieldMark({ ...field, instruction: flatten(field.instruction) }, single ? 'field:fieldmark' : 'field:fieldmark-start', `__Fieldmark__${shared.count('field')}`);
    nodes.push(mark);
    if (mark.name === 'field:fieldmark') return end < 0 ? at + 1 : end + 1;
    if (end < 0) {
      marks.open++;
      return at + 1;
    }
    append(nodes, [...this.write(inner, nodes), xml('field:fieldmark-end')]);
    return end + 1;
  }

  // ---- controls ----

  #control(control: ControlStart, content: readonly Inline[], at: number, nodes: XmlNode[]): number {
    const end = matching(content, at, 'controlStart', 'controlEnd');
    if (end < 0 || control.kind === 'customXml' || control.kind === 'smartTag') return at + 1;
    const inner = content.slice(at + 1, end), [kept] = control.extra ? parseKept(control.extra) : [];
    if (kept?.name === 'text:drop-down') nodes.push(...this.#styled([writeDropDown(control, kept.attributes, shownText(inner))], inner[0]?.props ?? {}));
    else if (kept?.name === 'field:fieldmark-start') append(nodes, [kept, ...this.write(inner, nodes), xml('field:fieldmark-end')]);
    else if (kept?.name === 'field:fieldmark') nodes.push(kept);
    else {
      const element = writeControl(control, kept?.name === 'loext:content-control' ? kept.attributes : {});
      nodes.push({ ...element, children: [...element.children, ...this.write(inner, nodes)] });
    }
    return end + 1;
  }

  // ---- notes and comments ----

  #note(note: Note, props: CharacterProps): XmlNode[] {
    const { shared, changes } = this.#target, { type, content, mark } = note, count = shared.count(type), settings = shared.document.settings[type === 'footnote' ? 'footnotes' : 'endnotes'], start = (settings?.start ?? 1) - 1;
    const label = mark === undefined ? formatNumber(start + count, settings?.format ?? (type === 'footnote' ? 'decimal' : 'lowerRoman')) : mark, body = changes.aside(() => this.#story(withoutMark(content, mark, shared), { ...this.#target, marks: { open: 0 }, numbering: this.#target.numbering.another() }));
    const element = xml('text:note', { 'text:id': shared.noteIds.get(note), 'text:note-class': type }, xml('text:note-citation', { 'text:label': mark || undefined }, label), xml('text:note-body', null, body));
    // The style of its number is said once for all of them.
    return props.style !== undefined && props.style === shared.noteStyles[type].anchor ? this.#styled([element], without(props, 'style')) : this.#styled([element], props);
  }

  #comment(id: string, { author, initials, date, content, parent, resolved }: Comment, isRange: boolean): XmlElement {
    const { shared, changes } = this.#target, named = isRange || shared.answered.has(id);
    const body = changes.aside(() => this.#story(content, { ...this.#target, marks: { open: 0 }, numbering: this.#target.numbering.another() })).filter(({ name }) => /^text:(p|h|list)$/.test(name)).map((element) => (element.name === 'text:h' ? { ...element, name: 'text:p', attributes: defined({ 'text:style-name': element.attributes['text:style-name'] }) } : element));
    return xml('office:annotation', { 'office:name': named ? id : undefined, 'loext:resolved': resolved ? 'true' : undefined, 'loext:parent-name': parent },
      xml('dc:creator', null, author), date && xml('dc:date', null, toOdfDate(date)), initials && xml('meta:creator-initials', null, initials), body);
  }

  // ---- drawings ----

  #drawing(given: InlineDrawing, raise?: number): XmlNode[] {
    const { section, inCell, inBox } = this.#target, embed = section && !inCell && !inBox ? inLengths(given, section) : given; // in a cell or a box the shares are of that
    const { drawing, anchor, overhang } = embed, margin = anchor && overhang && !drawing.frame?.rotation ? keptFree(embed) : embed.margin; // there is one distance, for both
    const { attributes, style, place } = writeAnchor({ ...(anchor && { anchor: inCell ? withinCell(anchor, this.#target.shared.fromOdf) : anchor }), ...(margin && { margin }) }, anchor?.z, { raise, height: drawing.frame?.height, fromOdf: this.#target.shared.fromOdf });
    const element = writeDrawing({ ...withLetters(this.#target.shared.document, drawing), ...(drawing.frame && { frame: { ...drawing.frame, x: place.x, y: place.y } }) }, this.#target, { attributes, style, inFlow: true });
    return element ? [element] : [];
  }

  #ruby({ base, text, align, position }: Ruby): XmlElement {
    const { book, look } = this.#target, inlines = ({ blocks }: RichText): readonly Inline[] => blocks.flatMap((block) => (isParagraph(block) ? block.content : [])), above = inlines(text);
    const style = book.style('ruby', [xml('style:ruby-properties', { 'style:ruby-align': align && (entryOf(RUBY, align) ?? 'center'), ...(position === 'beside' ? { 'loext:ruby-position': 'inter-character' } : { 'style:ruby-position': position ?? 'above' }) })]);
    return xml('text:ruby', { 'text:style-name': style }, xml('text:ruby-base', null, this.write(inlines(base))), xml('text:ruby-text', { 'text:style-name': above[0] && look.character(above[0].props) }, shownText(above)));
  }
}

// In a cell Word takes the page and its margins to be the cell's. LibreOffice does if it is told to stay in there.
function withinCell(anchor: Anchor, fromOdf: boolean): Anchor {
  if (fromOdf || anchor.inCell === false) return anchor;
  const own = (position: AnchorPosition): AnchorPosition => (position.relativeTo === 'page' ? { ...position, relativeTo: 'margin' } : position);
  return { ...anchor, x: own(anchor.x), y: own(anchor.y), inCell: true };
}

const RUBY: Readonly<Record<string, string>> = { left: 'left', center: 'center', right: 'right', distributeLetter: 'distribute-letter', distributeSpace: 'distribute-space' };

const isMark = ({ embed }: Inline): boolean => /^(bookmark|comment|permission|move)|(End)$/.test(embed?.type ?? '');

export function without<K extends keyof CharacterProps>(props: CharacterProps, key: K): Omit<CharacterProps, K> {
  if (props[key] === undefined) return props;
  const { [key]: _, ...rest } = props;
  return rest;
}

function endOfLink(content: readonly Inline[], from: number, link: Hyperlink): number {
  let end = from + 1, last = end;
  for (; end < content.length; end++) {
    const { props, embed } = content[end]!;
    if (props.link && equal(props.link, link)) last = end + 1;
    else if (!embed || !isMark(content[end]!)) break;
  }
  // Fields begin and end on the same side.
  let depth = 0;
  for (let i = from; i < last; i++) {
    const type = content[i]!.embed?.type;
    if (type === 'fieldStart' || type === 'controlStart') depth++;
    else if ((type === 'fieldEnd' || type === 'controlEnd') && --depth < 0) return Math.max(i, from + 1);
  }
  return last;
}

export const linkAttributes = ({ url, anchor, target, tooltip }: Hyperlink): Record<string, string | undefined> => ({
  'xlink:type': 'simple', 'xlink:href': url === undefined ? `#${encodeURI(anchor ?? '')}` : anchor && !url.includes('#') ? `${url}#${anchor}` : url, 'office:target-frame-name': target, 'office:title': tooltip,
});

// The end that belongs to the start at this place, or -1.
export function matching(content: readonly Inline[], at: number, start: string, end: string): number {
  let depth = 0;
  for (let i = at; i < content.length; i++) {
    const type = content[i]!.embed?.type;
    if (type === start) depth++;
    else if (type === end && --depth === 0) return i;
  }
  return -1;
}

const shownText = (content: readonly Inline[]): string => content.map(({ text = '' }) => text.replace(/[\t\v\f\x0e]/g, ' ')).join('');

// What a field within an instruction showed takes its place, for XML cannot have the characters around it.
function flatten(instruction: string): string {
  let text = instruction;
  for (let before = ''; before !== text;) {
    before = text;
    text = text.replace(/\x13([^\x13\x14\x15]*)(?:\x14([^\x13\x14\x15]*))?\x15/g, (_, code: string, result: string | undefined) => result ?? code);
  }
  return text.replace(/[\x13-\x15]/g, '');
}

// The number at the start of a note is shown there anyway, and in a first line that hangs also the room up to the others, if
// LibreOffice does not have it as in Word.
function withoutMark({ blocks }: RichText, label: string | undefined, { document, gapAfterNotes }: SharedOutput): RichText {
  const [first, ...others] = blocks;
  if (!isParagraph(first)) return { blocks };
  const at = first.content.findIndex(({ embed, text }) => embed?.type === 'noteMark' || (label && text === label));
  if (at < 0 || first.content.slice(0, at).some(({ text }) => text?.trim())) return { blocks };
  const after = first.content.slice(at + 1), [next, ...more] = after, tabbed = gapAfterNotes && next?.text?.startsWith('\t') && (resolveParagraph(document, first.props).props.indentFirst ?? 0) < 0 ? next : undefined;
  const rest = tabbed ? [...(tabbed.text!.length > 1 ? [{ ...tabbed, text: tabbed.text!.slice(1) }] : []), ...more] : after;
  return { blocks: [{ ...first, content: [...first.content.slice(0, at), ...rest] }, ...others] };
}
