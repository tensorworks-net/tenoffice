// Section properties, w:sectPr (§17.6.17).
import { fromTwips } from '../../core/units.ts';
import { child, elements, isElement, xml, type XmlElement } from '../../core/package/xml.ts';
import type { NoteProps, PageVariants, SectionProps, TextDirection } from '../model.ts';
import {
  flag, isOn, optionalOn, property, readProps, single, word, words, writeFlag, writeProps, type Codec, type Codecs, type Mutable,
} from './codec.ts';
import { relateStory, storyOf, type ReadContext, type WriteContext } from './context.ts';
import { formatChange, integer, measure, numberFormat, readBorder, toMeasure, writeBorder } from './values.ts';

// The section a document without one has in Word: a letter page with margins of an inch.
export const DEFAULT_SECTION: SectionProps = {
  width: 612, height: 792, marginTop: 72, marginBottom: 72, marginLeft: 72, marginRight: 72, headerDistance: 36, footerDistance: 36,
};

const pageSize: Codec<SectionProps> = {
  read({ attributes: a }, props) {
    const [width = 0, height = 0] = [measure(a['w:w']), measure(a['w:h'])];
    props.width = width > 0 ? width : DEFAULT_SECTION.width;
    props.height = height > 0 ? height : DEFAULT_SECTION.height;
    if (a['w:orient'] === 'landscape') props.landscape = true;
    const paper = integer(a['w:code']);
    if (paper) props.paper = paper;
  },
  // A printer can have its own paper codes (e.g. 281 in tdf#145700). Word can
  // use the explicit dimensions without the code. [MS-OI29500] 2.1.220.
  write: ({ width, height, landscape, paper }, name) =>
    xml(name, { 'w:w': fromTwips(width), 'w:h': fromTwips(height), 'w:orient': landscape && 'landscape',
      'w:code': paper !== undefined && Number.isInteger(paper) && paper >= 0 && paper <= 118 ? paper : undefined }),
};

const pageMargins: Codec<SectionProps> = {
  read({ attributes: a }, props) {
    props.marginTop = measure(a['w:top']) ?? DEFAULT_SECTION.marginTop;
    props.marginBottom = measure(a['w:bottom']) ?? DEFAULT_SECTION.marginBottom;
    props.marginLeft = measure(a['w:left'] ?? a['w:start']) ?? DEFAULT_SECTION.marginLeft;
    props.marginRight = measure(a['w:right'] ?? a['w:end']) ?? DEFAULT_SECTION.marginRight;
    props.headerDistance = measure(a['w:header']) ?? DEFAULT_SECTION.headerDistance;
    props.footerDistance = measure(a['w:footer']) ?? DEFAULT_SECTION.footerDistance;
    const gutter = measure(a['w:gutter']);
    if (gutter) props.gutter = gutter;
  },
  write: (props, name) => xml(name, {
    'w:top': fromTwips(props.marginTop),
    'w:right': fromTwips(props.marginRight),
    'w:bottom': fromTwips(props.marginBottom),
    'w:left': fromTwips(props.marginLeft),
    'w:header': fromTwips(props.headerDistance),
    'w:footer': fromTwips(props.footerDistance),
    'w:gutter': fromTwips(props.gutter ?? 0),
  }),
};

const columns = property<SectionProps, 'columns'>('columns', (element) => {
  const { 'w:num': number, 'w:space': space, 'w:sep': separator, 'w:equalWidth': equal } = element.attributes;
  const widths = [...elements(element, 'w:col')].map(({ attributes }, i) => {
    const width = measure(attributes['w:w']), gap = Math.max(0, measure(attributes['w:space']) ?? 0);
    // Word writes -1 for an omitted width. Omit the optional attribute on output, as it is unsigned.
    if (width === undefined || width < 0) return { width: 468, gap, ...(i > 0 && { missing: true }) };
    return { width, gap };
  });
  const differ = widths.length > 0 && equal !== undefined && !isOn(equal);
  return {
    count: Math.min(45, Math.max(1, differ ? widths.length : integer(number) ?? 1)),
    gap: measure(space) ?? 36,
    ...(optionalOn(separator) && { separator: true }),
    ...(differ && { widths }),
  };
}, ({ count, gap, separator, widths }, name) => xml(name, {
  'w:num': count > 1 ? count : undefined, 'w:sep': separator, 'w:space': fromTwips(gap), 'w:equalWidth': widths && 0,
}, widths?.map(({ width, gap, missing }) => xml('w:col', { 'w:w': missing ? undefined : fromTwips(width), 'w:space': fromTwips(gap) }))));

// ---- headers and footers ----

const VARIANTS = ['default', 'first', 'even'] as const;
function references(key: 'headers' | 'footers'): Codec<SectionProps> {
  const variants = (context: ReadContext, { attributes }: XmlElement): PageVariants => {
    const id = storyOf(attributes['r:id'], context), variant = VARIANTS.find((name) => name === attributes['w:type']) ?? 'default';
    return id === undefined ? {} : { [variant]: id };
  };
  return {
    read(element, props, context) {
      const all = { ...props[key], ...variants(context, element) };
      if (Object.keys(all).length) props[key] = all;
    },
    write: () => undefined, // several elements: see writeSection
  };
}
const writeReferences = (name: string, variants: PageVariants | undefined, context: WriteContext): (XmlElement | undefined)[] =>
  ['even', 'default', 'first'].map((type) => {
    const id = relateStory(name === 'w:headerReference' ? 'header' : 'footer', variants?.[type as keyof PageVariants], context);
    return id === undefined ? undefined : xml(name, { 'w:type': type, 'r:id': id });
  });

// ---- notes, numbers, borders ----

const NOTE_POSITIONS = words<NonNullable<NoteProps['position']>>({ pageBottom: 'pageBottom', beneathText: 'beneathText', sectEnd: 'sectionEnd', docEnd: 'documentEnd' });
const NOTE_RESTARTS = words<NonNullable<NoteProps['restart']>>({ continuous: 'continuous', eachSect: 'section', eachPage: 'page' });
export function readNoteProps(element: XmlElement): NoteProps {
  const get = (name: string): string | undefined => child(element, name)?.attributes['w:val'];
  const position = NOTE_POSITIONS.read(get('w:pos')), format = numberFormat(get('w:numFmt')), start = integer(get('w:numStart')), restart = NOTE_RESTARTS.read(get('w:numRestart'));
  return { ...(position && { position }), ...(format && { format }), ...(start !== undefined && { start }), ...(restart && { restart }) };
}
const ON_PAGE: ReadonlySet<string> = new Set(['pageBottom', 'beneathText']); // for footnotes alone
export const writeNoteProps = ({ position, format, start, restart }: NoteProps, name: string, ...more: XmlElement[]): XmlElement => xml(name, null,
  position && !(name === 'w:endnotePr' && ON_PAGE.has(position)) && xml('w:pos', { 'w:val': NOTE_POSITIONS.write(position) }),
  format && xml('w:numFmt', { 'w:val': format }),
  start !== undefined && xml('w:numStart', { 'w:val': start }),
  restart && xml('w:numRestart', { 'w:val': NOTE_RESTARTS.write(restart) }),
  more);

const LINE_RESTARTS = words<'page' | 'section' | 'continuous'>({ newPage: 'page', newSection: 'section', continuous: 'continuous' });
const lineNumbers = property<SectionProps, 'lineNumbers'>('lineNumbers', ({ attributes: a }) => {
  const every = integer(a['w:countBy']), start = integer(a['w:start']), distance = measure(a['w:distance']), restart = LINE_RESTARTS.read(a['w:restart']);
  // No countBy, or one of 0: no numbers.
  return every ? { every, ...(start !== undefined && { start }), ...(distance !== undefined && { distance }), ...(restart && { restart }) } : undefined;
}, ({ every, start, distance, restart }, name) => xml(name, {
  'w:countBy': every, 'w:start': start, 'w:distance': toMeasure(distance), 'w:restart': LINE_RESTARTS.write(restart),
}));

const CHAPTER_SEPARATORS: ReadonlySet<string> = new Set(['hyphen', 'period', 'colon', 'emDash', 'enDash']);
const pageNumbers = property<SectionProps, 'pageNumbers'>('pageNumbers', ({ attributes: a }) => {
  const start = integer(a['w:start']), format = numberFormat(a['w:fmt']), chapterStyle = integer(a['w:chapStyle']);
  const chapterSeparator = CHAPTER_SEPARATORS.has(a['w:chapSep'] ?? '') ? a['w:chapSep'] : undefined;
  return {
    ...(start !== undefined && { start }), ...(format && { format }),
    ...(chapterStyle !== undefined && { chapterStyle }), ...(chapterSeparator && { chapterSeparator }),
  };
}, ({ start, format, chapterStyle, chapterSeparator }, name) =>
  xml(name, { 'w:fmt': format, 'w:start': start, 'w:chapStyle': chapterStyle, 'w:chapSep': chapterSeparator }));

type PageBorders = NonNullable<SectionProps['borders']>;
const SIDES = ['top', 'left', 'bottom', 'right'] as const;
const DISPLAYS = words<NonNullable<PageBorders['display']>>({ allPages: 'all', firstPage: 'first', notFirstPage: 'notFirst' });
const pageBorders = property<SectionProps, 'borders'>('borders', (element) => {
  const result: Mutable<PageBorders> = {};
  for (const side of SIDES) {
    const line = child(element, `w:${side}`);
    if (line) result[side] = readBorder(line);
  }
  const { 'w:offsetFrom': from, 'w:display': display, 'w:zOrder': order } = element.attributes;
  if (from === 'page' || from === 'text') result.offsetFrom = from;
  const shown = DISPLAYS.read(display);
  if (shown) result.display = shown;
  if (order === 'back') result.behind = true;
  return result;
}, (borders, name, context) => xml(name, {
  'w:zOrder': borders.behind && 'back', 'w:display': DISPLAYS.write(borders.display), 'w:offsetFrom': borders.offsetFrom,
}, SIDES.map((side) => writeBorder(borders[side], `w:${side}`, context))));

const GRIDS = words<'lines' | 'linesAndCharacters' | 'snapToCharacters'>({ lines: 'lines', linesAndChars: 'linesAndCharacters', snapToChars: 'snapToCharacters' });
const grid = property<SectionProps, 'grid'>('grid', ({ attributes: a }) => {
  const type = GRIDS.read(a['w:type']), linePitch = measure(a['w:linePitch']), space = (integer(a['w:charSpace']) ?? 0) | 0; // a negative one may be there as 2³² more
  return { ...(type && { type }), ...(linePitch !== undefined && { linePitch }), ...(space && { characterSpace: space / 4096 }) };
}, ({ type, linePitch, characterSpace }, name) => xml(name, {
  'w:type': GRIDS.write(type), 'w:linePitch': toMeasure(linePitch), 'w:charSpace': characterSpace && Math.round(characterSpace * 4096),
}));

export const TEXT_DIRECTIONS = words<TextDirection>({
  lrTb: 'horizontal', tb: 'horizontal', tbRl: 'down', rl: 'down', btLr: 'up', lr: 'up',
  tbRlV: 'eastAsian', rlV: 'eastAsian', lrTbV: 'horizontalRotated', tbV: 'horizontalRotated', tbLrV: 'downRotated', lrV: 'downRotated',
});

export const VERTICAL_ALIGNMENTS = words<'top' | 'center' | 'justify' | 'bottom'>({ top: 'top', center: 'center', both: 'justify', bottom: 'bottom' });

const SECTION: Codecs<SectionProps> = {
  'w:headerReference': references('headers'),
  'w:footerReference': references('footers'),
  'w:footnotePr': property('footnotes', readNoteProps, (props, name) => writeNoteProps(props, name)),
  'w:endnotePr': property('endnotes', readNoteProps, (props, name) => writeNoteProps(props, name)),
  'w:type': word('start', words({ nextPage: 'nextPage', continuous: 'continuous', evenPage: 'evenPage', oddPage: 'oddPage', nextColumn: 'nextColumn' })),
  'w:pgSz': pageSize,
  'w:pgMar': pageMargins,
  'w:paperSrc': null,
  'w:pgBorders': pageBorders,
  'w:lnNumType': lineNumbers,
  'w:pgNumType': pageNumbers,
  'w:cols': columns,
  'w:formProt': flag('formProtected'),
  'w:vAlign': word('verticalAlign', VERTICAL_ALIGNMENTS),
  'w:noEndnote': null,
  'w:titlePg': flag('firstPageDiffers'),
  'w:textDirection': word('direction', TEXT_DIRECTIONS),
  'w:bidi': flag('rtl'),
  'w:rtlGutter': property('gutterSide', (element) => (isOn(element.attributes['w:val']) ? 'right' : undefined), (side, name) => (side === 'right' ? writeFlag(name, true) : undefined)),
  'w:docGrid': grid,
  'w:printerSettings': null,
  'w15:footnoteColumns': property('noteColumns', ({ attributes: a }) => integer(a['w:val']) || undefined, (count, name) => xml(name, { 'w:val': count })), // 0: as many as the text
  '*': null,
  'w:sectPrChange': formatChange((element, context) => readSection(element, context), (before, context) => writeSection(before, 'w:sectPr', context), 'w:sectPr'),
};

// The last section's, at the end of the body. If they are there more than once, the headers of the first count.
export function lastSection(body: XmlElement | undefined): XmlElement | undefined {
  let found = 0;
  const isAnother = (name: string): boolean => name === 'w:sectPr' && found++ > 0;
  return single(body && { ...body, children: body.children.map((node) => (isElement(node) && isAnother(node.name)
    ? { ...node, children: node.children.filter((inner) => !isElement(inner) || !/^w:(header|footer)Reference$/.test(inner.name)) } : node)) }, 'w:sectPr');
}

export function readSection(element: XmlElement | undefined, context: ReadContext): SectionProps {
  return { ...DEFAULT_SECTION, ...readProps(element, SECTION, context) };
}

export const writeSection = (props: SectionProps, name: string, context: WriteContext): XmlElement =>
  writeProps(name, props, SECTION, context, [
    ...writeReferences('w:headerReference', props.headers, context),
    ...writeReferences('w:footerReference', props.footers, context),
  ])!;
