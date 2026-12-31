// Lists: w:numbering (§17.9), with the definitions, the lists made from them, and pictures as bullets.
import { entryOf, setEntry } from '../../core/entries.ts';
import { parseLength } from '../../core/units.ts';
import { relateMedia, readTarget } from '../../core/drawing/ooxml/context.ts';
import { length } from '../../core/drawing/ooxml/values.ts';
import { child, elements, xml, type XmlElement } from '../../core/package/xml.ts';
import type { List, ListDefinition, ListLevel, WordDocument } from '../model.ts';
import { readCharacter, writeCharacter } from './character.ts';
import { flag, ignored, isOn, property, readProps, text, value, word, words, writeChildren, type Codec, type Codecs } from './codec.ts';
import { numbersFor, type ReadContext, type WriteContext } from './context.ts';
import { readParagraphProps, writeParagraphProps } from './paragraph.ts';
import { integer, measure, numberFormat, toMeasure } from './values.ts';

type Picture = Pick<ListLevel, 'picture' | 'pictureSize'>;
type Numbering = Pick<WordDocument, 'listDefinitions' | 'lists'>;

const nothing = ignored as Codec<ListLevel>;
const LEVEL_TEXT = /^(?:%[1-9]|[^]){0,31}/; // what Word takes of it, in which %1 is one character

const LEVEL: Codecs<ListLevel> = {
  'w:start': value('start', integer, String),
  'w:numFmt': {
    read({ attributes }, props) {
      props.format = numberFormat(attributes['w:val']) ?? 'decimal';
      if (props.format === 'custom' && attributes['w:format']) props.customFormat = attributes['w:format'];
    },
    // Formats of one's own came with Word 2010.
    write: ({ format, customFormat }, name) => (format === 'custom'
      ? xml('mc:AlternateContent', null, xml('mc:Choice', { Requires: 'w14' }, xml(name, { 'w:val': format, 'w:format': customFormat ?? '1, 2, 3, ...' })), xml('mc:Fallback', null, xml(name, { 'w:val': 'decimal' })))
      : xml(name, { 'w:val': format })),
  },
  'w:lvlRestart': value('restart', integer, String),
  'w:pStyle': text('style'),
  'w:isLgl': flag('legal'),
  'w:suff': word('follow', words({ tab: 'tab', space: 'space', nothing: 'nothing' })),
  'w:lvlText': property('text', ({ attributes }) => attributes['w:val'] ?? '', (inner, name) => xml(name, { 'w:val': LEVEL_TEXT.exec(inner)![0] })),
  'w:lvlPicBulletId': nothing, // below
  'w:legacy': property('room', ({ attributes: { 'w:legacy': on, 'w:legacySpace': distance, 'w:legacyIndent': width } }) =>
    (isOn(on) ? { width: measure(width) ?? 0, distance: measure(distance) ?? 0 } : undefined),
    ({ width, distance }, name) => xml(name, { 'w:legacy': 1, 'w:legacySpace': toMeasure(distance), 'w:legacyIndent': toMeasure(width) })),
  'w:lvlJc': word('align', words({ left: 'start', start: 'start', center: 'center', right: 'end', end: 'end' })),
  'w:pPr': property('paragraph', readParagraphProps, (props, _, context) => writeParagraphProps(props, undefined, context)),
  'w:rPr': property('character', readCharacter, (props, _, context) => writeCharacter(props, context)),
};

const DEFINITION: Codecs<ListDefinition> = {
  // Four bytes, including leading zeroes (tdf#57589).
  'w:nsid': value('code', String, (code) => /^[0-9a-f]{1,8}$/i.test(code) ? code.padStart(8, '0') : undefined),
  'w:multiLevelType': word('type', words({ singleLevel: 'single', multilevel: 'multi', hybridMultilevel: 'hybrid' })),
  'w:tmpl': ignored as Codec<ListDefinition>,
  'w:name': text('name'),
  'w:styleLink': text('styleLink'),
  'w:numStyleLink': text('numberingStyle'),
  'w:lvl': ignored as Codec<ListDefinition>, // below
};

// ---- reading ----

export function readNumbering(root: XmlElement | undefined, context: ReadContext): Numbering {
  const pictures: ReadonlyMap<string | undefined, XmlElement> = new Map([...elements(root, 'w:numPicBullet')].map((element) => [element.attributes['w:numPicBulletId'], element] as const));
  const readLevel = (element: XmlElement): ListLevel => {
    const { 'w:tentative': tentative } = element.attributes, picture = pictures.get(child(element, 'w:lvlPicBulletId')?.attributes['w:val']);
    return {
      format: 'decimal', text: '', ...readProps<Partial<ListLevel>>(element, LEVEL as Codecs<Partial<ListLevel>>, context),
      ...(picture && readPicture(picture, context)), ...(tentative !== undefined && isOn(tentative) && { tentative: true }),
    };
  };
  const listDefinitions: Record<string, ListDefinition> = {}, lists: Record<string, List> = {};
  for (const element of elements(root, 'w:abstractNum')) {
    const levels: ListLevel[] = [], { 'w:abstractNumId': id = '', 'w15:restartNumberingAfterBreak': restart } = element.attributes;
    for (const level of elements(element, 'w:lvl')) {
      const index = integer(level.attributes['w:ilvl']) ?? levels.length;
      if (index >= 0 && index < 9) levels[index] = readLevel(level);
    }
    for (let i = 0; i < levels.length; i++) levels[i] ??= { format: 'none', text: '' };
    setEntry(listDefinitions, id, {
      ...readProps<Partial<ListDefinition>>(element, DEFINITION as Codecs<Partial<ListDefinition>>, context), levels, ...(restart !== undefined && isOn(restart) && { restartAfterBreak: true }),
    });
  }
  for (const element of elements(root, 'w:num')) {
    const id = element.attributes['w:numId'], definition = child(element, 'w:abstractNumId')?.attributes['w:val'];
    if (id === undefined || definition === undefined) continue;
    const overrides = [...elements(element, 'w:lvlOverride')].map((override) => {
      const start = integer(child(override, 'w:startOverride')?.attributes['w:val']), level = child(override, 'w:lvl');
      return [integer(override.attributes['w:ilvl']) ?? 0, { ...(start !== undefined && { start }), ...(level && { level: readLevel(level) }) }] as const;
    });
    setEntry(lists, id, { definition, ...(overrides.length && { overrides: Object.fromEntries(overrides) }) });
  }
  return { listDefinitions, lists };
}

// VML, or a drawing in newer files.
function readPicture(element: XmlElement, context: ReadContext): Picture {
  const found = (name: string): XmlElement | undefined => find(element, name);
  const picture = readTarget(found('v:imagedata')?.attributes['r:id'] ?? found('a:blip')?.attributes['r:embed'], context).media;
  const style = Object.fromEntries((found('v:shape')?.attributes['style'] ?? '').split(';').map((part) => part.split(':').map((side) => side.trim()))) as Record<string, string | undefined>;
  const { cx, cy } = found('wp:extent')?.attributes ?? {};
  const width = cx ? length(cx) : parseLength(style['width'] ?? ''), height = cy ? length(cy) : parseLength(style['height'] ?? '');
  return picture === undefined ? {} : { picture, ...(width && height && { pictureSize: { width, height } }) };
}

function find(element: XmlElement, name: string): XmlElement | undefined {
  for (const inner of elements(element)) {
    const found = inner.name === name ? inner : find(inner, name);
    if (found) return found;
  }
  return undefined;
}

// ---- writing ----

export function writeNumbering({ listDefinitions, lists }: Numbering, context: WriteContext): XmlElement | undefined {
  if (!Object.keys(listDefinitions).length) return undefined; // without one, a list is nothing
  const numbers = numbersFor(Object.keys(listDefinitions), 0), pictures = new Map<string, readonly [number: number, element: XmlElement]>();
  const pictureOf = ({ picture, pictureSize: { width, height } = { width: 9, height: 9 } }: ListLevel): number | undefined => {
    const id = picture === undefined ? undefined : relateMedia(picture, context);
    if (id === undefined) return undefined;
    const key = `${id} ${width} ${height}`, known = pictures.get(key);
    if (known) return known[0];
    const number = pictures.size;
    pictures.set(key, [number, xml('w:numPicBullet', { 'w:numPicBulletId': number }, xml('w:pict', null,
      xml('v:shape', { id: `_x0000_i${1025 + number}`, style: `width:${width}pt;height:${height}pt`, 'o:bullet': 't' }, xml('v:imagedata', { 'r:id': id, 'o:title': '' }))))]);
    return number;
  };
  const writeLevel = (level: ListLevel, index: number): XmlElement => {
    const picture = pictureOf(level);
    return xml('w:lvl', { 'w:ilvl': index, 'w:tentative': level.tentative }, writeChildren(level, LEVEL, context, [picture === undefined ? undefined : xml('w:lvlPicBulletId', { 'w:val': picture })]));
  };
  const definitions = Object.entries(listDefinitions).map(([id, definition]) => xml('w:abstractNum', { 'w:abstractNumId': entryOf(numbers, id), 'w15:restartNumberingAfterBreak': definition.restartAfterBreak },
    writeChildren(definition, DEFINITION, context), definition.levels.slice(0, 9).map(writeLevel)));
  // An OpenDocument list continued with another style can override all ten levels. Word has only levels 0 to 8.
  const all = Object.entries(lists).flatMap(([id, { definition, overrides = {} }]) => (entryOf(numbers, definition) === undefined ? [] : [xml('w:num', { 'w:numId': context.listNumber(id) },
    xml('w:abstractNumId', { 'w:val': entryOf(numbers, definition) }),
    Object.entries(overrides).filter(([index]) => /^[0-8]$/.test(index)).map(([index, { start, level }]) =>
      xml('w:lvlOverride', { 'w:ilvl': index }, start !== undefined && xml('w:startOverride', { 'w:val': start }), level && writeLevel(level, Number(index)))))]));
  return xml('w:numbering', null, [...pictures.values()].map(([, element]) => element), definitions, all);
}
