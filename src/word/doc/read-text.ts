// The text of a document: a stretch of characters as a rich text. Where a paragraph ends, a cell, a row, a field's code or
// a page, is a character of its own; what else stands in the text has a character too, and is looked up by its position
// ([MS-DOC] 2.4).
import { entryOf } from '../../core/entries.ts';
import { sliceText } from '../../core/text/delta.ts';
import type { CharacterProps, ParagraphProps } from '../../core/text/properties.ts';
import { isParagraph, type Embed, type Inline, type RichText } from '../../core/text/text.ts';
import { Flow } from '../docx/flow.ts';
import type { ClearingBreak, FieldStart, FormField, InlineDrawing, Note, SectionProps } from '../model.ts';
import type { AutoNumbers } from './auto-numbers.ts';
import type { Characters, Run } from './characters.ts';
import { characterProps, readCharacter, type RawCharacter } from './character.ts';
import type { ReadContext } from './context.ts';
import { readParagraph, type ReadParagraph } from './paragraph.ts';
import { lastBefore } from './plc.ts';
import { readTables, type RowParts } from './read-table.ts';
import { readRuby } from './ruby.ts';
import type { Prl } from './sprm.ts';
import type { StyleSheet } from './styles.ts';

// What stands in the text, by the positions of its characters.
export interface Attached {
  readonly marks: Marks;
  readonly sections: ReadonlyMap<number, { readonly props: SectionProps }>; // by the character that ends them. Their headers are known only later
  readonly notes: ReadonlyMap<number, { readonly type: Note['type']; readonly start: number; readonly end: number; readonly isNumbered: boolean }>;
  readonly comments: ReadonlyMap<number, string>;         // by their mark: the ids of those that have no range
  readonly fields: ReadonlyMap<number, Field>;            // by where they begin
  readonly fieldFlags: ReadonlyMap<number, number>;       // by where they end
  readonly picture: (data: number) => InlineDrawing | undefined;
  readonly shape: (position: number) => InlineDrawing | undefined;
  readonly object: (instruction: string, number: number, picture: InlineDrawing | undefined) => InlineDrawing | undefined;
  readonly form: (data: number) => FormField | undefined;
  readonly symbolFont: (number: number) => string | undefined;
  readonly hidden?: { readonly start: number; readonly end: number }; // what is not to be shown: the pictures of lists
  readonly numbers?: AutoNumbers;                         // before there were lists
  // Of text that is not in Unicode yet. The font is that of the characters, by its number, or else that of their style.
  readonly decode?: (text: string, font: number | undefined, ofStyle: string | undefined) => string;
}

export interface Field {
  readonly separator?: number;
  readonly end: number;
}

// Starts and ends of bookmarks and the like, which stand between characters.
export interface Marks {
  readonly positions: readonly number[];                  // in order
  readonly at: ReadonlyMap<number, readonly Embed[]>;
}

// One paragraph, cell mark or row mark, with what is said about it.
export interface Line extends ReadParagraph {
  readonly start: number;
  readonly mark: number;                                  // the character that ends it
  readonly end: number;
  readonly style: string | undefined;
  readonly prls: readonly Prl[];
  readonly depth: number;                                 // in how many tables it is
  readonly isCellEnd: boolean;
  readonly isRowEnd: boolean;
}

interface Look {
  readonly raw: RawCharacter;
  readonly props: CharacterProps;
}

const CELL = '\x07', SECTION = '\f', MOST_DEPTH = 40;
const LOCKED = 0x10, DIRTY = 0x04; // of a field's end (2.9.111 grffldEnd)
// What single characters stand for. Others below a space mean nothing here.
const CHARACTERS: Readonly<Record<string, string>> = { '\t': '\t', '\v': '\v', '\f': '\f', '\x0e': '\x0e', '\x1e': '\u2011', '\x1f': '\u00ad' };
const SIDES: Readonly<Record<number, ClearingBreak['side']>> = { 1: 'left', 2: 'right', 3: 'all' };
const embed = <T extends Embed>(embed: T): Embed => embed;

export class TextReader {
  readonly #characters: Characters;
  readonly #context: ReadContext;
  readonly #sheet: StyleSheet;
  readonly #attached: Attached;
  readonly #stops: readonly number[];      // where a run of text has something in it
  readonly #looks = new Map<string | undefined, Map<readonly Prl[], Look>>();
  readonly #paragraphs = new Map<string | undefined, Map<readonly Prl[], ReadParagraph>>();
  readonly #equal = new Map<string, CharacterProps>();
  readonly #open = new Map<string, number>();             // how many ranges of a kind and id have begun and not ended

  constructor(characters: Characters, context: ReadContext, sheet: StyleSheet, attached: Attached) {
    this.#characters = characters;
    this.#context = context;
    this.#sheet = sheet;
    this.#attached = attached;
    this.#stops = [...new Set([...attached.marks.positions, ...attached.notes.keys(), ...(attached.hidden ? [attached.hidden.start] : [])])].sort((a, b) => a - b);
  }

  // From a position up to another, as a whole text.
  text(start: number, end: number): RichText {
    const flow = new Flow();
    this.blocks(flow, this.#lines(start, end), 0);
    this.#marksBetween(flow, end, end + 1);
    return flow.finish();
  }

  // Paragraphs that are in `depth` tables, and tables in deeper ones between them.
  blocks(flow: Flow, lines: readonly Line[], depth: number): void {
    for (let i = 0; i < lines.length;) {
      const line = lines[i]!;
      if (line.depth <= depth) {
        this.#paragraph(flow, line);
        i++;
        continue;
      }
      const first = i;
      while (i < lines.length && lines[i]!.depth > depth) i++;
      for (const part of readTables(this, flow, lines.slice(first, i), depth + 1)) {
        if ('table' in part) flow.block(part.table);
        // Rows without an end are no rows.
        else for (const loose of part.lines) this.#paragraph(flow, loose);
      }
    }
  }

  // What is said about a row, with its mark, or about a cell's, which may be tracked changes.
  row(line: Line): RowParts {
    const { props } = this.#lookAt(line);
    return { prls: line.prls, context: this.#context, inserted: props.inserted, deleted: props.deleted };
  }

  // The text that follows is in this column of a table, or in none.
  column(index?: number): void {
    this.#attached.numbers?.column(index);
  }

  // The picture that a character stands for.
  picture(at: number): InlineDrawing | undefined {
    for (const run of this.#characters.runs(at, at + 1)) {
      const { raw } = this.#look(run, undefined);
      return raw.special && raw.data !== undefined && this.#characters.text[at] === '\x01' ? this.#attached.picture(raw.data) : undefined;
    }
    return undefined;
  }

  // Marks that stand in a part of the text that is left out.
  skip(flow: Flow, start: number, end: number): void {
    this.#marksBetween(flow, start, end);
  }

  // ---- paragraphs ----

  // What ends a paragraph in the code of a field does not end the one that the field is in.
  #lines(start: number, end: number): Line[] {
    const { text } = this.#characters, { sections, fields } = this.#attached, lines: Line[] = [], marks = /[\r\x07\f\x13]/g;
    let from = start;
    marks.lastIndex = start;
    for (let found = marks.exec(text); found && found.index < end; found = marks.exec(text)) {
      const at = found.index, field = found[0] === '\x13' ? fields.get(at) : undefined;
      if (field) marks.lastIndex = Math.max(at + 1, field.separator ?? field.end);
      if (found[0] === '\x13' || (found[0] === SECTION && !sections.has(at))) continue;
      lines.push(this.#line(from, at, at + 1));
      from = at + 1;
    }
    // Word 2 has a line feed after the mark of a paragraph, which is not one more.
    if (from < end && text.slice(from, end) !== '\n') lines.push(this.#line(from, end, end));
    return lines;
  }

  #line(start: number, mark: number, end: number): Line {
    const { style: istd, prls } = this.#characters.paragraph(end > mark ? mark : Math.max(start, mark - 1)), style = this.#context.styles[istd];
    const known = this.#known(this.#paragraphs, style);
    let read = known.get(prls);
    if (!read) known.set(prls, (read = readParagraph(prls, this.#context, this.#sheet.below(style), style)));
    const { raw } = read, depth = Math.min(MOST_DEPTH, Math.max(raw.depth ?? 0, raw.inTable ? 1 : 0)), isCell = this.#characters.text[mark] === CELL;
    return {
      ...read, start, mark, end, style, prls, depth,
      isRowEnd: depth === 1 ? isCell && raw.isRowEnd === true : depth > 1 && raw.isInnerRowEnd === true,
      isCellEnd: depth === 1 ? isCell && raw.isRowEnd !== true : depth > 1 && raw.isInnerCell === true && raw.isInnerRowEnd !== true,
    };
  }

  #known<T>(all: Map<string | undefined, Map<readonly Prl[], T>>, style: string | undefined): Map<readonly Prl[], T> {
    let known = all.get(style);
    if (!known) all.set(style, (known = new Map()));
    return known;
  }

  #paragraph(flow: Flow, line: Line): void {
    flow.begin();
    this.#content(flow, line.start, line.mark, line.style);
    this.#marksBetween(flow, line.mark, line.mark + 1);
    const { sections, numbers } = this.#attached, section = sections.get(line.mark)?.props, { list, room = 0 } = numbers?.next(line.prls, line.style) ?? {}, { props } = this.#lookAt(line);
    // Without its number, text begins where that of the others does. With a tab in it, it may have one that was typed.
    const { indentFirst = 0 } = line.props, isMoved = room > 0 && indentFirst < 0 && !this.#characters.text.slice(line.start, line.mark).includes('\t');
    const own = list === undefined && !isMoved ? line.props : { ...line.props, ...(list !== undefined && { list }), ...(isMoved && { indentFirst: Math.min(0, indentFirst + room) }) };
    flow.end(section && line.end > line.mark ? { ...own, section } as ParagraphProps : own, props);
  }

  #lookAt({ mark, end, style }: Line): Look {
    for (const run of this.#characters.runs(mark, end)) return this.#look(run, style);
    return { raw: {}, props: {} };
  }

  // ---- characters ----

  #look({ prls }: Run, paragraph: string | undefined): Look {
    const known = this.#known(this.#looks, paragraph);
    let look = known.get(prls);
    if (!look) {
      const raw = readCharacter(prls, this.#context, this.#sheet.isOn(paragraph));
      known.set(prls, (look = { raw, props: this.#shared(characterProps(raw)) }));
    }
    return look;
  }
  // Equal properties are one object: runs with the same become one.
  #shared(props: CharacterProps): CharacterProps {
    const key = JSON.stringify(props);
    if (!this.#equal.has(key)) this.#equal.set(key, props);
    return this.#equal.get(key)!;
  }

  #content(flow: Flow, start: number, end: number, paragraph: string | undefined): void {
    const { text } = this.#characters, stops = this.#stops, { notes, hidden } = this.#attached;
    let at = start;
    while (at < end) {
      const from = at;
      for (const run of this.#characters.runs(at, end)) {
        const look = this.#look(run, paragraph);
        while (at < run.end) {
          if (at === hidden?.start && hidden.end <= end) {
            at = hidden.end;
            break;
          }
          const next = stops[lastBefore(stops.length, at, (i) => stops[i]!) + 1] ?? Infinity;
          this.#marksBetween(flow, at, at + 1);
          const stop = Math.min(run.end, next);
          if (look.raw.special || look.raw.symbol || notes.has(at)) at = this.#special(flow, at, end, look, paragraph);
          else {
            const length = text.slice(at, stop).search(/[\x00-\x08\x0a-\x1f]/);
            if (length === 0) at = this.#special(flow, at, end, look, paragraph);
            else {
              const to = length < 0 ? stop : at + length;
              flow.text(this.#decoded(text.slice(at, to), look, paragraph), look.props);
              at = to;
            }
          }
          if (at > run.end) break;
        }
        if (at > run.end || at === hidden?.end) break; // past a field's code: other runs
      }
      if (at === from) break;
    }
  }

  // Before Unicode, what a byte means depends on the font.
  #decoded(text: string, { raw, props }: Look, paragraph: string | undefined): string {
    const { decode } = this.#attached;
    return decode ? decode(text, raw.fontNumber, this.#sheet.font(paragraph, props.style)) : text;
  }

  // Marks from a position up to another.
  #marksBetween(flow: Flow, start: number, end: number): void {
    const { positions, at } = this.#attached.marks;
    for (let i = lastBefore(positions.length, start - 1, (index) => positions[index]!) + 1; i < positions.length && positions[i]! < end; i++) {
      for (const mark of at.get(positions[i]!)!) this.#mark(flow, mark);
    }
  }
  #mark(flow: Flow, mark: Embed): void {
    const [, kind, side] = /^(.*)(Start|End)$/.exec(mark.type) ?? [], key = `${kind} ${(mark as { readonly id?: string }).id}`;
    const open = this.#open.get(key) ?? 0;
    if (side === 'Start') this.#open.set(key, open + 1);
    // A comment may be only a point.
    else if (open) this.#open.set(key, open - 1);
    else if (kind !== 'comment') return;
    flow.marker(mark);
  }

  // A character that is something else. The position after it is returned.
  #special(flow: Flow, at: number, end: number, look: Look, paragraph: string | undefined): number {
    const { raw, props } = look, attached = this.#attached, character = this.#characters.text[at]!, next = at + 1;
    const put = (made: Embed | undefined): number => {
      if (made) flow.embed(made, props);
      return next;
    };
    const note = attached.notes.get(at);
    if (note) return this.#note(flow, at, end, note, look, paragraph);
    if (character === '\x13') return this.#field(flow, at, end, look, paragraph);
    if (character === '\x14') return next;
    if (character === '\x15') return this.#isFieldEnd(at) ? put({ type: 'fieldEnd' }) : next;
    if (character === '\v' && SIDES[raw.clears ?? 0]) return put(embed<ClearingBreak>({ type: 'clearingBreak', side: SIDES[raw.clears!]! }));
    if (raw.symbol && character >= ' ') return this.#symbol(flow, raw, props, next);
    if (raw.special) {
      switch (character) {
        case '\x01': return raw.data === undefined || raw.isForm || raw.isObject ? next : put(attached.picture(raw.data));
        case '\x02': return put({ type: 'noteMark' });
        case '\x03': return put({ type: 'separator' });
        case '\x04': return put(embed({ type: 'separator', continued: true } as Embed));
        case '\x05': {
          const id = attached.comments.get(at);
          if (id !== undefined) flow.marker({ type: 'commentEnd', id } as Embed, props);
          return next;
        }
        case '\x08': return put(attached.shape(at));
      }
    }
    const plain = entryOf(CHARACTERS, character) ?? (character >= ' ' && !raw.special ? character : '');
    if (plain) flow.text(plain, props);
    return next;
  }

  #symbol(flow: Flow, { symbol }: RawCharacter, props: CharacterProps, next: number): number {
    const name = this.#attached.symbolFont(symbol!.font), code = symbol!.text.charCodeAt(0);
    const text = code >= 0x20 && code < 0x100 ? String.fromCharCode(code + 0xf000) : symbol!.text;
    // With a number of Unicode it is a character like any other, in that font.
    const font = name !== undefined && (/[\uf000-\uf0ff]/.test(text) ? { ...props.font, symbol: name } : { latin: name, other: name, eastAsian: name, complex: name });
    if (code >= 0x20) flow.text(text, font ? this.#shared({ ...props, font }) : props);
    return next;
  }

  #note(flow: Flow, at: number, end: number, { type, start, end: last, isNumbered }: { readonly type: Note['type']; readonly start: number; readonly end: number; readonly isNumbered: boolean }, look: Look, paragraph: string | undefined): number {
    const { raw, props } = look, content = this.text(start, last);
    if (isNumbered) {
      flow.embed(embed<Note>({ type, content }), props);
      return at + 1;
    }
    if (raw.symbol) { // which has a font of its own
      flow.embed(embed<Note>({ type, content, mark: '' }), props);
      return this.#symbol(flow, raw, props, at + 1);
    }
    // Its own mark: the word from here on, as far as it looks the same. Nothing says how long it is.
    let next = at + 1;
    for (const run of this.#characters.runs(at, end)) {
      if (!raw.special) next = at + (/^\S+/.exec(this.#characters.text.slice(at, run.end))?.[0].length ?? 1);
      break;
    }
    const mark = this.#decoded(this.#characters.text.slice(at, next).replace(/[\x00-\x1f]/g, ''), look, paragraph);
    flow.embed(embed<Note>({ type, content, mark }), props);
    return next;
  }

  // ---- fields ----

  #isFieldEnd(at: number): boolean { return this.#attached.fieldFlags.has(at); }

  #field(flow: Flow, at: number, end: number, { props }: Look, paragraph: string | undefined): number {
    const attached = this.#attached, field = attached.fields.get(at);
    if (!field) return at + 1;
    const codeEnd = field.separator ?? field.end, flags = attached.fieldFlags.get(field.end) ?? 0;
    const code = new Flow(), marks = [...this.#characters.runs(at + 1, codeEnd)];
    const lines = this.#lines(at + 1, codeEnd);
    lines.forEach((line, i) => {
      code.begin();
      this.#content(code, line.start, line.mark, line.style);
      if (i < lines.length - 1) code.end(line.props);
    });
    const whole = code.piece(), { instruction, code: more } = instructionOf(whole), ruby = field.end < end ? readRuby(whole) : undefined;
    if (ruby) {
      flow.embed(ruby, props);
      return field.end + 1;
    }

    if (field.separator !== undefined && /^(EMBED|SHAPE)\b/i.test(instruction) && field.end < end) {
      const object = this.#object(instruction, field.separator, field.end, paragraph);
      if (object) {
        flow.embed(object.drawing, object.props);
        this.#marksBetween(flow, at + 1, field.end + 1);
        return field.end + 1;
      }
    }
    const forms = marks.map((run) => this.#look(run, paragraph).raw).filter((raw) => raw.isForm && raw.data !== undefined);
    const form = forms.length && /^FORM(TEXT|CHECKBOX|DROPDOWN)\b/i.test(instruction) ? attached.form(forms[0]!.data!) : undefined;
    flow.embed(embed<FieldStart>({
      type: 'fieldStart', instruction, ...(more && { code: more }), ...(flags & LOCKED && { locked: true }), ...(flags & DIRTY && { dirty: true }), ...(form && { form }),
    }), props);
    this.#marksBetween(flow, at + 1, codeEnd);
    if (field.separator === undefined) for (const { text, embed: inner, props: own } of labelOf(whole)) if (inner) flow.embed(inner, own); else flow.text(text!, own);
    return codeEnd;
  }

  // What a field stands for that is only there to hold it. An embedded document: its number is said at the separator, its
  // picture stands after it. A shape in the line: the shape, and after it a picture with nothing in it that has its size.
  #object(instruction: string, separator: number, end: number, paragraph: string | undefined): { readonly drawing: InlineDrawing; readonly props: CharacterProps } | undefined {
    let number: number | undefined, picture: InlineDrawing | undefined, shape: InlineDrawing | undefined, props: CharacterProps = {};
    for (const run of this.#characters.runs(separator, end)) {
      const look = this.#look(run, paragraph), { raw } = look;
      props = look.props;
      if (run.start === separator && raw.isObject) number = raw.data;
      if (!raw.special) continue;
      for (let at = run.start; at < run.end; at++) {
        const character = this.#characters.text[at];
        if (character === '\x08') shape ??= this.#attached.shape(at);
        else if (character !== '\x01') continue;
        else if (raw.isObject) number ??= raw.data;
        else if (raw.data !== undefined) picture ??= this.#attached.picture(raw.data);
      }
    }
    if (/^SHAPE/i.test(instruction)) return shape && { drawing: { type: 'drawing', drawing: shape.drawing }, props };
    const drawing = number === undefined ? undefined : this.#attached.object(instruction, number, picture ?? shape);
    return drawing && { drawing, props };
  }
}

// The code of a field as text, and as it stood there if there is more to it than that.
function instructionOf(code: RichText): Pick<FieldStart, 'instruction' | 'code'> {
  let instruction = '', more = code.blocks.length > 1;
  for (const block of code.blocks) {
    if (!isParagraph(block)) continue;
    if (instruction) instruction += ' ';
    for (const { text, embed: inner } of block.content as readonly Inline[]) {
      if (text !== undefined) instruction += text;
      else if (inner?.type === 'fieldStart') {
        instruction += `\x13 ${(inner as FieldStart).instruction} \x14`;
        more ||= (inner as FieldStart).code !== undefined;
      } else if (inner?.type === 'fieldEnd') instruction += '\x15';
      else more = true;
    }
  }
  more ||= labelOf(code).some(({ props }) => Object.keys(props).length);
  return { instruction: instruction.trim(), ...(more && { code }) };
}

// Buttons have no result: they show what their code says after the name of a macro or place, as it is formatted there.
function labelOf(code: RichText): readonly Inline[] {
  const [block] = code.blocks;
  if (!block || !isParagraph(block)) return [];
  const text = block.content.map(({ text: own }) => own ?? '\ufffc').join(''), name = /^\s*(?:MACRO|GOTO)BUTTON\s+[^\s\\\ufffc][^\s\ufffc]*\s/i.exec(text)?.[0];
  const label = name && name.length < text.length ? sliceText({ blocks: [block] }, name.length, text.length).blocks[0] : undefined;
  return label && isParagraph(label) ? label.content : [];
}

// Which characters begin, divide and end fields, in a stretch of text that they do not cross. Word has at most 20 in each
// other.
export function matchFields(text: string, start: number, end: number, fields: Map<number, Field>): void {
  const open: { readonly begin: number; separator?: number }[] = [], borders = /[\x13\x14\x15]/g;
  borders.lastIndex = start;
  for (let found = borders.exec(text); found && found.index < end; found = borders.exec(text)) {
    const at = found.index, field = open.at(-1);
    if (found[0] === '\x13') open.push({ begin: at });
    else if (!field) continue;
    else if (found[0] === '\x14') field.separator ??= at;
    else {
      open.pop();
      if (open.length < MOST_DEPTH) fields.set(field.begin, { end: at, ...(field.separator !== undefined && { separator: field.separator }) });
    }
  }
}
