// Reads an OpenDocument text: styles first, then headers and footers with the pages, then the text over them.
import { DocumentError, type ReadOptions } from '../../core/document/document.ts';
import { readOdfProperties } from '../../core/document/odf-properties.ts';
import { limit } from '../../core/limits.ts';
import { formatCode } from '../../core/odf/data-styles.ts';
import { drawingIds } from '../../core/odf/context.ts';
import { controlsIn } from '../../core/odf/controls.ts';
import { OdfMediaReader } from '../../core/odf/media.ts';
import { OdfFile, onlyOnce } from '../../core/odf/package.ts';
import { keepParts, readConfiguration, readView } from '../../core/odf/settings.ts';
import { OdfStyles } from '../../core/odf/styles.ts';
import { readTheme } from '../../core/odf/theme.ts';
import { defined, integer, length } from '../../core/odf/values.ts';
import { child, elements, isElement, xml, type XmlElement } from '../../core/package/xml.ts';
import { equal } from '../../core/equal.ts';
import { LEAST_WORD } from '../../core/text/hyphenation.ts';
import { isParagraph, paragraph, type Block, type Embed, type Paragraph } from '../../core/text/text.ts';
import { parseInstruction, updateFields } from '../fields/index.ts';
import type { Comment, FieldStart, InlineDrawing, SectionProps, Settings, Table, WordDocument } from '../model.ts';
import { readChanges } from './changes.ts';
import { frameFlows, type FrameFlows } from './chains.ts';
import type { OdtInput, OdtShared } from './context.ts';
import { readFonts } from '../../core/odf/fonts.ts';
import { sequenceMark } from './fields.ts';
import { ListBook, OUTLINE } from './lists.ts';
import { readNoteProps, readNotices, type NoteKind } from './notes.ts';
import { NOTHING, PageBook, PageFlow, readLineNumbers, separateHeaders, type Variant } from './pages.ts';
import { closeComments } from './read-inline.ts';
import { TextReader } from './read-text.ts';
import { StyleReader, TEXT } from './styles.ts';

const MOST_REPEATED = 20_000;              // cells of tables. Writer itself writes every row and cell with something in it

// Writer's built-in frame style. A text box with no style or one the file does not define uses it, as does
// a frame based on 'Frame' without its definition (tdf118058). An automatic style with no parent is a shape.
const USUAL_STYLES = xml('office:styles', {}, xml('style:style', { 'style:name': 'Frame', 'style:family': 'graphic' },
  xml('style:graphic-properties', {
    'fo:margin': '5.7pt', 'style:wrap': 'parallel', 'style:vertical-pos': 'top', 'style:vertical-rel': 'paragraph-content',
    'style:horizontal-pos': 'center', 'style:horizontal-rel': 'paragraph-content', 'draw:fill': 'none', 'fo:padding': '4.25pt', 'fo:border': '0.06pt solid #000000',
  })));

export const read = async (data: Uint8Array, options: ReadOptions = {}): Promise<WordDocument> => readFile(await OdfFile.open(data, options), options);

export function readFile(file: OdfFile, options: ReadOptions = {}): WordDocument {
  const body = file.section('content.xml', 'office:body'), root = child(body, 'office:text') ?? child(body, 'office:global') ?? (file.kind.startsWith('text') ? xml('office:text') : undefined);
  if (!root) throw new DocumentError('unsupported', 'There is no text in the file');
  const { content, master } = OdfStyles.read(file, USUAL_STYLES), media = new OdfMediaReader(), counts = new Map<string, number>(), configuration = readConfiguration(file), warn = onlyOnce(options);
  const styleNamed = (name: string | undefined): string | undefined => (name && content.find('text', name) ? looks.content.idOf('text', name) : undefined);
  const lists = new ListBook({ file, styles: content, media, characterStyle: styleNamed });
  const { hyphenation, compatibility } = readHyphenation(file);
  const reading = { relativeTabs: configuration.get('TabsRelativeToIndent') !== false, hyphenates: hyphenation !== undefined, bordersOutside: configuration.get('InvertBorderSpacing') === true };
  const looks = { content: new StyleReader(file, content, lists, reading), master: new StyleReader(file, master, lists, reading) };
  const { styles, defaults } = looks.content.read();
  looks.master.know(styles);

  const comments: Record<string, Comment> = {}, count = (what: string): number => {
    const next = (counts.get(what) ?? 0) + 1;
    counts.set(what, next);
    return next;
  };
  const changes = child(root, 'text:tracked-changes'), inHeaders = [...elements(file.section('styles.xml', 'office:master-styles'), 'style:master-page')].flatMap((page) => [...elements(page)].flatMap((story) => child(story, 'text:tracked-changes') ?? []));
  const notes = [...elements(file.section('styles.xml', 'office:styles'), 'text:notes-configuration')];
  const noteStyles = (kind: NoteKind): OdtShared['noteStyles'][NoteKind] => {
    const own = notes.find(({ attributes }) => attributes['text:note-class'] === kind)?.attributes;
    return defined({ anchor: own?.['text:citation-body-style-name'], symbol: styleNamed(own?.['text:citation-style-name']) });
  };
  const fields = new Set([...declarations(root, 'text:user-field-decls')].map(({ attributes }) => attributes['text:name'] ?? ''));
  const { frames, ...references } = referencesIn(root, count), shared: OdtShared = {
    repeats: { left: Math.min(MOST_REPEATED, limit('repeated')) }, lists, comments, count, marksNumbers: configuration.get('ApplyParagraphMarkFormatToNumbering') === true, gapAfterNotes: configuration.get('NoGapAfterNoteNumber') !== true, countsFrom: configuration.size && configuration.get('UseFormerObjectPositioning') !== false ? 'gap' : 'space', room: () => pages.room, runsLeft: () => pages.runsLeft, changes: readChanges([...inHeaders, ...(changes ? [changes] : [])]), ...references, noteStyles: { footnote: noteStyles('footnote'), endnote: noteStyles('endnote') }, onPages: [],
    fields: { format: (style) => formatCode(style, content), isUserField: (name) => fields.has(name), chapter: (level) => lists.level(OUTLINE, level - 1) }, empty: new Set(),
  };
  const id = drawingIds(), controls = controlsIn(root), input = (part: 'content' | 'master'): OdtInput => ({
    file, controls, media, warn, shared, frameFlows: frames, part: part === 'content' ? 'content.xml' : 'styles.xml', framesText: true, styles: part === 'content' ? content : master, look: looks[part], id, text: (element, style, own, width) => new TextReader(input(part)).shapeText(element, style, own, width),
  });

  const theme = readTheme(content.default('loext:theme')), only = { styles, defaults, listDefinitions: {}, lists: {}, settings: { compatibility: { compatibilityMode: '15' } }, theme } as unknown as WordDocument;
  const pages = new PageBook(input('master'), only, (element, area) => new TextReader({ ...input('master'), frameFlows: referencesIn(element, count).frames }, { area }).read(element), configuration.get('GutterAtTop') === true);
  let flow: PageFlow | undefined;
  const text = new TextReader(input('content'), { flow: (blocks) => (flow = new PageFlow(pages, blocks, configuration.get('TreatSingleColumnBreakAsPageBreak') === true)) }).read(root);
  const last = flow!.finish(), { sections } = flow!, even: readonly Variant[] = pages.hasLeft(sections) ? ['even'] : [], before = { header: new Set(even), footer: new Set(even) }, lineNumbers = readLineNumbers(file);
  // Word has one background for all pages, so that of the first ones is the document's.
  const ground = sections[0]?.background, backgroundOf = ({ background = NOTHING }: SectionProps): Pick<SectionProps, 'background'> => (equal(background, ground ? { fill: ground.fill } : NOTHING) ? {} : { background });
  const complete = new Map(sections.map(({ background: _, ...section }, i) => [sections[i]!, { ...separateHeaders(pages, section, before), ...backgroundOf(sections[i]!), ...(lineNumbers && { lineNumbers }) }]));
  const blocks = placeOnPages(text.blocks, shared.onPages, sections, shared.repeats.left, warn).map((block) => {
    const section = isParagraph(block) ? complete.get(block.props.section as SectionProps) : undefined;
    return section && isParagraph(block) ? { ...block, props: { ...block.props, section } } : block;
  });

  const variables = Object.fromEntries([...declarations(root, 'text:user-field-decls')].map(({ attributes }) => [attributes['text:name'] ?? '', attributes['office:string-value'] ?? attributes['office:value'] ?? attributes['office:date-value'] ?? attributes['office:boolean-value'] ?? '']));
  // The room between two paragraphs is that of both, not the larger one's.
  const addsSpacing = configuration.get('AddParaTableSpacing') !== false;
  const settings: Settings = defined<Settings>({
    defaultTabSize: length(child(content.default('paragraph'), 'style:paragraph-properties')?.attributes['style:tab-stop-distance']) ?? 35.45,
    evenAndOddHeaders: pages.hasLeft(sections) || undefined, mirrorMargins: pages.isMirrored() || undefined, gutterAtTop: configuration.get('GutterAtTop') === true || undefined,
    trackChanges: changes && changes.attributes['text:track-changes'] !== 'false' ? true : undefined, hidesChanges: readView(file).get('ShowRedlineChanges') === false || undefined, zoom: zoomOf(readView(file).get('ZoomFactor')),
    hyphenation, footnotes: noteProps(notes, 'footnote'), endnotes: noteProps(notes, 'endnote'), showBackground: ground ? true : undefined,
    shrinkSpaces: configuration.get('JustifyLinesWithShrinking') === true, textRules: 'writer', tabsFromIndent: reading.relativeTabs || undefined,
    olderSpacing: olderSpacing(configuration), plainEastAsianLines: configuration.get('MsWordCompGridMetrics') === true ? 'inGrid' : true, // files that were a docx once have it
    variables: Object.keys(variables).length ? variables : undefined, compatibility: { compatibilityMode: '15', useFELayout: true, ...compatibility, ...(addsSpacing && { doNotUseHTMLParagraphAutoSpacing: true }), ...(isSolid(configuration, file.isFlat) && { noLeading: true }) },
  });
  const notices = readNotices(notes);
  const used = new Set([...complete.values()].flatMap(({ headers = {}, footers = {} }) => [...Object.values(headers), ...Object.values(footers)]));
  const properties = readOdfProperties(file.section('meta.xml', 'office:meta')), fonts = readFonts(content.fonts, file, media);
  const kept = keepParts(file, new Set(Object.values(media.media).map(({ name }) => name ?? '')), { 'office:forms': child(root, 'office:forms'), 'office:declarations': declared(root) });
  // Text goes the way of the page, unless it says something else.
  const runsLeft = pages.master(pages.first).layout.page.rtl === true && defaults.paragraph.rtl === undefined;
  const left = pages.unread();
  if (left.length) warn({ message: `Page styles that no page has are left out: ${left.join(', ')}`, where: 'styles.xml' });
  return filled({
    kind: 'word', body: closeComments({ blocks }), section: complete.get(last)!, headers: Object.fromEntries(Object.entries(pages.headers).filter(([id]) => used.has(id))), styles, defaults: runsLeft ? { ...defaults, paragraph: { ...defaults.paragraph, rtl: true } } : defaults, ...lists.result(), comments, settings, theme, media: media.media, properties,
    ...(fonts && { fonts }), ...(notices && { noteSeparators: notices }), ...(ground && (ground.fill.type === 'solid' ? { background: ground.fill.color } : { backgroundFill: ground.fill })), ...(kept && { kept }),
  }, shared.empty);
}

// With what the document says of itself in those fields that are there without what they show, as in many templates.
function filled(document: WordDocument, empty: ReadonlySet<FieldStart>): WordDocument {
  const { settings: { variables = {} }, properties: { custom = {} } } = document;
  const isKnown = (instruction: string): boolean => {
    const { name, arguments: [of = ''] } = parseInstruction(instruction);
    return name === 'DOCVARIABLE' ? Object.hasOwn(variables, of) : name === 'DOCPROPERTY' ? Object.hasOwn(custom, of) : OF_THE_DOCUMENT.has(name);
  };
  return empty.size ? updateFields(document, { which: ({ field }) => empty.has(field) && isKnown(field.instruction) }).document : document;
}
const OF_THE_DOCUMENT: ReadonlySet<string> = new Set(['TITLE', 'SUBJECT', 'KEYWORDS', 'COMMENTS', 'AUTHOR', 'LASTSAVEDBY', 'REVNUM']);

// Whether lines go without the leading of their font. LibreOffice leaves it out on Linux and macOS also where it is asked for,
// if the file wants the same lines on all printers and does not say that it was made without this fault, but in flat files.
const isSolid = (configuration: ReadonlyMap<string, unknown>, isFlat: boolean): boolean => configuration.size > 0 && (configuration.get('AddExternalLeading') !== true
  || (!isFlat && configuration.get('PrinterIndependentLayout') === 'high-resolution' && configuration.get('UnxForceZeroExtLeading') !== false));

// What a file does not say although it says other things did not exist when it was made, so it is the old way: but for one.
function olderSpacing(configuration: ReadonlyMap<string, unknown>): Settings['olderSpacing'] {
  const is = (name: string): boolean => configuration.get(name) === true, emptySides = !is('InvertBorderSpacing') && { emptySides: true }, below = !is('HeaderSpacingBelowLastPara') && { noneBelowHeaders: true };
  if (!configuration.size) return { ...below, ...emptySides };
  const found: NonNullable<Settings['olderSpacing']> = {
    ...below, ...emptySides,
    ...(configuration.get('AddParaTableSpacingAtStart') === false && { noneAtStart: true }), ...(is('TabOverMargin') && { tabsPastMargin: true }), ...(!is('TabOverflow') && { tabsBreakLines: true }), ...(!is('CollapseEmptyCellPara') && { lineAtCellEnd: true }), ...(!is('PropLineSpacingShrinksFirstLine') && { fullFirstLines: true }),
    ...(!is('AddParaSpacingToTableCells') ? { belowCellText: 'nothing' } : !is('AddParaLineSpacingToTableCells') && { belowCellText: 'space' }), ...(configuration.get('UseFormerLineSpacing') !== false && { linesAbove: true }),
  };
  return Object.keys(found).length ? found : undefined;
}

const noteProps = (configurations: readonly XmlElement[], kind: NoteKind): Settings['footnotes'] => {
  const own = configurations.find(({ attributes }) => attributes['text:note-class'] === kind);
  return own && readNoteProps(own, kind);
};
const zoomOf = (percent: unknown): number | undefined => (typeof percent === 'number' && percent > 0 ? percent / 100 : undefined);

function* declarations(root: XmlElement, name: string): Generator<XmlElement> {
  for (const list of elements(root, name)) yield* elements(list);
}
// Declarations of variables and links to other programs. Those that nothing is said by are left out.
function declared(root: XmlElement): XmlElement | undefined {
  const own = [...elements(root)].filter(({ name, children }) => /^text:(variable-decls|user-field-decls|dde-connection-decls|alphabetical-index-auto-mark-file)$/.test(name) && children.some(isElement));
  return own.length ? xml('office:text', null, own) : undefined;
}

// Every style says for itself whether words are divided and how, and our settings are for all: what the first one says that
// wants it, or the default style.
function readHyphenation(file: OdfFile): Partial<Pick<Settings, 'hyphenation' | 'compatibility'>> {
  const styles = (['styles.xml', 'content.xml'] as const).flatMap((part) => (['office:styles', 'office:automatic-styles'] as const).flatMap((section) => [...elements(file.section(part, section))]));
  const wants = styles.filter((style) => child(style, TEXT)?.attributes['fo:hyphenate'] === 'true');
  if (!wants.length) return {};
  const said = (name: 'fo:hyphenation-keep' | `loext:hyphenation-${'zone' | 'no-caps' | 'no-last-word' | 'word-char-count'}` | `fo:hyphenation-${'ladder' | 'remain-char' | 'push-char'}-count`): string | undefined => [...wants, ...styles.filter((style) => style.name === 'style:default-style')]
    .flatMap((style) => [child(style, TEXT), child(style, 'style:paragraph-properties')]).map((props) => props?.attributes[name]).find((value) => value !== undefined);
  const zone = length(said('loext:hyphenation-zone')), consecutive = Number(said('fo:hyphenation-ladder-count')); // 'no-limit' for both
  const least = (value: string | undefined, usual: number): number | undefined => { const count = integer(value); return count && count !== usual ? count : undefined; };
  const before = least(said('fo:hyphenation-remain-char-count'), 2), after = least(said('fo:hyphenation-push-char-count'), 2), word = least(said('loext:hyphenation-word-char-count'), LEAST_WORD);
  const keep = said('fo:hyphenation-keep');
  return {
    hyphenation: { auto: true, ...(zone && { zone }), ...(consecutive > 0 && consecutive < 255 && { consecutive }), ...(said('loext:hyphenation-no-caps') === 'true' && { caps: false }), ...(said('loext:hyphenation-no-last-word') === 'true' && { lastWord: false }), ...(before && { before }), ...(after && { after }), ...(word && { word }) },
    ...((keep === 'page' || keep === 'auto') && { compatibility: {
      useWord2013TrackBottomHyphenation: '1', ...(keep === 'auto' && { allowHyphenationAtTrackBottom: '1' }),
    } }),
  };
}

// What references in the text name: the notes, the parts of captions and the next frames.
function referencesIn(root: XmlElement, count: OdtShared['count']): Pick<OdtShared, 'referred' | 'notes'> & { frames: FrameFlows } {
  const referred = new Map<string, Set<string>>(), notes = new Set<string>(), stack: XmlElement[] = [root], frames: XmlElement[] = [];
  for (let element = stack.pop(); element; element = stack.pop()) {
    const { name, attributes } = element, to = attributes['text:ref-name'];
    if (name === 'draw:frame') frames.push(element);
    if (name === 'text:note-ref' && to) notes.add(to);
    if (name === 'text:sequence-ref' && to) {
      const format = attributes['text:reference-format'] ?? 'text', kind = sequenceMark('', format) === '' ? '' : format === 'chapter' ? 'text' : format, kinds = referred.get(to);
      if (kinds) kinds.add(kind);
      else referred.set(to, new Set([kind]));
    }
    for (const node of element.children) if (isElement(node)) stack.push(node);
  }
  return { referred, notes, frames: frameFlows(frames.reverse(), count) };
}

// Drawings that are anchored to a page go to a paragraph on it, as far as the breaks tell which that is.
function placeOnPages(blocks: readonly Block[], drawings: readonly { readonly page: number; readonly embed: Embed }[], sections: readonly SectionProps[],
  remaining: number, warn: OdtInput['warn']): readonly Block[] {
  if (!drawings.length) return blocks;
  const result = [...blocks], ordered = [...drawings].sort((a, b) => a.page - b.page);
  // A left or right master page can add a blank page before it. The number printed on the page has no bearing on this.
  const startsAt = (number: number, start: SectionProps['start']): number =>
    (start === 'evenPage' && number % 2 === 1) || (start === 'oddPage' && number % 2 === 0) ? number + 1 : number;
  let section = 0, page = startsAt(1, sections[0]?.start), cursor = 0, next = false, table: number | undefined, last = -1;
  const place = (at: number, through = page): void => {
    const start = cursor;
    while (cursor < ordered.length && ordered[cursor]!.page <= through) cursor++;
    if (cursor > start) result[at] = atStart(result[at]!, (first) => ({ ...first, content: [...ordered.slice(start, cursor).map(({ embed }) => ({ embed, props: {} })), ...first.content] }));
  };
  for (let i = 0; i < blocks.length && cursor < ordered.length; i++) {
    let first: Paragraph | undefined;
    atStart(blocks[i]!, (found) => (first = found));
    if (!first) continue;
    if (next || (last >= 0 && first.props.pageBreakBefore)) {
      // Nothing but a table was on that page.
      if (table !== undefined) place(table);
      table = undefined;
      const start = next ? sections[++section]?.start : undefined;
      if (first.props.pageBreakBefore || (start !== 'continuous' && start !== 'nextColumn')) page = startsAt(page + 1, start);
    }
    next = first.props.section !== undefined;
    last = i;
    if (!isParagraph(blocks[i])) table ??= i;
    else {
      place(i);
      table = undefined;
    }
  }
  // Drawing-only documents often have just one empty paragraph. Writer makes pages for their anchored shapes,
  // including empty pages in between. Ordinary body text may itself run on for any number of pages.
  if (cursor < ordered.length && blocks.every((block) => isParagraph(block) && block.content.every(({ embed }) => embed?.type === 'drawing' && (embed as InlineDrawing).anchor))) {
    const limit = page + remaining;
    while (cursor < ordered.length && ordered[cursor]!.page <= limit) {
      page++;
      last = result.push(paragraph('', { pageBreakBefore: true })) - 1;
      place(last);
    }
    if (cursor < ordered.length) warn({ message: 'Too many pages requested by anchored drawings. The remaining drawings were placed on the last page.' });
  }
  if (last >= 0 && cursor < ordered.length) place(table ?? last, Infinity);
  return result;
}

// A block with its first paragraph changed, which may be in a table.
function atStart(block: Block, change: (first: Paragraph) => Paragraph): Block {
  if (isParagraph(block)) return change(block);
  if (block.type !== 'table') return block;
  const table = block as unknown as Table, [row, ...rows] = table.rows, [cell, ...cells] = row?.cells ?? [], [first, ...others] = cell?.content.blocks ?? [];
  return row && cell && first ? { ...table, rows: [{ ...row, cells: [{ ...cell, content: { blocks: [atStart(first, change), ...others] } }, ...cells] }, ...rows] } as Block : block;
}

