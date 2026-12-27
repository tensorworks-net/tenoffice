// Word's fields → elements that show the same (§7.3–7.9). One that was read from OpenDocument has its element still;
// what there is nothing like is written as a mark with the instruction, which LibreOffice keeps.
import { entryOf } from '../../core/entries.ts';
import { writeDataStyle } from '../../core/odf/data-styles.ts';
import { parseKept } from '../../core/odf/kept.ts';
import { integer } from '../../core/odf/values.ts';
import type { DocumentProperties } from '../../core/document/document.ts';
import { xml, type XmlElement } from '../../core/package/xml.ts';
import type { FieldStart } from '../model.ts';
import { parseInstruction, type Instruction } from '../fields/instruction.ts';
import { fromPicture } from './dates.ts';
import type { OdtTarget } from './write-context.ts';

type Attributes = Readonly<Record<string, string | number | undefined>>;
type Written = readonly [name: string, attributes?: Attributes, empty?: true];
type Writer = (instruction: Instruction, target: OdtTarget, field: FieldStart, shown: string) => Written | undefined;

// ---- formats ----

const FORMATS: Readonly<Record<string, string>> = { arabic: '1', roman: 'i', ROMAN: 'I', alphabetic: 'a', ALPHABETIC: 'A', ordinal: '1st', cardtext: 'One', ordtext: 'First' };
const numberFormat = ({ formats }: Instruction): string | undefined => {
  for (const format of formats) {
    const own = entryOf(FORMATS, format) ?? (/^(roman|alphabetic)$/i.test(format) ? entryOf(FORMATS, /^[A-Z]/.test(format) ? format.toUpperCase() : format.toLowerCase()) : entryOf(FORMATS, format.toLowerCase()));
    if (own) return own;
  }
  return undefined;
};

const dataStyle = ({ switches }: Instruction, { book }: OdtTarget): string | undefined => {
  const moment = switches.get('@'), number = switches.get('#'), code = moment ? fromPicture(moment) : number;
  return code ? book.add('N', (name) => writeDataStyle(code, name || 'N')) : undefined;
};

// ---- by name ----

// LibreOffice shows what the properties of the document say now, and nothing if they say nothing. Word shows what the field
// had last: where that is something else it stays, as a field that is not updated. Who made or changed the document LibreOffice
// only shows if it knows when.
const property = (name: string, valueOf: (properties: DocumentProperties) => string | number | boolean | undefined): Writer => (_, { shared: { document, fromOdf } }, { locked }, shown) =>
  [name, { 'text:fixed': locked || (!fromOdf && String(valueOf(document.properties) ?? '') !== shown.trim()) ? 'true' : undefined }];
const CUSTOM: Readonly<Record<string, 'company' | 'manager' | 'category' | 'status'>> = { Company: 'company', Manager: 'manager', category: 'category', contentStatus: 'status' };
const custom = (name: string) => ({ custom: all, ...properties }: DocumentProperties): string | number | boolean | undefined => {
  const known = entryOf(CUSTOM, name);
  return known ? properties[known] : entryOf(all ?? {}, name);
};
const counting = (name: string): Writer => (instruction) => [name, { 'style:num-format': numberFormat(instruction) ?? '1' }];
const moment = (name: string, key?: 'created' | 'modified' | 'printed'): Writer => (instruction, target, { locked }) => {
  const { document, fromOdf } = target.shared, isUnknown = key && !fromOdf && !document.properties[key];
  return [name, { 'text:fixed': locked || isUnknown ? 'true' : undefined, 'style:data-style-name': dataStyle(instruction, target) }];
};
const REFERENCES = [['p', 'direction'], ['r', 'number'], ['n', 'number-no-superior'], ['w', 'number-all-superior']] as const;

// The fields that DOCPROPERTY is another way to write.
const PROPERTIES: Readonly<Record<string, string>> = {
  title: 'TITLE', subject: 'SUBJECT', keywords: 'KEYWORDS', comments: 'COMMENTS', author: 'AUTHOR', 'last author': 'LASTSAVEDBY', 'revision number': 'REVNUM', pages: 'NUMPAGES', words: 'NUMWORDS', characters: 'NUMCHARS',
};

const WRITERS: Readonly<Record<string, Writer>> = {
  PAGE: (instruction) => ['text:page-number', { 'style:num-format': numberFormat(instruction), 'text:select-page': 'current' }],
  NUMPAGES: counting('text:page-count'), NUMWORDS: counting('text:word-count'), NUMCHARS: counting('text:character-count'), SECTIONPAGES: counting('loext:page-count-range'),
  DATE: moment('text:date'), TIME: moment('text:time'), CREATEDATE: moment('text:creation-date', 'created'), SAVEDATE: moment('text:modification-date', 'modified'), PRINTDATE: moment('text:print-date', 'printed'),
  TITLE: property('text:title', ({ title }) => title), SUBJECT: property('text:subject', ({ subject }) => subject), KEYWORDS: property('text:keywords', ({ keywords }) => keywords), COMMENTS: property('text:description', ({ description }) => description),
  AUTHOR: property('text:initial-creator', ({ author, created }) => created && author), LASTSAVEDBY: property('text:creator', ({ lastAuthor, modified }) => modified && lastAuthor), REVNUM: property('text:editing-cycles', ({ revision }) => revision),
  EDITTIME: property('text:editing-duration', () => undefined), TEMPLATE: (_, { shared: { fromOdf } }) => (fromOdf ? ['text:template-name', { 'text:display': 'name-and-extension' }] : undefined),
  // Without a word on whether it is updated LibreOffice leaves it as it is. Told that it is, it shows its own user at once.
  USERNAME: (_, __, { locked }) => ['text:author-name', { 'text:fixed': locked ? 'true' : undefined }], USERINITIALS: (_, __, { locked }) => ['text:author-initials', { 'text:fixed': locked ? 'true' : undefined }],
  FILENAME: ({ switches }, _, { locked }) => ['text:file-name', { 'text:display': switches.has('p') ? 'full' : 'name-and-extension', 'text:fixed': locked ? 'true' : undefined }],
  STYLEREF: ({ arguments: [style = ''], switches }, { shared: { names, document } }) => {
    const level = integer(style) ?? integer(/^heading (\d)$/i.exec(style)?.[1]), heading = level !== undefined && level > 0 && level < 10;
    if (heading && !['p', 'l', 'w', 'r', 't'].some((flag) => switches.has(flag))) return ['text:chapter', {
      'text:display': switches.has('s') ? 'plain-number' : switches.has('n') ? 'number' : 'name', 'text:outline-level': level,
    }];
    const wanted = heading ? 'heading ' + level : style.toLowerCase();
    const id = Object.keys(document.styles).find((one) => entryOf(document.styles, one)!.name.toLowerCase() === wanted);
    if (id === undefined || switches.has('s')) return undefined;
    return ['loext:style-ref', {
      'text:ref-name': names.shown(id), 'text:reference-format': REFERENCES.find(([letter]) => switches.has(letter))?.[1] ?? 'text',
      'loext:reference-from-bottom': switches.has('l') ? 'true' : undefined, 'loext:reference-hide-non-numerical': switches.has('t') ? 'true' : undefined,
    }];
  },
  DOCPROPERTY: (instruction, ...rest) => {
    const { arguments: [name = ''] } = instruction, same = entryOf(PROPERTIES, name.toLowerCase());
    if (same) return entryOf(WRITERS, same)!(instruction, ...rest);
    if (name.toLowerCase() === 'paragraphs') return ['text:paragraph-count'];
    if (!name) return undefined;
    const [element, attributes] = property('text:user-defined', custom(name))(instruction, ...rest)!;
    return [element, { 'text:name': name, ...attributes }];
  },
  DOCVARIABLE: ({ arguments: [name = ''] }, { shared }) => {
    if (!name || !(Object.hasOwn((shared.document.settings.variables ?? {}), name))) return undefined;
    shared.variables.set(name, 'user');
    return ['text:user-field-get', { 'text:name': name }];
  },
  REF: ({ arguments: [name = ''], switches }) => (!name ? undefined
    : ['text:bookmark-ref', { 'text:reference-format': REFERENCES.find(([letter]) => switches.has(letter))?.[1] ?? 'text', 'text:ref-name': name }]),
  PAGEREF: ({ arguments: [name = ''], switches }) => (name ? ['text:bookmark-ref', { 'text:reference-format': switches.has('p') ? 'direction' : 'page', 'text:ref-name': name }] : undefined),
  NOTEREF: ({ arguments: [name = ''], switches }, { shared }) => {
    const note = shared.notes.get(name);
    return note === undefined ? undefined : ['text:note-ref', { 'text:note-class': note.type, 'text:reference-format': switches.has('p') ? 'direction' : 'text', 'text:ref-name': note.id }];
  },
  SEQ: (instruction, { shared }) => {
    const { arguments: [name = ''], switches } = instruction, variable = name.replace(/[^\p{L}\p{N}_.-]/gu, '_'), from = switches.get('r');
    if (!variable || switches.has('c') || switches.has('h')) return undefined;
    shared.sequences.add(variable);
    return ['text:sequence', { 'text:name': variable, 'text:formula': from ? `ooow:${from}` : `ooow:${variable}+1`, 'style:num-format': numberFormat(instruction) ?? '1' }];
  },
  MERGEFIELD: ({ arguments: [name = ''] }) => (name ? ['text:database-display', { 'text:table-name': '', 'text:table-type': 'table', 'text:column-name': name, 'text:database-name': '' }] : undefined),
  FILLIN: ({ arguments: [prompt = ''] }) => ['text:text-input', { 'text:description': prompt }],
  MACROBUTTON: ({ arguments: [macro = ''] }) => (/^(none|nomacro|acceptallchangesshown|donothing)$/i.test(macro) ? ['text:placeholder', { 'text:placeholder-type': 'text' }] : undefined),
  XE: ({ arguments: [entry = ''], switches }) => {
    const [text = '', ...above] = entry.replaceAll('\\:', '\u0001').split(':').map((part) => part.replaceAll('\u0001', ':').trim()).reverse(), [key1, key2] = above.reverse();
    return text ? ['text:alphabetical-index-mark', { 'text:string-value': text, 'text:key1': key1, 'text:key2': key2, 'text:main-entry': switches.has('b') ? 'true' : undefined }, true] : undefined;
  },
  TC: ({ arguments: [text = ''], switches }) => (text ? ['text:toc-mark', { 'text:string-value': text, 'text:outline-level': integer(switches.get('l')) ?? 1 }, true] : undefined),
};

// The element for a field that shows this text. Undefined: it has none.
export function writeField(field: FieldStart, shown: string, target: OdtTarget): XmlElement | undefined {
  const instruction = parseInstruction(field.instruction), [kept] = field.extra ? parseKept(field.extra) : [];
  if (kept && /^(text|loext):/.test(kept.name)) {
    const { attributes } = kept;
    if (kept.name === 'text:sequence' && attributes['text:name']) target.shared.sequences.add(attributes['text:name']);
    return xml(kept.name, { ...attributes, 'style:data-style-name': dataStyle(instruction, target) }, EMPTY.test(kept.name) ? undefined : shown);
  }
  if (kept || field.form || field.code) return undefined;
  const written = entryOf(WRITERS, instruction.name)?.(instruction, target, field, shown);
  return written && xml(written[0], written[1], written[2] ? undefined : shown);
}
const EMPTY = /(?<!bibliography-)mark(-start|-end)?$|^text:database-(next|row-select)$/;
