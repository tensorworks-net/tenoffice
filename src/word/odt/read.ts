// Reads an OpenDocument text: styles first, then headers and footers with the pages, then the text over them.
import { DocumentError, type ReadOptions } from '../../core/document/document.ts';
import { readOdfProperties } from '../../core/document/odf-properties.ts';
import { formatCode } from '../../core/odf/data-styles.ts';
import { readFill } from '../../core/odf/fills.ts';
import { OdfMediaReader } from '../../core/odf/media.ts';
import { OdfFile } from '../../core/odf/package.ts';
import { keepParts, readConfiguration, readView } from '../../core/odf/settings.ts';
import { OdfStyles } from '../../core/odf/styles.ts';
import { readTheme } from '../../core/odf/theme.ts';
import { color, defined, length } from '../../core/odf/values.ts';
import { child, elements, isElement, xml, type XmlElement } from '../../core/package/xml.ts';
import { isParagraph, type Block, type Embed, type Paragraph } from '../../core/text/text.ts';
import type { Comment, SectionProps, Settings, Table, WordDocument } from '../model.ts';
import { readChanges } from './changes.ts';
import type { OdtInput, OdtShared } from './context.ts';
import { readFonts } from '../../core/odf/fonts.ts';
import { sequenceMark } from './fields.ts';
import { ListBook } from './lists.ts';
import { readNoteProps, type NoteKind } from './notes.ts';
import { PageBook, PageFlow, readLineNumbers, separateHeaders, type Variant } from './pages.ts';
import { closeComments } from './read-inline.ts';
import { TextReader } from './read-text.ts';
import { StyleReader, TEXT } from './styles.ts';

export const read = async (data: Uint8Array, options: ReadOptions = {}): Promise<WordDocument> => readFile(await OdfFile.open(data, options), options);

export function readFile(file: OdfFile, options: ReadOptions = {}): WordDocument {
  const body = file.section('content.xml', 'office:body'), root = child(body, 'office:text') ?? child(body, 'office:global') ?? (file.kind.startsWith('text') ? xml('office:text') : undefined);
  if (!root) throw new DocumentError('unsupported', 'There is no text in the file');
  const { content, master } = OdfStyles.read(file), media = new OdfMediaReader(), counts = new Map<string, number>(), configuration = readConfiguration(file), warn = options.onWarning ?? (() => {});
  const styleNamed = (name: string | undefined): string | undefined => (name && content.find('text', name) ? looks.content.idOf('text', name) : undefined);
  const lists = new ListBook({ file, styles: content, media, characterStyle: styleNamed });
  const hyphenates = hasHyphens(file);
  const reading = { relativeTabs: configuration.get('TabsRelativeToIndent') !== false, hyphenates };
  const looks = { content: new StyleReader(file, content, lists, reading), master: new StyleReader(file, master, lists, reading) };
  const { styles, defaults } = looks.content.read();
  looks.master.know(styles);

  const comments: Record<string, Comment> = {}, count = (what: string): number => {
    const next = (counts.get(what) ?? 0) + 1;
    counts.set(what, next);
    return next;
  };
  const changes = child(root, 'text:tracked-changes'), notes = [...elements(file.section('styles.xml', 'office:styles'), 'text:notes-configuration')];
  const noteStyles = (kind: NoteKind): OdtShared['noteStyles'][NoteKind] => {
    const own = notes.find(({ attributes }) => attributes['text:note-class'] === kind)?.attributes;
    return defined({ anchor: own?.['text:citation-body-style-name'], symbol: styleNamed(own?.['text:citation-style-name']) });
  };
  const fields = new Set([...declarations(root, 'text:user-field-decls')].map(({ attributes }) => attributes['text:name'] ?? ''));
  const shared: OdtShared = {
    lists, comments, count, room: () => pages.room, changes: readChanges(changes), ...referencesIn(root), noteStyles: { footnote: noteStyles('footnote'), endnote: noteStyles('endnote') }, onPages: [],
    fields: { format: (style) => formatCode(style, content), isUserField: (name) => fields.has(name) },
  };
  const input = (part: 'content' | 'master'): OdtInput => ({
    file, media, warn, shared, styles: part === 'content' ? content : master, look: looks[part], id: () => String(count('drawing')), text: (element, style, own) => new TextReader(input(part)).shapeText(element, style, own),
  });

  const theme = readTheme(content.default('loext:theme')), only = { styles, defaults, listDefinitions: {}, lists: {}, settings: { compatibility: { compatibilityMode: '15' } }, theme } as unknown as WordDocument;
  const pages = new PageBook(file, master, only, (element) => new TextReader(input('master')).read(element));
  let flow: PageFlow | undefined;
  const text = new TextReader(input('content'), { flow: (blocks) => (flow = new PageFlow(pages, blocks)) }).read(root);
  const last = flow!.finish(), { sections } = flow!, even: readonly Variant[] = pages.hasLeft(sections) ? ['even'] : [], before = { header: new Set(even), footer: new Set(even) }, lineNumbers = readLineNumbers(file);
  const complete = new Map(sections.map((section) => [section, { ...separateHeaders(pages, section, before), ...(lineNumbers && { lineNumbers }) }]));
  const blocks = placeOnPages(text.blocks, shared.onPages).map((block) => {
    const section = isParagraph(block) ? complete.get(block.props.section as SectionProps) : undefined;
    return section && isParagraph(block) ? { ...block, props: { ...block.props, section } } : block;
  });

  const variables = Object.fromEntries([...declarations(root, 'text:user-field-decls')].map(({ attributes }) => [attributes['text:name'] ?? '', attributes['office:string-value'] ?? attributes['office:value'] ?? attributes['office:date-value'] ?? attributes['office:boolean-value'] ?? '']));
  const layout = pages.master(pages.first).layout, page = layout.extra.find(({ name }) => name === 'style:page-layout-properties'), background = page && color(page.attributes['fo:background-color']);
  const fill = page && page.attributes['draw:fill'] !== undefined && page.attributes['draw:fill'] !== 'none' && page.attributes['draw:fill'] !== 'solid' ? readFill(page.attributes, page, input('master')) : undefined;
  // The room between two paragraphs is that of both, not the larger one's. Files that say other things and not this are old.
  const addsSpacing = configuration.size ? configuration.get('AddParaTableSpacing') === true : true;
  const settings: Settings = defined<Settings>({
    defaultTabSize: length(child(content.default('paragraph'), 'style:paragraph-properties')?.attributes['style:tab-stop-distance']) ?? 35.45,
    evenAndOddHeaders: pages.hasLeft(sections) || undefined, mirrorMargins: pages.isMirrored() || undefined, gutterAtTop: configuration.get('GutterAtTop') === true || undefined,
    trackChanges: changes && changes.attributes['text:track-changes'] !== 'false' && configuration.get('ShowRedlineChanges') !== false ? true : undefined, zoom: zoomOf(readView(file).get('ZoomFactor')),
    hyphenation: hyphenates ? { auto: true } : undefined, footnotes: noteProps(notes, 'footnote'), endnotes: noteProps(notes, 'endnote'), showBackground: background || fill ? true : undefined,
    shrinkSpaces: configuration.get('JustifyLinesWithShrinking') === true, variables: Object.keys(variables).length ? variables : undefined, compatibility: { compatibilityMode: '15', ...(addsSpacing && { doNotUseHTMLParagraphAutoSpacing: true }) },
  });
  const used = new Set([...complete.values()].flatMap(({ headers = {}, footers = {} }) => [...Object.values(headers), ...Object.values(footers)]));
  const properties = readOdfProperties(file.section('meta.xml', 'office:meta')), fonts = readFonts(content.fonts, file, media);
  const kept = keepParts(file, new Set(Object.values(media.media).map(({ name }) => name ?? '')), { 'office:forms': child(root, 'office:forms'), 'office:declarations': declared(root) });
  return {
    kind: 'word', body: closeComments({ blocks }), section: complete.get(last)!, headers: Object.fromEntries(Object.entries(pages.headers).filter(([id]) => used.has(id))), styles, defaults, ...lists.result(), comments, settings, theme, media: media.media, properties,
    ...(fonts && { fonts }), ...(background && !('auto' in background) && { background }), ...(fill && { backgroundFill: fill }), ...(kept && { kept }),
  };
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

const hasHyphens = (file: OdfFile): boolean => (['styles.xml', 'content.xml'] as const).some((part) => (['office:styles', 'office:automatic-styles'] as const).some((section) =>
  [...elements(file.section(part, section))].some((style) => child(style, TEXT)?.attributes['fo:hyphenate'] === 'true')));

// What references in the text name: the notes, and the parts of captions.
function referencesIn(root: XmlElement): Pick<OdtShared, 'referred' | 'notes'> {
  const referred = new Map<string, Set<string>>(), notes = new Set<string>(), stack: XmlElement[] = [root];
  for (let element = stack.pop(); element; element = stack.pop()) {
    const { name, attributes } = element, to = attributes['text:ref-name'];
    if (name === 'text:note-ref' && to) notes.add(to);
    if (name === 'text:sequence-ref' && to) {
      const format = attributes['text:reference-format'] ?? 'text', kind = sequenceMark('', format) === '' ? '' : format === 'chapter' ? 'text' : format, kinds = referred.get(to);
      if (kinds) kinds.add(kind);
      else referred.set(to, new Set([kind]));
    }
    for (const node of element.children) if (isElement(node)) stack.push(node);
  }
  return { referred, notes };
}

// Drawings that are anchored to a page go to a paragraph on it, as far as the breaks tell which that is.
function placeOnPages(blocks: readonly Block[], drawings: readonly { readonly page: number; readonly embed: Embed }[]): readonly Block[] {
  if (!drawings.length) return blocks;
  const result = [...blocks], left = [...drawings].sort((a, b) => a.page - b.page);
  let page = 1, next = false, table: number | undefined, last = -1;
  const place = (at: number, count: number): void => {
    if (count > 0) result[at] = atStart(result[at]!, (first) => ({ ...first, content: [...left.splice(0, count).map(({ embed }) => ({ embed, props: {} })), ...first.content] }));
  };
  for (let i = 0; i < blocks.length && left.length; i++) {
    let first: Paragraph | undefined;
    atStart(blocks[i]!, (found) => (first = found));
    if (!first) continue;
    if (next || (last >= 0 && first.props.pageBreakBefore)) {
      // Nothing but a table was on that page.
      if (table !== undefined) place(table, left.filter((drawing) => drawing.page <= page).length);
      table = undefined;
      page++;
    }
    next = first.props.section !== undefined;
    last = i;
    if (!isParagraph(blocks[i])) table ??= i;
    else {
      place(i, left.filter((drawing) => drawing.page <= page).length);
      table = undefined;
    }
  }
  if (last >= 0) place(table ?? last, left.length);
  return result;
}

// A block with its first paragraph changed, which may be in a table.
function atStart(block: Block, change: (first: Paragraph) => Paragraph): Block {
  if (isParagraph(block)) return change(block);
  if (block.type !== 'table') return block;
  const table = block as unknown as Table, [row, ...rows] = table.rows, [cell, ...cells] = row?.cells ?? [], [first, ...others] = cell?.content.blocks ?? [];
  return row && cell && first ? { ...table, rows: [{ ...row, cells: [{ ...cell, content: { blocks: [atStart(first, change), ...others] } }, ...cells] }, ...rows] } as Block : block;
}

