// Lists. OpenDocument nests lists around their paragraphs, each with a list style that says how its levels look
// (§5.3, §16.30); Word has the paragraphs side by side, each saying its list and level. A list style is a definition here,
// and each list that does not go on with one before it is a `List` of it that starts anew.
import { entryOf, setEntry } from '../../core/entries.ts';
import type { CharacterProps, ParagraphProps, TabStop } from '../../core/text/properties.ts';
import { child, elements, serialize, xml, type XmlElement } from '../../core/package/xml.ts';
import { characterReader } from '../../core/odf/text.ts';
import { keptElement } from '../../core/odf/codec.ts';
import { readCharacter, writeCharacter, type CharacterWriter } from '../../core/odf/character.ts';
import { symbolFont } from '../../core/odf/bullets.ts';
import type { OdfMediaReader } from '../../core/odf/media.ts';
import type { OdfFile } from '../../core/odf/package.ts';
import type { OdfStyles } from '../../core/odf/styles.ts';
import type { OdfOutput } from '../../core/odf/output.ts';
import { defined, integer, length, round, toBoolean, toLength, words } from '../../core/odf/values.ts';
import { isEmpty } from '../../core/text/text.ts';
import type { List, ListDefinition, ListLevel } from '../model.ts';
import { isCustom, readNumberFormat, writeNumberFormat } from './numbers.ts';

export const OUTLINE = 'Outline';          // the definition of the numbers of headings, text:outline-style

const FOLLOW = words<NonNullable<ListLevel['follow']>>({ listtab: 'tab', space: 'space', nothing: 'nothing', newline: 'nothing' });
const usual = (follow: ListLevel['follow']): ListLevel['follow'] => (follow === 'tab' ? undefined : follow);
const ALIGN = words<NonNullable<ListLevel['align']>>({ start: 'start', left: 'start', center: 'center', end: 'end', right: 'end' });

export interface ListSource {
  readonly file: OdfFile;
  readonly styles: OdfStyles;
  readonly media: OdfMediaReader;
  readonly characterStyle: (name: string | undefined) => string | undefined; // its id in the document
}

// ---- definitions ----

const KNOWN = new Set(['text:level', 'text:style-name', 'style:num-format', 'style:num-prefix', 'style:num-suffix', 'text:display-levels', 'text:start-value', 'loext:num-list-format', 'loext:is-legal', 'text:bullet-char', 'xlink:href', 'xlink:type', 'xlink:show', 'xlink:actuate']);

export interface LevelPlace { readonly level: ListLevel; readonly added: boolean } // `added`: its indents come on top of the paragraph's

function readLevel(element: XmlElement, source: ListSource): LevelPlace {
  const { attributes } = element, place = child(element, 'style:list-level-properties'), aligned = child(place, 'style:list-level-label-alignment')?.attributes, level = (integer(attributes['text:level']) ?? 1) - 1;
  const width = length(place?.attributes['text:min-label-width']) ?? 0, before = length(place?.attributes['text:space-before']) ?? 0, distance = length(place?.attributes['text:min-label-distance']);
  // Without `aligned` a number has a box of its own between the paragraph's edge and the text. What does not go into it begins at its left.
  const said = ALIGN.read(place?.attributes['fo:text-align']), align = said !== 'start' && (aligned || width > (distance ?? 0)) ? said : undefined, lead = align === 'end' ? distance ?? 0 : align === 'center' ? width / 2 : width;
  const start = aligned ? length(aligned['fo:margin-left']) : before + width, first = aligned ? length(aligned['fo:text-indent']) : -lead, tab = length(aligned?.['text:list-tab-stop-position']);
  const paragraph = defined<ParagraphProps>({ indentStart: start === undefined ? undefined : round(start), indentFirst: first === undefined ? undefined : round(first), tabs: tab === undefined ? undefined : [{ at: tab }] satisfies TabStop[] });
  const look = child(element, 'style:text-properties'), { extra: _, ...own } = readCharacter(look, characterReader(source, undefined, false)), style = source.characterStyle(attributes['text:style-name']);
  const named = source.styles.attributes(source.styles.find('text', attributes['text:style-name']), 'style:text-properties', 'text'), symbol = own.font || named['style:font-name'] || named['fo:font-family'] ? undefined : symbolFont(attributes['text:bullet-char']);
  const character: CharacterProps = { ...(style && { style }), ...own, ...(symbol && { font: { latin: symbol, other: symbol } }) };
  const rest = Object.fromEntries(Object.entries(attributes).filter(([name]) => !KNOWN.has(name)));
  const common = defined<Omit<ListLevel, 'format' | 'text'>>({
    align, follow: aligned ? usual(FOLLOW.read(aligned['text:label-followed-by'])) : width ? undefined : distance ? 'space' : 'nothing', distance: distance ?? (!aligned && width ? 0 : undefined),
    paragraph: isEmpty(paragraph) ? undefined : paragraph, character: isEmpty(character) ? undefined : character, extra: Object.keys(rest).length ? serialize(xml(element.name, rest)) : undefined,
  });
  const added = !aligned;
  if (element.name === 'text:list-level-style-bullet') return { added, level: { ...common, format: 'bullet', text: attributes['text:bullet-char'] || ' ' } };
  if (element.name === 'text:list-level-style-image') {
    const picture = source.media.add(source.file, attributes['xlink:href'], element), [wide, high] = [length(place?.attributes['fo:width']), length(place?.attributes['fo:height'])];
    const { character: __, ...look } = common; // for letters
    return { added, level: { ...look, format: 'bullet', text: ' ', ...(picture && { picture }), ...(picture && wide && high && { pictureSize: { width: wide, height: high } }) } };
  }
  const format = readNumberFormat(attributes['style:num-format']) ?? 'none', shown = Math.max(1, Math.min(integer(attributes['text:display-levels']) ?? 1, level + 1)), begin = integer(attributes['text:start-value']);
  const numbers = format === 'none' ? '' : Array.from({ length: shown }, (__, i) => `%${level - shown + 2 + i}`).join('.');
  const text = attributes['loext:num-list-format']?.replace(/%(\d+)%/g, '%$1') ?? `${attributes['style:num-prefix'] ?? ''}${numbers}${attributes['style:num-suffix'] ?? ''}`;
  const example = attributes['style:num-format'], custom = isCustom(example);
  return { added, level: { ...common, format: custom ? 'custom' : format, ...(custom && { customFormat: example }), text, start: begin ?? 1, ...(attributes['loext:is-legal'] === 'true' && { legal: true }) } };
}

// A list of the file, which may go on in several elements. It becomes a list of the document with its first number, and
// another one where a number is set by hand.
// `base`: the definition that it counts with, if it goes on after a list of another style
export interface ListRun { readonly definition: string; readonly base?: string; list?: string }

// Lists as they are met in the text.
export class ListBook {
  readonly definitions: Record<string, ListDefinition> = {};
  readonly lists: Record<string, { definition: string; overrides?: Record<number, { start?: number; level?: ListLevel }> }> = {};
  readonly #source: ListSource;
  readonly #ids = new Map<XmlElement, string>();        // definitions by their list style
  readonly #needed = new Set<string>();                 // definitions with a paragraph in them, and those of the styles
  readonly #added = new Set<string>();                  // definitions whose indents come on top of the paragraph's
  readonly #used = new Set<string>();                   // definitions that some list has been made of already
  readonly #byId = new Map<string, ListRun>();          // by xml:id
  readonly #counts = new Map<string, number>();
  readonly #looks = new Map<string, string>();          // definitions that lists look like, if it is not the one they count with
  readonly #first = new Map<string, number>();          // the level that a list begins with
  readonly #goingOn = new Set<string>();                // lists whose other levels go on where they were
  readonly #last = new Map<string, ListRun>();          // the last one of a definition

  constructor(source: ListSource) {
    this.#source = source;
  }

  // The definition of a list style, or of the outline.
  define(style: XmlElement | undefined, isCommon = false): string | undefined {
    if (!style) return undefined;
    let id = this.#ids.get(style);
    if (isCommon && id !== undefined) this.#needed.add(id);
    if (id !== undefined) return id;
    const outline = style.name === 'text:outline-style', name = outline ? OUTLINE : style.attributes['style:name'] ?? 'List';
    id = name;
    for (let i = 2; Object.hasOwn(this.definitions, id); i++) id = `${name}_${i}`;
    this.#ids.set(style, id);
    if (isCommon) this.#needed.add(id);
    const levels: ListLevel[] = [];
    for (const element of elements(style)) {
      const at = (integer(element.attributes['text:level']) ?? 0) - 1;
      if (at < 0 || at > 9 || !element.name.includes('level-style')) continue;
      const { level, added } = readLevel(outline ? { ...element, name: 'text:list-level-style-number' } : element, this.#source);
      levels[at] = level;
      if (added) this.#added.add(id);
    }
    const shown = style.attributes['style:display-name'];
    setEntry(this.definitions, id, { type: 'multi', levels: Array.from(levels, (level) => level ?? { format: 'none', text: '', start: 1 }), ...(shown && shown !== name && { name: shown }) });
    setEntry(this.lists, id, { definition: id });
    return id;
  }

  #lookOf = (list: string): string => this.#looks.get(list) ?? entryOf(this.lists, list)?.definition ?? '';
  isAdded = (list: string): boolean => this.#added.has(this.#lookOf(list));
  level = (list: string, level: number): ListLevel | undefined => entryOf(this.definitions, this.#lookOf(list))?.levels[level];

  // The list that an element begins or goes on with.
  open(definition: string, { attributes }: XmlElement): ListRun {
    const goesOn = attributes['text:continue-list'], id = attributes['xml:id'] ?? attributes['text:id'];
    const known = goesOn === undefined ? attributes['text:continue-numbering'] === 'true' ? this.#last.get(definition) : undefined : this.#byId.get(goesOn);
    const run = !known ? { definition } : known.definition === definition ? known : this.#goOnAs(known.base ?? known.definition, definition);
    if (id) this.#byId.set(id, run);
    this.#last.set(definition, run);
    return run;
  }

  // LibreOffice goes on counting in a list with another style. Here it is a list of the first one's definition, with levels of its own.
  #goOnAs(base: string, definition: string): ListRun {
    if (base === definition) return { definition, list: base };
    const list = `${base} as ${definition}`;
    if (!Object.hasOwn(this.lists, list)) setEntry(this.lists, list, { definition: base, overrides: { ...entryOf(this.definitions, definition)!.levels.map((level) => ({ level })) } });
    this.#looks.set(list, definition);
    this.#goingOn.add(list);
    return { definition, base, list };
  }

  // The last list of this definition, or a first one.
  continue(definition: string): ListRun {
    const run = this.#last.get(definition) ?? { definition };
    this.#last.set(definition, run);
    return run;
  }

  // One that starts from the beginning. The first of a definition does so by itself.
  fresh(definition: string): string {
    if (!this.#used.has(definition)) {
      this.#used.add(definition);
      return definition;
    }
    let i = this.#counts.get(definition) ?? 2;
    while (Object.hasOwn(this.lists, `${definition}-${i}`)) i++;
    this.#counts.set(definition, i + 1);
    const id = `${definition}-${i}`;
    setEntry(this.lists, id, { definition, overrides: {} });
    return id;
  }

  // A paragraph is in the list at this level: if the list starts anew, so does the level. Returns the id of the list.
  use(run: ListRun, level: number): string {
    const list = (run.list ??= this.fresh(run.definition)), { overrides, definition } = entryOf(this.lists, list)!;
    this.#needed.add(definition);
    if (!overrides || this.#goingOn.has(list) || level in overrides || Object.keys(overrides).some((one) => Number(one) < level)) return list;
    const { format, start = 1 } = entryOf(this.definitions, definition)?.levels[level] ?? {}, first = this.#first.get(list) ?? level;
    this.#first.set(list, first);
    if (format && format !== 'bullet') overrides[level] = { start: level < first ? start + 1 : start }; // numbers below one that was never there have counted it
    return list;
  }

  // From here on the level counts from another number.
  startAt(run: ListRun, level: number, start: number): string {
    const counts = run.base ?? run.definition, { overrides = {} } = (run.base !== undefined && entryOf(this.lists, `${run.base} as ${run.definition}`)) || {};
    this.#used.add(counts);
    run.list = this.fresh(counts);
    entryOf(this.lists, run.list)!.overrides = { ...overrides, [level]: { ...overrides[level], start } };
    if (run.base !== undefined) this.#looks.set(run.list, run.definition);
    this.#goingOn.add(run.list);
    return run.list;
  }

  result(): { readonly listDefinitions: Record<string, ListDefinition>; readonly lists: Record<string, List> } {
    const isNeeded = ([, { definition }]: readonly [string, { readonly definition: string }]): boolean => this.#needed.has(definition);
    const lists = Object.fromEntries(Object.entries(this.lists).filter(isNeeded).map(([id, { definition, overrides }]) => [id, { definition, ...(overrides && Object.keys(overrides).length && { overrides }) }]));
    return { listDefinitions: Object.fromEntries(Object.entries(this.definitions).filter(([id]) => this.#needed.has(id))), lists };
  }
}

// What lists are that name no style: bullets, each level a quarter of an inch further in.
export const USUAL_LIST: XmlElement = xml('text:list-style', { 'style:name': 'List' }, Array.from({ length: 10 }, (_, i) =>
  xml('text:list-level-style-bullet', { 'text:level': i + 1, 'text:bullet-char': '•' },
    xml('style:list-level-properties', { 'text:space-before': `${18 * (i + 1)}pt`, 'text:min-label-width': '18pt' }), xml('style:text-properties', { 'fo:font-family': 'OpenSymbol' }))));

// ---- writing ----

export function writeListStyle(definition: ListDefinition, name: string | undefined, out: OdfOutput, label: (look: CharacterProps) => string | undefined): XmlElement {
  const outline = name === undefined, writer: CharacterWriter = { font: (family) => out.font(family), rgb: out.rgb.bind(out) };
  const levels = definition.levels.slice(0, 10).map((level, i) => writeLevel(level, i, outline, out, writer, label(level.character ?? {})));
  if (outline) return xml('text:outline-style', { 'style:name': OUTLINE }, levels);
  return xml('text:list-style', { 'style:name': name, 'style:display-name': definition.name }, levels);
}

function writeLevel(level: ListLevel, index: number, outline: boolean, out: OdfOutput, writer: CharacterWriter, style: string | undefined): XmlElement {
  const { paragraph = {}, character = {}, picture, pictureSize } = level, { style: _, ...look } = character, tab = paragraph.tabs?.find(({ align }) => align !== 'clear')?.at;
  const kind = outline ? 'text:outline-level-style' : picture ? 'text:list-level-style-image' : level.format === 'bullet' ? 'text:list-level-style-bullet' : 'text:list-level-style-number';
  const place = xml('style:list-level-properties', {
    'text:list-level-position-and-space-mode': 'label-alignment', 'text:min-label-distance': level.distance === undefined ? undefined : toLength(level.distance), 'fo:text-align': level.align && level.align !== 'start' ? level.align : undefined, ...(picture && { 'fo:width': toLength(pictureSize?.width ?? 9), 'fo:height': toLength(pictureSize?.height ?? 9), 'style:vertical-pos': 'middle', 'style:vertical-rel': 'line' }),
  }, xml('style:list-level-label-alignment', {
    'text:label-followed-by': FOLLOW.write(level.follow ?? 'tab'), 'text:list-tab-stop-position': tab === undefined || (level.follow ?? 'tab') !== 'tab' ? undefined : toLength(tab),
    'fo:text-indent': paragraph.indentFirst === undefined ? undefined : toLength(paragraph.indentFirst), 'fo:margin-left': paragraph.indentStart === undefined ? undefined : toLength(paragraph.indentStart),
  }));
  const common = { ...keptElement(level.extra, kind)?.attributes, 'text:level': index + 1, 'text:style-name': style };
  const link = picture ? out.media.link(picture) : undefined;
  if (link) return xml(kind, { ...common, 'text:style-name': undefined, ...link.attributes }, link.children, place);
  if (level.format === 'bullet' && !outline) return xml('text:list-level-style-bullet', { ...common, 'text:bullet-char': [...level.text][0] ?? ' ' }, place, writeCharacter(look, writer));
  // The parts before and after the numbers, for programs that do not know the pattern.
  const [, before = level.text, numbers = '', after = ''] = /^(.*?)(%\d(?:.*%\d)?)(.*)$/s.exec(level.text) ?? [], shown = (numbers.match(/%\d/g) ?? []).length, start = level.start ?? 0;
  return xml(kind, {
    ...common, 'loext:is-legal': toBoolean(level.legal || undefined), 'loext:num-list-format': level.text.replace(/%(\d+)/g, '%$1%'), 'style:num-prefix': before || undefined, 'style:num-suffix': after || undefined, 'style:num-format': !shown ? '' : level.format === 'custom' && isCustom(level.customFormat) ? level.customFormat : writeNumberFormat(level.format),
    'text:start-value': start !== 1 && (start || level.format !== 'none') ? start : undefined, 'text:display-levels': shown > 1 ? Math.min(shown, index + 1) : undefined,
  }, place, writeCharacter(look, writer));
}
