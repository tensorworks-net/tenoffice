// Fields (§7.3–7.9), each an element of its own around what it shows ↔ Word's instructions. What a field has that the
// instruction cannot say is kept as the element itself, which is what gets written again. One that Word has nothing
// like is QUOTE there: it shows what it showed.
import { entryOf } from '../../core/entries.ts';
import { serialize, xml, textContent, type XmlElement } from '../../core/package/xml.ts';
import { integer, type Attributes } from '../../core/odf/values.ts';
import type { ListLevel } from '../model.ts';
import { toPicture } from './dates.ts';
import { toWordName } from './names.ts';
import { readNumberFormat } from './numbers.ts';

export interface ReadField {
  readonly instruction: string;
  readonly extra?: string;
  readonly locked?: true;
  readonly shown?: false;                  // a mark in the text, without a result
}
export interface FieldSource {
  readonly format: (style: string | undefined) => string | undefined; // the code of a data style
  readonly isUserField: (name: string) => boolean;
  readonly chapter: (level: number) => ListLevel | undefined;
}

type Reader = (attributes: Attributes, element: XmlElement, source: FieldSource) => { readonly code: string; readonly exact?: boolean; readonly locked?: boolean; readonly shown?: false };

export const argument = (text: string): string => `"${text.replace(/\s+/g, ' ').replace(/(["\\])/g, '\\$1')}"`;
const word = (text: string): string => (/^[^\s"\\{}]+$/.test(text) ? text : argument(text));

// ---- formats ----

// The switch for a number's format, as Word's instructions have them.
const SWITCHES: Readonly<Record<string, string>> = {
  decimal: 'Arabic', lowerRoman: 'roman', upperRoman: 'ROMAN', lowerLetter: 'alphabetic', upperLetter: 'ALPHABETIC', ordinal: 'Ordinal', cardinalText: 'CardText', ordinalText: 'OrdText',
};
export const formatSwitch = (format: string | undefined): string => {
  const name = readNumberFormat(format);
  return name === undefined ? '' : ` \\* ${entryOf(SWITCHES, name) ?? 'Arabic'}`;
};
const exactFormat = (format: string | undefined): boolean => format === undefined || ['1', 'i', 'I', 'a', 'A', '1st', 'First', 'One'].includes(format);

const picture = (attributes: Attributes, { format }: FieldSource): string => {
  const code = format(attributes['style:data-style-name']);
  return code && !/^general$/i.test(code) ? ` \\@ ${argument(toPicture(code))}` : '';
};
const numeric = (attributes: Attributes, { format }: FieldSource): string => {
  const code = format(attributes['style:data-style-name']);
  return code && !/^(general|@)$/i.test(code) ? ` \\# ${argument(code)}` : '';
};

const plain = (code: string): Reader => (attributes) => ({ code, exact: true, ...(attributes['text:fixed'] === 'true' && { locked: true }) });
const moment = (code: string, value?: string): Reader => (attributes, _, source) => {
  const locked = attributes['text:fixed'] === 'true';
  return { code: `${code}${picture(attributes, source)}`, exact: !locked && !attributes['text:date-adjust'] && !attributes['text:time-adjust'] && !(value && entryOf(attributes, value) && locked), locked };
};
const quoted: Reader = (_, element) => ({ code: `QUOTE ${argument(textContent(element))}` });
const counting = (code: string): Reader => (attributes) => ({ code: `${code}${attributes['style:num-format'] === '1' ? '' : formatSwitch(attributes['style:num-format'])}`, exact: exactFormat(attributes['style:num-format']) });

// ---- references ----

const REFERENCES: Readonly<Record<string, readonly [code: string, more: string, exact?: true]>> = {
  text: ['REF', '', true], page: ['PAGEREF', '', true], direction: ['REF', ' \\p', true], number: ['REF', ' \\r', true], 'number-no-superior': ['REF', ' \\n', true], 'number-all-superior': ['REF', ' \\w', true],
  chapter: ['REF', ' \\r'], 'category-and-value': ['REF', ''], caption: ['REF', ''], value: ['REF', ''],
};
const reference = (kind: string): Reader => (attributes) => {
  const name = attributes['text:ref-name'] ?? '', format = attributes['text:reference-format'] ?? 'text', [code, more, exact] = entryOf(REFERENCES, format) ?? REFERENCES['text']!;
  const own = kind === 'sequence' ? sequenceMark(name, format) : name, note = kind === 'note';
  return { code: `${note && code === 'REF' && !more ? 'NOTEREF' : code} ${word(own)}${more} \\h`, exact: Boolean(exact) && kind === 'bookmark' && !attributes['loext:reference-language'] };
};
const styleReference: Reader = (attributes) => {
  const name = attributes['text:ref-name'] ?? attributes['loext:style-name'] ?? '';
  const style = toWordName('paragraph', toWordName('text', name));
  const format = entryOf(REFERENCES, attributes['text:reference-format'] ?? 'text')?.[1] ?? '';
  const flag = (key: string): boolean => (entryOf(attributes, 'text:' + key) ?? entryOf(attributes, 'loext:' + key)) === 'true';
  const last = flag('reference-from-bottom') ? ' \\l' : '', digits = flag('reference-hide-non-numerical') ? ' \\t' : '';
  return { code: `STYLEREF ${argument(style)}${format}${last}${digits}` };
};

// The bookmarks for what may be referred to of a caption: 'Figure 1', the number alone, what follows it, or all.
const PARTS: Readonly<Record<string, string>> = { 'category-and-value': '_label', caption: '_caption', text: '_text', chapter: '_text', direction: '', page: '', value: '' };
export const sequenceMark = (name: string, format: string): string => `${name}${entryOf(PARTS, format) ?? ''}`;

// ---- conditions ----

const CONDITION = /^(?:ooow:\s*)?(\[?[\p{L}_][\p{L}\p{N}_.\s]*?(?:\]\s*)?)(==|!=|<=|>=|<|>|=|\bEQ\b|\bNEQ\b|\bL\b|\bG\b|\bLEQ\b|\bGEQ\b)(.*)$/isu;
const OPERATORS: Readonly<Record<string, string>> = { '==': '=', EQ: '=', '!=': '<>', NEQ: '<>', L: '<', G: '>', LEQ: '<=', GEQ: '>=' };

function condition(text: string | undefined, { isUserField }: FieldSource): string | undefined {
  const [, left, operator, right] = CONDITION.exec(text?.trim() ?? '') ?? [];
  if (!left || !operator || right === undefined || /[()|&]/.test(right)) return undefined;
  const name = left.trim().replace(/^\[|\]$/g, '').trim(), value = right.trim().replace(/^"|"$/g, '');
  return `\x13 ${isUserField(name) ? 'DOCVARIABLE' : 'REF'} ${word(name)} \x14\x15 ${entryOf(OPERATORS, operator.toUpperCase()) ?? operator} ${argument(value)}`;
}

const conditional: Reader = (attributes, element, source) => {
  const test = condition(attributes['text:condition'], source), yes = attributes['text:string-value-if-true'] ?? '', no = attributes['text:string-value-if-false'] ?? attributes['text:string-value'] ?? '';
  return { code: test ? `IF ${test} ${argument(yes)} ${argument(no)}` : `QUOTE ${argument(textContent(element))}` };
};

// ---- all of them ----

const CHAPTERS: Readonly<Record<string, string>> = { name: '', number: ' \\n', 'plain-number': ' \\s' };
const LEVELS = ['text:key1', 'text:key2'];
const indexed: Reader = (attributes, element) => {
  const text = attributes['text:string-value'] ?? textContent(element), parts = [...LEVELS.map((key) => entryOf(attributes, key)), text].filter(Boolean).map((part) => part!.replaceAll(':', '\\:'));
  return { code: `XE ${argument(parts.join(':')).replaceAll('\\\\:', '\\:')}${attributes['text:main-entry'] === 'true' ? ' \\b' : ''}`, shown: false };
};
const listed = (kind: string): Reader => (attributes) =>
  ({ code: `TC ${argument(attributes['text:string-value'] ?? '')}${kind} \\l ${integer(attributes['text:outline-level']) ?? 1}`, shown: false });

const READERS: Readonly<Record<string, Reader>> = {
  'text:page-number': (attributes) => {
    const shift = integer(attributes['text:page-adjust']) ?? 0, which = attributes['text:select-page'] ?? 'current', by = shift + (which === 'next' ? 1 : which === 'previous' ? -1 : 0), format = formatSwitch(attributes['style:num-format']);
    return by ? { code: `= \x13 PAGE \x14\x15 ${by < 0 ? '-' : '+'} ${Math.abs(by)}${format}` } : { code: `PAGE${format}`, exact: exactFormat(attributes['style:num-format']) };
  },
  'text:page-count': counting('NUMPAGES'), 'text:word-count': counting('NUMWORDS'), 'text:character-count': counting('NUMCHARS'), 'text:paragraph-count': plain('DOCPROPERTY Paragraphs'),
  'loext:page-count-range': counting('SECTIONPAGES'),
  'text:date': moment('DATE', 'text:date-value'), 'text:time': moment('TIME', 'text:time-value'),
  'text:creation-date': moment('CREATEDATE'), 'text:creation-time': moment('CREATEDATE'), 'text:modification-date': moment('SAVEDATE'), 'text:modification-time': moment('SAVEDATE'), 'text:print-date': moment('PRINTDATE'), 'text:print-time': moment('PRINTDATE'),
  'text:title': plain('TITLE'), 'text:subject': plain('SUBJECT'), 'text:keywords': plain('KEYWORDS'), 'text:description': plain('COMMENTS'), 'text:initial-creator': plain('AUTHOR'), 'text:creator': plain('LASTSAVEDBY'),
  'text:author-name': (attributes) => ({ code: 'USERNAME', exact: attributes['text:fixed'] !== 'false', locked: attributes['text:fixed'] === 'true' }),
  'text:author-initials': (attributes) => ({ code: 'USERINITIALS', exact: attributes['text:fixed'] !== 'false', locked: attributes['text:fixed'] === 'true' }),
  'text:editing-cycles': plain('REVNUM'), 'text:editing-duration': () => ({ code: 'EDITTIME' }), 'text:template-name': (attributes) => ({ code: 'TEMPLATE', exact: attributes['text:display'] === 'name-and-extension' }),
  'text:file-name': (attributes) => {
    const display = attributes['text:display'] ?? 'full', locked = attributes['text:fixed'] === 'true';
    return { code: display === 'full' || display === 'path' ? 'FILENAME \\p' : 'FILENAME', exact: !locked && (display === 'full' || display === 'name-and-extension'), locked };
  },
  'text:chapter': (attributes, _, source) => {
    const level = integer(attributes['text:outline-level']) ?? 1, display = attributes['text:display'] ?? 'name';
    const field = 'STYLEREF ' + level, more = entryOf(CHAPTERS, display);
    if (more !== undefined) return { code: field + more, exact: true };
    const chapter = source.chapter(level);
    if (!chapter || chapter.format === 'none' || (display !== 'number-and-name' && display !== 'plain-number-and-name')) return { code: field };
    // Word combines the two references in one QUOTE. Writer turns a tab or a line break into a space.
    const number = display === 'number-and-name' ? ' \\n' : ' \\s', gap = chapter.follow === 'nothing' ? '' : ' ';
    return { code: `QUOTE "\x13 ${field}${number} \x14\x15${gap}\x13 ${field} \x14\x15"` };
  },
  'loext:style-ref': styleReference, 'text:style-ref': styleReference,
  'text:user-defined': (attributes, _, source) => ({ code: `DOCPROPERTY ${word(attributes['text:name'] ?? '')}${numeric(attributes, source)}` }),
  'text:user-field-get': (attributes, _, source) => ({ code: `DOCVARIABLE ${word(attributes['text:name'] ?? '')}${numeric(attributes, source)}`, exact: false, ...(attributes['text:display'] === 'none' && { shown: false }) }),
  'text:user-field-input': ({ 'text:name': name = '' }) => ({ code: `DOCVARIABLE ${word(name)}` }),
  'text:variable-set': (attributes, element, source) => ({ code: `SET ${word(attributes['text:name'] ?? '')} ${argument(attributes['office:string-value'] ?? attributes['office:value'] ?? textContent(element))}${numeric(attributes, source)}`, ...(attributes['text:display'] === 'none' && { shown: false }) }),
  'text:variable-get': (attributes, _, source) => ({ code: `REF ${word(attributes['text:name'] ?? '')}${numeric(attributes, source)}` }),
  'text:variable-input': ({ 'text:name': name = '', 'text:description': prompt = '' }, element) => ({ code: `ASK ${word(name)} ${argument(prompt)} \\d ${argument(textContent(element))}` }),
  'text:text-input': ({ 'text:description': prompt = '' }, element) => ({ code: `FILLIN ${argument(prompt)} \\d ${argument(textContent(element))}` }),
  'text:placeholder': (_, element) => ({ code: `MACROBUTTON None ${textContent(element).replace(/[\\"]/g, '').replace(/\s+/g, ' ')}` }),
  'text:execute-macro': ({ 'text:name': name = '' }, element) => ({ code: `MACROBUTTON ${word(name)} ${textContent(element).replace(/[\\"]/g, '').replace(/\s+/g, ' ')}` }),
  'text:expression': (attributes, element, source) => {
    const formula = (attributes['text:formula'] ?? '').replace(/^\w+:/, '');
    return { code: `${/^[\d\s.+\-*/%()]+$/.test(formula) ? `= ${formula}` : `QUOTE ${argument(textContent(element))}`}${numeric(attributes, source)}` };
  },
  'text:sequence': (attributes) => {
    const { 'text:name': name = '', 'text:formula': formula = '' } = attributes, usual = formula.replace(/^\w+:/, '').replace(/\s/g, '') === `${name.replace(/\s/g, '')}+1`, fixed = /^(?:\w+:)?\s*(\d+)\s*$/.exec(formula)?.[1];
    return { code: `SEQ ${word(name)}${formatSwitch(attributes['style:num-format'])}${fixed ? ` \\r ${fixed}` : ''}`, exact: usual && exactFormat(attributes['style:num-format']) && attributes['text:ref-name'] === undefined };
  },
  'text:bookmark-ref': reference('bookmark'), 'text:reference-ref': reference('reference'), 'text:sequence-ref': reference('sequence'), 'text:note-ref': reference('note'),
  'text:conditional-text': conditional, 'text:hidden-text': (attributes, _, source) => {
    const test = condition(attributes['text:condition'], source), text = attributes['text:string-value'] ?? '';
    return { code: test ? `IF ${test} "" ${argument(text)}` : `QUOTE ${argument(text)}` };
  },
  'text:database-display': ({ 'text:column-name': name = '' }) => ({ code: `MERGEFIELD ${word(name)}` }), 'text:database-next': () => ({ code: 'NEXT', shown: false }), 'text:database-row-number': () => ({ code: 'MERGEREC' }),
  'text:database-row-select': () => ({ code: 'NEXT', shown: false }),
  'text:bibliography-mark': ({ 'text:identifier': id = '' }) => ({ code: `CITATION ${word(id)}` }),
  'text:alphabetical-index-mark': indexed, 'text:alphabetical-index-mark-start': indexed,
  'text:toc-mark': listed(''), 'text:toc-mark-start': listed(''), 'text:user-index-mark': listed(' \\f U'), 'text:user-index-mark-start': listed(' \\f U'),
};
for (const name of ['printed-by', 'table-count', 'image-count', 'object-count', 'database-name', 'measure', 'page-variable-get', 'dde-connection', 'sheet-name', 'table-formula', 'page-continuation', 'page-continuation-string', 'meta-field']) (READERS as Record<string, Reader>)[`text:${name}`] = quoted;

export function readField(element: XmlElement, source: FieldSource): ReadField | undefined {
  const { name, attributes } = element, reader = entryOf(READERS, name) ?? (/^(text|loext):sender-/.test(name) ? quoted : undefined);
  if (!reader) return undefined;
  const { code, exact, locked, shown } = reader(attributes, element, source), { 'style:data-style-name': _, ...own } = attributes; // how it looks, the instruction says
  return { instruction: ` ${code} `, ...(!exact && { extra: serialize(xml(name, own)) }), ...(locked && { locked }), ...(shown === false && { shown }) };
}

