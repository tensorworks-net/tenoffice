// Content controls: w:sdtPr (§17.5.2) with Microsoft's additions (w14, w15), and the properties of custom XML and smart tags.
import { entryOf } from '../../core/entries.ts';
import { child, elements, isElement, serialize, xml, type XmlElement, type XmlNode } from '../../core/package/xml.ts';
import type { ControlStart, ControlSymbol } from '../model.ts';
import { fill, store } from './bindings.ts';
import { readCharacter, writeCharacter } from './character.ts';
import { flag, isOn, property, readProps, single, text, value, words, writeChildren, type Codec, type Codecs } from './codec.ts';
import { keepRaw, restoreRaw, type ReadContext, type WriteContext } from './context.ts';
import { fullDate, isDate, readColor, writeColor } from './values.ts';

type Control = ControlStart;

const LOCKS = words<NonNullable<Control['lock']>>({ contentLocked: 'content', sdtLocked: 'control', sdtContentLocked: 'both' });
const APPEARANCES = words<NonNullable<Control['appearance']>>({ boundingBox: 'box', tags: 'tags', hidden: 'none' });

const binding = (version?: 15): Codec<Control> => ({
  read({ attributes }, props) {
    const path = attributes['w:xpath'], store = attributes['w:storeItemID'], prefixes = attributes['w:prefixMappings'];
    if (path !== undefined) props.binding = { path, ...(store && { store }), ...(prefixes && { prefixes }), ...(version && { version }) };
  },
  write: ({ binding: to }, name) => (to && to.version === version ? xml(name, { 'w:prefixMappings': to.prefixes, 'w:xpath': to.path, 'w:storeItemID': to.store ?? '' }) : undefined),
});

// ---- the kinds ----

// An element that is there for its kind alone.
const only = (kind: Control['kind']): Codec<Control> => ({
  read(_, props) { props.kind = kind; },
  write: (props, name) => (props.kind === kind ? xml(name) : undefined),
});

const items = (kind: 'dropdown' | 'comboBox'): Codec<Control> => ({
  read(element, props) {
    props.kind = kind;
    props.items = [...elements(element, 'w:listItem')].map(({ attributes }) => {
      const shown = attributes['w:displayText'], meant = attributes['w:value'];
      return { text: shown ?? meant ?? '', value: meant ?? shown ?? '' };
    });
  },
  write: (props, name) => (props.kind === kind
    ? xml(name, null, props.items?.map((item) => xml('w:listItem', { 'w:displayText': item.text, 'w:value': item.value })))
    : undefined),
});

const date: Codec<Control> = {
  read(element, props) {
    const at = (name: string): string | undefined => child(element, name)?.attributes['w:val'];
    const given = element.attributes['w:fullDate'], day = given && fullDate(given), when = isDate(day) ? day : undefined, format = at('w:dateFormat'), language = at('w:lid'), calendar = at('w:calendar'), stored = at('w:storeMappedDataAs');
    props.kind = 'date';
    props.date = {
      ...(when && { value: when }), ...(format !== undefined && { format }), ...(language && { language }), ...(calendar && { calendar }), ...(stored && stored !== 'dateTime' && { stored }),
    };
  },
  write: ({ kind, date: { value: when, format, language, calendar, stored } = {} }, name) => (kind === 'date' ? xml(name, { 'w:fullDate': when && isDate(fullDate(when)) ? fullDate(when) : undefined },
    format !== undefined && xml('w:dateFormat', { 'w:val': format }), language && xml('w:lid', { 'w:val': language }),
    xml('w:storeMappedDataAs', { 'w:val': stored ?? 'dateTime' }), calendar && xml('w:calendar', { 'w:val': calendar })) : undefined),
};

const plainText: Codec<Control> = {
  read({ attributes }, props) {
    props.kind = 'text';
    if (attributes['w:multiLine'] !== undefined && isOn(attributes['w:multiLine'])) props.multiline = true;
  },
  write: ({ kind, multiline }, name) => (kind === 'text' ? xml(name, { 'w:multiLine': multiline }) : undefined),
};

// Kinds that say more, which is kept: the gallery and category of building blocks, the title of repeated sections.
const keeping = (kind: 'gallery' | 'repeating', main: string): Codec<Control> => ({
  read(element, props, context) {
    props.kind = kind;
    if (element.children.length) props.extra = (props.extra ?? '') + keepRaw(element, context);
  },
  write: (props, name) => (props.kind === kind && name === main && !props.extra?.includes(kind === 'gallery' ? '<w:docPart' : `<${main}`) ? xml(name) : undefined),
});

const readSymbol = (element: XmlElement | undefined, code: string): ControlSymbol => {
  const { 'w14:val': char = code, 'w14:font': font } = element?.attributes ?? {};
  return { text: String.fromCodePoint(Math.min(0xffff, Number.parseInt(char, 16) || 0x2610)), ...(font && { font }) };
};
const writeSymbol = (name: string, { text: char, font }: ControlSymbol): XmlElement =>
  xml(name, { 'w14:val': char.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0'), 'w14:font': font });
const checkbox: Codec<Control> = {
  read(element, props) {
    props.kind = 'checkbox';
    const checked = child(element, 'w14:checked');
    props.checked = checked !== undefined && isOn(checked.attributes['w14:val']);
    props.symbols = { checked: readSymbol(child(element, 'w14:checkedState'), '2612'), unchecked: readSymbol(child(element, 'w14:uncheckedState'), '2610') };
  },
  write: ({ kind, checked, symbols }, name) => (kind === 'checkbox' ? xml(name, null,
    xml('w14:checked', { 'w14:val': checked ? 1 : 0 }),
    writeSymbol('w14:checkedState', symbols?.checked ?? { text: '☒' }), writeSymbol('w14:uncheckedState', symbols?.unchecked ?? { text: '☐' })) : undefined),
};

const CONTROL: Codecs<Control> = {
  'w:rPr': property('character', (element, context) => readCharacter(element, context), (props, _, context) => writeCharacter(props, context)),
  'w:alias': text('alias'),
  'w:tag': text('tag'),
  'w:id': property('id', (element) => element.attributes['w:val'], (id, name, context) => xml(name, { 'w:val': context.controlNumber(id) })),
  'w:lock': value('lock', LOCKS.read, LOCKS.write),
  'w:placeholder': null,
  'w:temporary': null,
  'w:showingPlcHdr': flag('placeholder'),
  'w:dataBinding': binding(),
  'w15:dataBinding': binding(15),
  'w15:appearance': property('appearance', ({ attributes }) => APPEARANCES.read(attributes['w15:val']), (how, name) => xml(name, { 'w15:val': APPEARANCES.write(how) })),
  'w15:color': property('color', readColor, writeColor),
  'w:label': null,
  'w:tabIndex': null,
  '*': null,
  'w:equation': only('equation'),
  'w:comboBox': items('comboBox'),
  'w:date': date,
  'w:docPartObj': keeping('gallery', 'w:docPartObj'),
  'w:docPartList': keeping('gallery', 'w:docPartObj'),
  'w:dropDownList': items('dropdown'),
  'w:picture': only('picture'),
  'w:richText': { read() {}, write: () => undefined }, // it is that without saying
  'w:text': plainText,
  'w:citation': only('citation'),
  'w:group': only('group'),
  'w:bibliography': only('bibliography'),
  'w14:checkbox': checkbox,
  'w15:repeatingSection': keeping('repeating', 'w15:repeatingSection'),
  'w15:repeatingSectionItem': only('repeatingItem'),
};

// ---- whole controls ----

// Word drops empty placeholders and negative tab indices on save. Repeated
// building-block settings are common in imported page numbers (tdf#91095).
function forWord(node: XmlNode): XmlNode | undefined {
  if (!isElement(node)) return node;
  const val = 'w:val';
  if (node.name === 'w:placeholder' && child(node, 'w:docPart')?.attributes[val] === undefined) return;
  if (node.name === 'w:tabIndex' && !/^\+?\d+$/.test(node.attributes[val] ?? '')) return;
  if (node.name !== 'w:docPartObj' && node.name !== 'w:docPartList') return node;
  const unique = single(node, 'w:docPartUnique');
  return xml(node.name, node.attributes, single(node, 'w:docPartGallery'), single(node, 'w:docPartCategory'),
    unique?.attributes[val] === '' ? xml('w:docPartUnique') : unique,
    elements(node).filter((item) => !item.name.startsWith('w:')));
}

const CONTAINERS: Readonly<Record<string, 'customXml' | 'smartTag'>> = { 'w:customXml': 'customXml', 'w:smartTag': 'smartTag' };
export const isControl = (name: string): boolean => name === 'w:sdt' || Object.hasOwn(CONTAINERS, name);

// w:sdt, w:customXml or w:smartTag, and its content, which is for the caller to read.
export function readControl(element: XmlElement, context: ReadContext): { readonly control: Control; readonly content: XmlElement | undefined } {
  if (element.name !== 'w:sdt') return { control: readProperties(element, context), content: element };
  // Several contents follow one another.
  const [first, ...more] = elements(element, 'w:sdtContent'), content = first && more.length ? { ...first, children: [first, ...more].flatMap(({ children }) => children) } : first;
  return fill(readProperties(element, context), content, child(single(element, 'w:sdtPr'), 'w:rPr'), context.stores);
}

function readProperties(element: XmlElement, context: ReadContext): Control {
  const kind = entryOf(CONTAINERS, element.name);
  if (kind) {
    const { 'w:element': name = '', 'w:uri': uri } = element.attributes;
    const extra = [...elements(child(element, `${element.name}Pr`))].map((inner) => keepRaw(inner, context)).join('');
    return { type: 'controlStart', kind, element: { name, ...(uri && { uri }) }, ...(extra && { extra }) };
  }
  const props = readProps<Partial<Control>>(single(element, 'w:sdtPr'), CONTROL as Codecs<Partial<Control>>, context);
  return { ...props, type: 'controlStart', kind: props.kind ?? 'richText' };
}

// What Word refuses a whole document for when it is in a control of this kind: they are for plain text in one paragraph, a box to tick, which may
// be a symbol or a field, and one picture that stands in the line. One that shows a property of the document, or what is in a part of the file, is
// for plain text to Word whatever else it is, but for w15:dataBinding.
const NOT_IN_BOXES = 'w:sdt|w:tbl|w:tr|w:drawing|w:pict|w:object|w:footnoteReference|w:endnoteReference|w:commentReference';
const NOT_IN_PICTURES = 'w:hyperlink|w:fldChar|w:fldSimple|w:ptab|w:ruby|w:sym|w:separator|w:continuationSeparator|w:annotationRef|w:footnoteRef|w:endnoteRef|m:e|m:num';
const elementsOf = (names: string): RegExp => new RegExp(`<(?:${names})[ />]`, 'g'), PARAGRAPHS = elementsOf('w:p'), DRAWINGS = elementsOf('w:drawing');
const box = elementsOf(NOT_IN_BOXES), plain = elementsOf(`${NOT_IN_BOXES}|${NOT_IN_PICTURES}`), picture = elementsOf(`${NOT_IN_BOXES.replace('w:drawing', 'wp:anchor')}|${NOT_IN_PICTURES}|w:t|w:delText|w:br|m:t`);
const REFUSED: Readonly<Partial<Record<Control['kind'], RegExp>>> = { text: plain, dropdown: plain, comboBox: plain, date: plain, checkbox: box, picture };

const isBound = ({ binding }: Control): boolean => binding !== undefined && !binding.version;

function suits(control: Control, content: readonly XmlElement[]): boolean {
  const refused = REFUSED[control.kind] ?? (isBound(control) ? plain : undefined), text = refused ? serialize(xml('w:sdtContent', null, content)) : '', count = (what: RegExp): number => text.match(what)?.length ?? 0;
  return !refused || (count(refused) === 0 && count(PARAGRAPHS) < 2 && count(DRAWINGS) < 2);
}

// Around `content`. The order of the elements in w:sdtPr is free, but Word wants the kind last. One with more in it than its kind allows, as
// editing may leave it, is for rich text, and shows nothing else any more.
export function writeControl(control: Control, content: readonly XmlElement[], context: WriteContext): XmlElement {
  const { kind, element, extra } = control;
  if (kind === 'customXml' || kind === 'smartTag') {
    const name = `w:${kind}`, props = extra ? restoreRaw(extra, context) : [];
    return xml(name, { 'w:uri': element?.uri, 'w:element': element?.name ?? 'tag' }, props.length > 0 && xml(`${name}Pr`, null, props), content);
  }
  store(control, content, context.stores);
  const { binding: _, ...unbound } = control, fitting: Control = suits(control, content) ? control : { ...(isBound(control) ? unbound : control), kind: 'richText' };
  return xml('w:sdt', null, xml('w:sdtPr', null, writeChildren(fitting, CONTROL, context).map(forWord)), xml('w:sdtContent', null, content));
}

