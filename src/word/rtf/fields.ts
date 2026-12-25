// Fields: the code of one, and what it last came to. Links become formatting of the text they are on, symbols and phonetic
// guides, which have no other way of being written, become what they stand for.
import { entryOf } from '../../core/entries.ts';
import { escapeAttribute } from '../../core/package/xml.ts';
import { toBase64 } from '../../core/base64.ts';
import type { Hyperlink } from '../../core/text/properties.ts';
import { isParagraph, type Embed, type Inline, type RichText } from '../../core/text/text.ts';
import { sliceText } from '../../core/text/delta.ts';
import type { FieldStart, FormField, Ruby } from '../model.ts';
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
  kind?: 'field' | 'link' | 'done';        // done: its result is not needed
  link?: Hyperlink;
  props?: RawCharacter;                    // of its code
}

const NOTHING: Destination = { word: () => false };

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
      if (field.kind === 'field') story.marker({ type: 'fieldEnd' }, field.props);
    },
  };
}

export function fieldCode(reader: Reader): Destination {
  const field = reader.fieldIn, { story } = reader.group, link = reader.group.link, at = reader.useCharacter();
  if (!field) return NOTHING;
  return newStory(reader, (code) => {
    const { instruction, code: more, props = at } = instructionOf(code), here = link ? { ...props, link } : props;
    field.props = here;
    if (!more || /^EQ\b/i.test(instruction)) {
      const symbol = symbolOf(instruction, reader), target = symbol ? undefined : linkOf(instruction), ruby = symbol || target ? undefined : rubyOf(instruction, code);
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
    const { form, data, isLocked, isDirty } = field;
    story.marker({
      type: 'fieldStart', instruction, ...(more && { code: more }), ...(isLocked && { locked: true }), ...(isDirty && { dirty: true }), ...(form && { form }), ...(data && !form && { data }),
    } as FieldStart, here);
  }, { piece: true });
}

// The text goes on in the paragraph that the field is in.
export function fieldResult(reader: Reader): Destination | null {
  const field = reader.fieldIn;
  if (field?.kind === 'done') return null;
  if (field?.link) reader.group.link = field.link;
  reader.fieldIn = undefined;
  return { ...body(reader), close: () => { reader.fieldIn = field; } };
}

export const fieldData = (reader: Reader): Destination => captureData((data) => { if (reader.fieldIn && data.length) reader.fieldIn.data = toBase64(data); });

// The code as text, and as it stood there if there is more to it than that.
function instructionOf(code: RichText): Pick<FieldStart, 'instruction' | 'code'> & { readonly props?: RawCharacter } {
  let instruction = '', more = code.blocks.length > 1, props: RawCharacter | undefined;
  for (const block of code.blocks) {
    if (!isParagraph(block)) continue;
    if (instruction) instruction += ' ';
    for (const { text, embed, props: own } of block.content as readonly Inline[]) {
      if (text?.trim()) props ??= own;
      if (text !== undefined) instruction += text;
      else if (embed?.type === 'fieldStart') {
        instruction += `\x13 ${(embed as FieldStart).instruction} \x14`;
        more ||= (embed as FieldStart).code !== undefined;
      } else if (embed?.type === 'fieldEnd') instruction += '\x15';
      else more = true;
    }
  }
  return { instruction: instruction.trim(), ...(more && { code }), ...(props && { props }) };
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
function rubyOf(instruction: string, code: RichText): Ruby | undefined {
  const found = RUBY.exec(instruction);
  if (!found || !/\\\*/.test(found[1]!) || code.blocks.length !== 1 || !isParagraph(code.blocks[0])) return undefined;
  const [all, options, raise, small] = found, lead = plainOf(code).search(/\S/), end = instruction.lastIndexOf(')');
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
    word(name, value = 0) {
      switch (name) {
        case 'fftype': form.type = FORM_TYPES[value] ?? 'text'; break;
        case 'fftypetxt': if (FORM_INPUTS[value]) form.input = FORM_INPUTS[value]!; break;
        case 'ffprot': form.enabled = value === 0; break;
        case 'ffsize': exact = value !== 0; break;
        case 'ffhps': size = value / 2; break;
        case 'ffmaxlen': if (value) form.maxLength = value; break;
        case 'ffdefres': start = value; break;
        case 'ffres': result = value; break;
        case 'ffrecalc': if (value) extra.push('<w:calcOnExit/>'); break;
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

const entryText = (text: RichText): string => plainOf(text).replace(/(?:(?<! ) +)?\n+/g, ' ').trim().replace(/["\\]/g, '\\$&');

// They are hidden text in RTF, and fields that show nothing elsewhere.
export function indexEntry(reader: Reader): Destination {
  const { story } = reader.group, at = reader.look;
  let more = '';
  const entry = newStory(reader, (text) => {
    const written = entryText(text);
    if (written) field(story, `XE "${written}"${more}`, at);
  }, { piece: true });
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
  const entry = newStory(reader, (text) => {
    const written = entryText(text);
    if (written) field(story, `TC "${written}" \\f ${table} \\l "${level}"${hasNumber ? '' : ' \\n'}`, at);
  }, { piece: true });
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
