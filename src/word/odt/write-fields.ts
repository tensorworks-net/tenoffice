// Word's fields → elements that show the same (§7.3–7.9). One that was read from OpenDocument has its element still;
// what there is nothing like is written as a mark with the instruction, which LibreOffice keeps.
import { entryOf } from '../../core/entries.ts';
import { writeDataStyle } from '../../core/odf/data-styles.ts';
import { parseKept } from '../../core/odf/kept.ts';
import { integer } from '../../core/odf/values.ts';
import { xml, type XmlElement } from '../../core/package/xml.ts';
import type { FieldStart } from '../model.ts';
import { parseInstruction, type Instruction } from '../fields/instruction.ts';
import { fromPicture } from './dates.ts';
import type { OdtTarget } from './write-context.ts';

type Attributes = Readonly<Record<string, string | number | undefined>>;
type Written = readonly [name: string, attributes?: Attributes, empty?: true];
type Writer = (instruction: Instruction, target: OdtTarget, field: FieldStart) => Written | undefined;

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

const plain = (name: string): Writer => () => [name];
const counting = (name: string): Writer => (instruction) => [name, { 'style:num-format': numberFormat(instruction) ?? '1' }];
const moment = (name: string): Writer => (instruction, target, { locked }) => [name, { 'text:fixed': locked ? 'true' : undefined, 'style:data-style-name': dataStyle(instruction, target) }];
const REFERENCES = [['p', 'direction'], ['r', 'number'], ['n', 'number-no-superior'], ['w', 'number-all-superior']] as const;

const PROPERTIES: Readonly<Record<string, string>> = {
  title: 'text:title', subject: 'text:subject', keywords: 'text:keywords', comments: 'text:description', author: 'text:initial-creator', 'last author': 'text:creator', 'revision number': 'text:editing-cycles', pages: 'text:page-count', words: 'text:word-count',
  characters: 'text:character-count', paragraphs: 'text:paragraph-count',
};

const WRITERS: Readonly<Record<string, Writer>> = {
  PAGE: (instruction) => ['text:page-number', { 'style:num-format': numberFormat(instruction), 'text:select-page': 'current' }],
  NUMPAGES: counting('text:page-count'), NUMWORDS: counting('text:word-count'), NUMCHARS: counting('text:character-count'), SECTIONPAGES: counting('loext:page-count-range'),
  DATE: moment('text:date'), TIME: moment('text:time'), CREATEDATE: moment('text:creation-date'), SAVEDATE: moment('text:modification-date'), PRINTDATE: moment('text:print-date'),
  TITLE: plain('text:title'), SUBJECT: plain('text:subject'), KEYWORDS: plain('text:keywords'), COMMENTS: plain('text:description'), AUTHOR: plain('text:initial-creator'), LASTSAVEDBY: plain('text:creator'), REVNUM: plain('text:editing-cycles'),
  EDITTIME: plain('text:editing-duration'), TEMPLATE: () => ['text:template-name', { 'text:display': 'name-and-extension' }],
  USERNAME: (_, __, { locked }) => ['text:author-name', { 'text:fixed': locked ? 'true' : 'false' }], USERINITIALS: (_, __, { locked }) => ['text:author-initials', { 'text:fixed': locked ? 'true' : 'false' }],
  FILENAME: ({ switches }, _, { locked }) => ['text:file-name', { 'text:display': switches.has('p') ? 'full' : 'name-and-extension', 'text:fixed': locked ? 'true' : undefined }],
  STYLEREF: ({ arguments: [style = ''], switches }, { shared: { names, document } }) => {
    const level = integer(style) ?? integer(/^heading (\d)$/i.exec(style)?.[1]), number = switches.has('n') || switches.has('r') || switches.has('w');
    if (level !== undefined && level > 0 && level < 10 && !switches.has('p')) return ['text:chapter', { 'text:display': number ? (switches.has('t') ? 'plain-number' : 'number') : 'name', 'text:outline-level': level }];
    const id = Object.keys(document.styles).find((one) => entryOf(document.styles, one)!.name.toLowerCase() === style.toLowerCase()), name = names.of('paragraph', id) ?? names.of('character', id);
    return name === undefined || number ? undefined : ['loext:style-ref', { 'loext:style-name': entryOf(document.styles, id!)!.name }];
  },
  DOCPROPERTY: ({ arguments: [name = ''] }) => (entryOf(PROPERTIES, name.toLowerCase()) ? [entryOf(PROPERTIES, name.toLowerCase())!] : name ? ['text:user-defined', { 'text:name': name }] : undefined),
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
  const written = entryOf(WRITERS, instruction.name)?.(instruction, target, field);
  return written && xml(written[0], written[1], written[2] ? undefined : shown);
}
const EMPTY = /(?<!bibliography-)mark(-start|-end)?$|^text:database-(next|row-select)$/;
