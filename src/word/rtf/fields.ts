// Fields: the code of one, and what it last came to. Links become formatting of the text they are on, symbols and phonetic
// guides, which have no other way of being written, become what they stand for.
import { entryOf } from '../../core/entries.ts';
import { escapeAttribute } from '../../core/package/xml.ts';
import { toBase64 } from '../../core/base64.ts';
import type { Hyperlink } from '../../core/text/properties.ts';
import { isParagraph, type Embed, type Inline, type RichText } from '../../core/text/text.ts';
import { sliceText } from '../../core/text/delta.ts';
import { inLine } from '../doc/drawings.ts';
import { instructionOf, labelOf, lookOf } from '../fields/code.ts';
import type { FieldStart, FormField, InlineDrawing, Ruby } from '../model.ts';
import type { RawCharacter } from './character.ts';
import type { Mutable } from './codec.ts';
import { capture, captureData, type Destination } from './destination.ts';
import type { Reader } from './reader.ts';
import { body, newStory } from './text.ts';
import { SYMBOL_PAGE, codepageOf } from './charsets.ts';

export interface Field {
  isDirty: boolean;
  isLocked: boolean;
  form?: FormField;
  data?: string;
  kind?: 'field' | 'link' | 'shape' | 'done'; // done: its result is not needed
  link?: Hyperlink;
  props?: RawCharacter;                    // of its code
  label?: readonly Inline[];               // what a button shows
  reading?: 'code' | 'misplacedResult';
  pending?: (hasResult: boolean) => void;
}

export function fieldGroup(reader: Reader): Destination {
  const field: Field = { isDirty: false, isLocked: false }, { story } = reader.group;
  const outer = reader.fieldIn;
  reader.fieldIn = field;
  return {
    word(name) {
      if (name === 'flddirty') field.isDirty = true;
      else if (name === 'fldlock') field.isLocked = true;
      else return name === 'fldedit' || name === 'fldpriv';
      return true;
    },
    close() {
      reader.fieldIn = outer;
      field.pending?.(false);
      if (field.kind !== 'field') return;
      if (story.last?.type === 'fieldStart') for (const { text, embed, props } of field.label ?? []) if (embed) story.embed(embed, props); else story.text(text!, props);
      story.marker({ type: 'fieldEnd' }, field.props);
    },
  };
}

export function fieldCode(reader: Reader): Destination {
  const field = reader.fieldIn, { story } = reader.group, link = reader.group.link, at = reader.useCharacter();
  // An instruction without a field of its own is text, including one inside another instruction.
  if (!field || field.reading || field.pending || field.props) return body(reader);
  field.reading = 'code';
  const emit = (code: RichText): void => {
    const props = lookOf(code) ?? at, { instruction, code: more } = instructionOf(code, props), here = link ? { ...props, link } : props;
    field.props = here;
    if (/^SHAPE\b/i.test(instruction)) {
      const shape = shapeOf(code);
      if (shape) story.embed(shape, here);
      field.kind = shape ? 'done' : 'shape';
      return;
    }
    if (!more || /^EQ\b/i.test(instruction)) {
      const symbol = symbolOf(instruction, reader), target = symbol ? undefined : linkOf(instruction), ruby = symbol || target ? undefined : rubyOf(code);
      if (symbol) story.text(symbol.text, { ...here, ...symbol.props, ...(symbol.props.font && { font: { ...here.font, ...symbol.props.font } }) });
      if (ruby) story.embed(ruby, here);
      if (target) field.link = target;
      if (symbol || ruby || target) {
        field.kind = target ? 'link' : 'done';
        return;
      }
    }
    if (!instruction && !more) return;
    field.kind = 'field';
    field.label = labelOf(code);
    const { form, data, isLocked, isDirty } = field;
    story.marker({
      type: 'fieldStart', instruction, ...(more && { code: more }), ...(isLocked && { locked: true }), ...(isDirty && { dirty: true }), ...(form && { form }), ...(data && !form && { data }),
    } as FieldStart, here);
  };
  return newStory(reader, (code) => {
    // A result inside the instruction can belong to a broken nested field. Without a
    // result of its own Word displays the whole instruction, including its live fields.
    if (field.reading === 'misplacedResult') field.pending = (hasResult) => {
      delete field.pending;
      if (hasResult) emit(code); else story.recover(code);
    };
    else emit(code);
    delete field.reading;
  }, { piece: true });
}

// The text goes on in the paragraph that the field is in.
export function fieldResult(reader: Reader): Destination | null {
  const field = reader.fieldIn;
  if (field?.reading) {
    const shown = body(reader);
    return { ...shown, text(text) { field.reading = 'misplacedResult'; shown.text!(text); } };
  }
  field?.pending?.(true);
  if (field?.kind === 'done') return null;
  if (field?.link) reader.group.link = field.link;
  if (field?.kind === 'shape') reader.group.shapeField = { isFilled: false };
  reader.fieldIn = undefined;
  return { ...body(reader), close: () => { reader.fieldIn = field; } };
}

export const fieldData = (reader: Reader): Destination => captureData((data) => { if (reader.fieldIn && data.length) reader.fieldIn.data = toBase64(data); });

// The field SHAPE is there only to hold a shape in the line, which stands in its code or in its result. The picture after it
// keeps its room, or shows it in programs that do not know shapes.
function shapeOf({ blocks }: RichText): InlineDrawing | undefined {
  const drawing = blocks.flatMap((block) => (isParagraph(block) ? block.content : [])).find(({ embed }) => embed?.type === 'drawing')?.embed as InlineDrawing | undefined;
  return drawing && inLine(drawing);
}

// ---- arguments ----

// A switch with its letter, or the text between quotes or spaces. Backslashes in quotes are doubled.
export function argumentsOf(instruction: string): readonly { readonly text: string; readonly isSwitch: boolean }[] {
  return [...instruction.matchAll(/"((?:[^"\\]|\\.)*)"?|(\\\S)|([^\s"\\]+(?:\\[^\s"]+)*)/gs)].map(([, quoted, letter, plain]) => (
    letter !== undefined ? { text: letter.toLowerCase(), isSwitch: true } : { text: (quoted ?? plain ?? '').replace(/\\(.)/gs, '$1'), isSwitch: false }));
}

const LINK_PARTS = { '\\l': 'anchor', '\\o': 'tooltip', '\\t': 'target' } as const;
export function linkOf(instruction: string): Hyperlink | undefined {
  if (!/^HYPERLINK\b/i.test(instruction)) return undefined;
  const link: Mutable<Hyperlink> = {};
  let key: 'url' | 'anchor' | 'tooltip' | 'target' | undefined = 'url';
  for (const { text, isSwitch } of argumentsOf(instruction.slice('HYPERLINK'.length))) {
    if (isSwitch) {
      key = LINK_PARTS[text as keyof typeof LINK_PARTS];
      if (text === '\\n') link.target = '_blank';
    } else {
      if (key && text) link[key] ??= text;
      key = undefined;
    }
  }
  return link.url === undefined && link.anchor === undefined ? undefined : link;
}

// SYMBOL 183 \f "Symbol" \s 10
function symbolOf(instruction: string, reader: Reader): { readonly text: string; readonly props: RawCharacter } | undefined {
  if (!/^SYMBOL\b/i.test(instruction)) return undefined;
  const [, first, ...rest] = argumentsOf(instruction);
  const code = first && Number(/^0x/i.test(first.text) || /^\d+$/.test(first.text) ? first.text : NaN);
  if (!code || code > 0xffff) return undefined;
  let font: string | undefined, size: number | undefined, isUnicode = false;
  rest.forEach(({ text, isSwitch }, i) => {
    if (isSwitch && text === '\\u') isUnicode = true;
    else if (!isSwitch && rest[i - 1]?.text === '\\f') font = text;
    else if (!isSwitch && rest[i - 1]?.text === '\\s') size = Number(text) || undefined;
  });
  const isSymbol = font !== undefined && [...reader.fonts.values()].some(({ name, codepage }) => name === font && codepage === SYMBOL_PAGE) || (font !== undefined && codepageOf(undefined, font, 1252) === SYMBOL_PAGE);
  const props: RawCharacter = { ...(font && { font: isSymbol ? { symbol: font } : { latin: font, other: font } }), ...(size && { size }) };
  if (isSymbol) return { text: String.fromCharCode(code < 0x100 ? 0xf000 + code : code), props };
  return { text: isUnicode || code < 0x80 ? String.fromCharCode(code) : new TextDecoder('windows-1252').decode(Uint8Array.of(code & 255)), props };
}

// EQ \* jc2 \* "Font:MS Mincho" \* hps10 \o\ad(\s\up 9(ruby),base)
const RUBY = /^EQ\s+(?!\s)(.*?)\\o\s*(?:\\a[a-z]\s*)?\(\s*\\s\s*\\up\s*(?:(\d+)\s*)?\((.{0,1000}?)\)\s*[,;]/is;
export const RUBY_ALIGN = ['center', 'distributeLetter', 'distributeSpace', 'left', 'right', 'rightVertical'];
// Goes by the text itself, not by the instruction, which leaves out what else stands in it, such as a note.
function rubyOf(code: RichText): Ruby | undefined {
  const plain = plainOf(code), found = RUBY.exec(plain.trim());
  if (!found || !/\\\*/.test(found[1]!) || code.blocks.length !== 1 || !isParagraph(code.blocks[0])) return undefined;
  const [all, options, raise, small] = found, lead = plain.search(/\S/), end = plain.trim().lastIndexOf(')');
  if (end < all.length) return undefined;
  const from = lead + all.lastIndexOf(`(${small})`) + 1, piece = (start: number, stop: number): RichText => {
    const { blocks } = sliceText(code, start, stop);
    return { blocks: blocks.map((block) => ({ ...block, open: true })) };
  };
  const align = /\bjc(\d)/i.exec(options!)?.[1], size = /\bhps(\d+)/i.exec(options!)?.[1];
  return {
    type: 'ruby', base: piece(lead + all.length, lead + end), text: piece(from, from + small!.length), ...(align && RUBY_ALIGN[Number(align)] && { align: RUBY_ALIGN[Number(align)]! }),
    ...(raise && { raise: Number(raise) }), ...(size && { size: Number(size) / 2 }),
  };
}
const plainOf = ({ blocks }: RichText): string => blocks.map((block) => (isParagraph(block) ? block.content.map(({ text }) => text ?? '\ufffc').join('') : '')).join('\n');

// ---- form fields ----

export const FORM_TYPES = ['text', 'checkbox', 'dropdown'] as const, FORM_INPUTS = [undefined, 'number', 'date', 'currentDate', 'currentTime', 'calculated'] as const;
const UNKNOWN = 25;
// In our model these are kept as the XML that Word has for them.
export const FORM_EXTRA: Readonly<Record<string, string>> = { ffentrymcr: 'entryMacro', ffexitmcr: 'exitMacro', ffhelptext: 'helpText', ffstattext: 'statusText' };

export function formField(reader: Reader): Destination {
  const form: Mutable<FormField> = { type: 'text', enabled: true }, entries: string[] = [], extra: string[] = [];
  let start: number | undefined, result: number | undefined, exact = false, size = 0, text: string | undefined;
  return {
    word(name, said) {
      const value = said ?? 0, isOn = said !== 0; // flags are on without a number
      switch (name) {
        case 'fftype': form.type = FORM_TYPES[value] ?? 'text'; break;
        case 'fftypetxt': if (FORM_INPUTS[value]) form.input = FORM_INPUTS[value]!; break;
        case 'ffprot': form.enabled = !isOn; break;
        case 'ffsize': exact = isOn; break;
        case 'ffhps': size = value / 2; break;
        case 'ffmaxlen': if (value) form.maxLength = value; break;
        case 'ffdefres': start = value; break;
        case 'ffres': result = value; break;
        case 'ffrecalc': if (isOn) extra.push('<w:calcOnExit/>'); break;
        case 'ffname': reader.enter(capture((name) => { if (name) form.name = name; })); break;
        case 'ffdeftext': reader.enter(capture((content) => { text = content; })); break;
        case 'ffformat': reader.enter(capture((format) => { if (format) form.format = format; })); break;
        case 'ffl': reader.enter(capture((entry) => { entries.push(entry); })); break;
        case 'ffownhelp': case 'ffownstat': case 'ffhaslistbox': break;
        default: {
          const element = entryOf(FORM_EXTRA, name);
          if (!element) return false;
          const isText = element.endsWith('Text');
          reader.enter(capture((content) => { if (content) extra.push(`<w:${element}${isText ? ' w:type="text"' : ''} w:val="${escapeAttribute(content)}"/>`); }));
        }
      }
      return true;
    },
    close() {
      const known = result !== undefined && result !== UNKNOWN;
      if (!reader.fieldIn) return;
      reader.fieldIn.form = {
        ...form,
        ...(form.type === 'text' ? text && { default: text } : form.type === 'checkbox'
          ? { default: start === 1, ...(known && { checked: result === 1 }), ...(exact && size && { size }) } : { default: start ?? 0, ...(known && { selected: result! }), entries }),
        ...(extra.length && { extra: extra.join('') }),
      };
    },
  };
}

// ---- entries of indexes and tables of contents ----

const entryText = (text: string): string => text.replace(/(?:(?<! ) +)?\n+/g, ' ').trim().replace(/["\\]/g, '\\$&');
const LONGEST_ENTRY = 1 << 14, BETWEEN: Readonly<Record<string, string>> = { par: '\n', line: '\n', sect: '\n', page: '\n', tab: '\t' };

// They are fields that show nothing. In RTF their text is that of the document as well, unless some of it is hidden (asked of Word 2021).
function entryIn(reader: Reader, done: (written: string) => void): Destination {
  if (reader.look.hidden === true || hidesText(reader)) return newStory(reader, (text) => done(entryText(plainOf(text))), { piece: true });
  const shown = body(reader);
  let written = '';
  return {
    ...shown,
    text(text) { written += text; shown.text!(text); },
    word(name, value) { written += entryOf(BETWEEN, name) ?? ''; return shown.word!(name, value); },
    close: () => done(entryText(written)),
  };
}

// Whether anything is hidden in the rest of the group.
function hidesText({ scanner: { data, at } }: Reader): boolean {
  let depth = 0;
  for (const [part, hides] of new TextDecoder('latin1').decode(data.subarray(at, at + LONGEST_ENTRY)).matchAll(/\\(v)(?![0a-z-])|\\[^]|[{}]/g)) {
    if (hides) return true;
    if (part === '{') depth++;
    else if (part === '}' && !depth--) return false;
  }
  return false;
}

export function indexEntry(reader: Reader): Destination {
  const { story } = reader.group, at = reader.look;
  let more = '';
  const entry = entryIn(reader, (written) => { if (written) field(story, `XE "${written}"${more}`, at); });
  return {
    ...entry,
    word(name, value) {
      if (name === 'bxe') more += ' \\b';
      else if (name === 'ixe') more += ' \\i';
      else if (name === 'xef') more += ` \\f "${String.fromCharCode(value ?? 65)}"`;
      else if (name === 'txe' || name === 'rxe') reader.enter(capture((text) => { more += ` \\${name[0]} "${text.replace(/["\\]/g, '\\$&')}"`; }));
      else if (name === 'yxe' || name === 'pxe') reader.enter(capture((text) => { more += ` \\y "${text.replace(/["\\]/g, '\\$&')}"`; }));
      else return entry.word!(name, value);
      return true;
    },
  };
}

export function contentsEntry(reader: Reader, hasNumber: boolean): Destination {
  const { story } = reader.group, at = reader.look;
  let table = 'C', level = 1;
  const entry = entryIn(reader, (written) => { if (written) field(story, `TC "${written}" \\f ${table} \\l "${level}"${hasNumber ? '' : ' \\n'}`, at); });
  return {
    ...entry,
    word(name, value = 1) {
      if (name === 'tcf') table = String.fromCharCode(value);
      else if (name === 'tcl') level = value;
      else return entry.word!(name, value);
      return true;
    },
  };
}

function field(story: Reader['group']['story'], instruction: string, props: RawCharacter): void {
  story.marker({ type: 'fieldStart', instruction } as Embed, props);
  story.marker({ type: 'fieldEnd' }, props);
}
