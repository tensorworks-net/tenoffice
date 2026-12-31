// Writes a Word document as OpenDocument text: the body first, for what it uses, then the page styles with headers and
// footers, then the styles and what else the file says about itself.
import { entryOf } from '../../core/entries.ts';
import type { WriteOptions } from '../../core/document/document.ts';
import { writeOdfProperties } from '../../core/document/odf-properties.ts';
import { OFFICE_THEME } from '../../core/drawing/office-theme.ts';
import { embedsIn } from '../walk.ts';
import type { Drawing } from '../../core/drawing/model.ts';
import { joinedIds, type OdfTarget, type TextOwner } from '../../core/odf/context.ts';
import { OdfOutput, type StyleBook } from '../../core/odf/output.ts';
import { configItem, keptPart, keptParts, writeSettings, type SettingValue } from '../../core/odf/settings.ts';
import { writeShapeText } from '../../core/odf/text-write.ts';
import { writeTheme } from '../../core/odf/theme.ts';
import { toLength } from '../../core/odf/values.ts';
import { elements, textContent, xml, type XmlElement } from '../../core/package/xml.ts';
import { isEmpty, isParagraph, type Block, type RichText } from '../../core/text/text.ts';
import { findDiagrams } from '../diagrams.ts';
import { frameOf, type BookmarkEnd, type BookmarkStart, type FrameProps, type InlineDrawing, type Note, type SectionProps, type WordDocument } from '../model.ts';
import { besideLines } from '../sections.ts';
import { plainLinksOf, styleSheet, themeFont, withoutStyle, type Place } from '../resolve/index.ts';
import { describeFonts } from '../../core/odf/fonts.ts';
import { tellLosses } from './losses.ts';
import { frameNames } from './chains.ts';
import { writeNotesConfiguration } from './notes.ts';
import { ChangeWriter } from './write-changes.ts';
import { StyleNames, type NoteId, type OdtTarget, type SharedOutput } from './write-context.ts';
import { ListWriter, Numbering } from './write-lists.ts';
import { writePages } from './write-pages.ts';
import { StyleWriter } from './write-styles.ts';
import { writeStory } from './write-text.ts';

export interface OdtKind { readonly kind: string; readonly flat: boolean } // 'text', 'text-template', 'text-master'

export async function write(given: WordDocument, { kind, flat }: OdtKind, { password, onWarning }: WriteOptions = {}): Promise<Uint8Array<ArrayBuffer>> {
  const fromOdf = given.kept?.format === 'odf', document = fromOdf ? given : withPlainLinks(given), { theme, settings, media } = document, map = settings.colorMap;
  const fonts = Object.fromEntries(['+mj-lt', '+mj-ea', '+mj-cs', '+mn-lt', '+mn-ea', '+mn-cs'].flatMap((role) => {
    const name = themeFont(role, document);
    return name ? [[role, name]] : [];
  }));
  const out = new OdfOutput({ media, colors: { theme: theme.colors, ...(map && { map }) }, themeFonts: fonts, flat, onWarning });
  describeFonts(document.fonts, out);
  tellLosses(document, fromOdf, (message) => { out.warn(message); });

  const shared = share(document, fromOdf), drawings = drawingsOf(document), idOf = joinedIds(drawings), chains = frameNames(document, drawings), diagram = await findDiagrams(document);
  const target = (book: StyleBook, inText: boolean): OdtTarget => {
    const text = (content: RichText, around: OdfTarget, { defaults, drawing, inFrame }: TextOwner): XmlElement[] => {
      if (around.out !== out) return writeShapeText(content, around, { styles: [{ base: { character: defaults }, levels: [] }] }); // in a chart, which does not know the styles here
      const inner = around as OdtTarget, place: Place | undefined = isEmpty(defaults) ? undefined : { character: defaults };
      const { insetLeft = 7.2, insetRight = 7.2 } = (drawing.type === 'shape' && drawing.body) || {}, room = (drawing.frame?.width ?? 0) - insetLeft - insetRight;
      return inner.changes.aside(() => writeStory(content, { ...inner, inShape: !inFrame, inCell: false, inBox: true, marks: { open: 0 }, numbering: inner.numbering.another(), room: room > 0 ? room : inner.room }, place));
    };
    return {
      out, book, text, theme, inText: true, boxesAreShapes: !fromOdf, holdsText: (shape) => !fromOdf || shape.textBox === true, idOf, diagram, shared, look: new StyleWriter(shared, out, book), changes: new ChangeWriter(() => `ct${shared.count('change')}`),
      numbering: new Numbering(shared.lists, inText), marks: { open: 0 }, room: 0, frameNames: chains,
    };
  };
  const content = target(out.content, true), master = target(out.master, false), { body, masters, grid } = writePages(document, content, master);

  const { names, noteStyles, lists } = shared, common = content.look.common(), characterStyle = (id: string | undefined): string | undefined => names.of('character', id);
  const notes = (['footnote', 'endnote'] as const).map((type) => writeNotesConfiguration(type, { ...settings[`${type}s`], ...document.section[`${type}s`] }, { anchor: characterStyle(noteStyles[type].anchor), symbol: characterStyle(noteStyles[type].symbol) }, document.noteSeparators?.[type]?.notice));
  const styles = [
    ...(fromOdf && theme === OFFICE_THEME ? [] : [writeTheme(theme, out.rgb.bind(out))]), ...common, ...(grid ? [grid] : []), ...lists.styles(out, out.content, names), ...notes, lineNumbering(document.section, settings),
  ];
  const forms = keptPart(document, 'office:forms'), text = xml('office:text', kind === 'text-master' ? { 'text:global': 'true' } : null, forms, content.changes.element(settings.trackChanges), declarations(document, shared), body);
  return out.write({
    kind, meta: writeOdfProperties(document.properties), settings: settingsOf(document, fromOdf), scripts: keptPart(document, 'office:scripts'), styles, master: masters, body: text,
  } as Parameters<OdfOutput['write']>[0], keptParts(document, (message) => { out.warn(message); }), password);
}

// ---- what is in the document ----

// Links in a table of contents are not blue in Word, though they have the style.
function withPlainLinks(document: WordDocument): WordDocument {
  const { body } = document, links = plainLinksOf(document, body);
  const blocks = body.blocks.map((block, i): Block => {
    const plain = links.get(i);
    return plain && isParagraph(block) ? { ...block, content: block.content.map((inline, j) => (plain.has(j) ? { ...inline, props: withoutStyle(inline.props) } : inline)) } : block;
  });
  return links.size ? { ...document, body: { ...body, blocks } } : document;
}

function share(document: WordDocument, fromOdf: boolean): SharedOutput {
  const counts = new Map<string, number>(), taken = new Map<string, Set<string>>(), names = new StyleNames(document, fromOdf), notes = new Map<string, NoteId>(), noteIds = new Map<Note, string>(), bookmarks = new Map<string, string>(), known = new Set<string>();
  const anchors: Record<Note['type'], { anchor?: string; symbol?: string }> = { footnote: {}, endnote: {} };
  const count = (what: string): number => {
    const next = (counts.get(what) ?? 0) + 1;
    counts.set(what, next);
    return next;
  };
  const visit = (text: RichText): void => {
    const open = new Map<string, string>(); // bookmarks that a note may be in
    for (const { embed, props } of embedsIn(text)) {
      if (embed.type === 'bookmarkStart') {
        const { id, name } = embed as BookmarkStart, kind = /^(ref|seq|note):/.exec(id)?.[0] ?? '';
        open.set(id, name);
        if (!known.has(`${kind}${name}`)) bookmarks.set(id, name);
        known.add(`${kind}${name}`);
      } else if (embed.type === 'bookmarkEnd') open.delete((embed as BookmarkEnd).id);
      else if (embed.type === 'footnote' || embed.type === 'endnote') {
        const note = embed as Note, own = [...open.keys()].find((id) => id.startsWith('note:')), id = own?.slice(5) ?? `${note.type === 'footnote' ? 'ftn' : 'edn'}${count(`${note.type} id`)}`, { blocks: [first] } = note.content;
        noteIds.set(note, id);
        for (const name of open.values()) if (!notes.has(name)) notes.set(name, { id, type: note.type });
        const symbol = isParagraph(first) ? first.content.find(({ embed: inner, text: label }) => inner?.type === 'noteMark' || (note.mark && label === note.mark))?.props.style : undefined, styles = anchors[note.type];
        if (props.style !== undefined) styles.anchor ??= props.style;
        if (symbol !== undefined) styles.symbol ??= symbol;
        visit(note.content);
      }
    }
  };
  visit(document.body);
  Object.values(document.headers).forEach(visit);
  return {
    document, fromOdf, gapAfterNotes: fromOdf && ![...elements(keptPart(document, 'office:settings'))].some((item) => item.attributes['config:name'] === 'NoGapAfterNoteNumber' && textContent(item) === 'true'), names, frames: framesOf(document), lists: new ListWriter(document, fromOdf), count, notes, noteIds, noteStyles: anchors, bookmarks, answered: new Set(Object.values(document.comments).flatMap(({ parent }) => parent ?? [])), begun: new Set(), sequences: new Set(), variables: new Map(),
    uniqueName: (what, wanted) => {
      let names_ = taken.get(what), name = wanted;
      if (!names_) taken.set(what, (names_ = new Set()));
      for (let i = 2; names_.has(name); i++) name = `${wanted} ${i}`;
      names_.add(name);
      return name;
    },
  };
}

// OpenDocument has no styles of paragraphs with frames.
function framesOf(document: WordDocument): ReadonlyMap<string, FrameProps> {
  const sheet = styleSheet(document);
  return new Map(Object.keys(document.styles).flatMap((id): [string, FrameProps][] => {
    const own = sheet.chain(id).findLast(({ paragraph }) => paragraph?.frame)?.paragraph, frame = own && frameOf(own);
    return frame && !frame.dropCap ? [[id, frame]] : [];
  }));
}

const drawingsOf = (document: WordDocument): Drawing[] =>
  [document.body, ...Object.values(document.headers)].flatMap((text) => [...embedsIn(text)].flatMap(({ embed }) => (embed.type === 'drawing' ? [(embed as InlineDrawing).drawing] : [])));

// ---- what the file says besides ----

// The variables that fields show, and the sequences that number captions. Those of the file it came from are there still.
function declarations(document: WordDocument, { sequences }: SharedOutput): XmlElement[] {
  const kept = keptPart(document, 'office:declarations'), { variables = {} } = document.settings, lists = [...elements(kept)];
  const users = new Set(lists.filter(({ name }) => name === 'text:user-field-decls').flatMap((list) => [...elements(list)].map(({ attributes }) => attributes['text:name'])));
  const own = Object.entries(variables).filter(([name]) => !users.has(name)).map(([name, value]) => xml('text:user-field-decl', { 'office:value-type': 'string', 'office:string-value': value, 'text:name': name }));
  const named = (name: string): XmlElement | undefined => lists.find((list) => list.name === name), fields = named('text:user-field-decls');
  return [
    named('text:variable-decls'),
    sequences.size ? xml('text:sequence-decls', null, [...new Set([...USUAL_SEQUENCES, ...sequences])].map((name) => xml('text:sequence-decl', { 'text:display-outline-level': '0', 'text:name': name }))) : undefined,
    fields || own.length ? xml('text:user-field-decls', null, fields?.children, own) : undefined, named('text:dde-connection-decls'), named('text:alphabetical-index-auto-mark-file'),
  ].filter((element) => element !== undefined);
}
const USUAL_SEQUENCES = ['Illustration', 'Table', 'Text', 'Drawing', 'Figure'];

function lineNumbering(section: SectionProps, settings: WordDocument['settings']): XmlElement {
  const { lineNumbers } = section;
  if (!lineNumbers) return xml('text:linenumbering-configuration', { 'text:number-lines': 'false', 'text:offset': '14.15pt', 'style:num-format': '1', 'text:number-position': 'left', 'text:increment': '5' });
  const { every, restart } = lineNumbers;
  return xml('text:linenumbering-configuration', {
    'text:offset': toLength(besideLines(section, settings)), // LibreOffice shows none without it
    'style:num-format': '1', 'text:number-position': 'left', 'text:increment': every, 'text:restart-on-page': restart === 'page' ? 'true' : undefined, 'text:count-empty-lines': 'true',
  });
}

// ---- settings ----

// The switches that make LibreOffice lay a text out as Word does, which it sets when it reads a file of Word's itself.
const AS_WORD = [
  'AddVerticalFrameOffsets', 'AlignTabStopPosition', 'ApplyParagraphMarkFormatToEmptyLineAtEndOfParagraph', 'ApplyParagraphMarkFormatToNumbering',
  'AutoFirstLineIndentDisregardLineSpace', 'BackgroundParaOverDrawings', 'ClippedPictures', 'CollapseEmptyCellPara', 'ConsiderTextWrapOnObjPos', 'ContinuousEndnotes', 'DisableOffPagePositioning', 'DoNotCaptureDrawObjsOnPage', 'DoNotMirrorRtlDrawObjs', 'DropCapPunctuation', 'EmptyDbFieldHidesPara',
  'FootnoteInColumnToPageEnd', 'FrameAutowidthWithMorePara', 'HeaderSpacingBelowLastPara', 'IgnoreHiddenCharsForLineCalculation', 'IgnoreTabsAndBlanksForLineCalculation', 'InvertBorderSpacing', 'MathBaselineAlignment', 'MinRowHeightInclBorder', 'MsWordCompGridMetrics',
  'MsWordCompTrailingBlanks', 'NoClippingWithWrapPolygon', 'NoGapAfterNoteNumber', 'NoNumberingShowFollowBy', 'PaintHellOverHeaderFooter', 'SurroundTextWrapSmall', 'TabAtLeftIndentForParagraphsInList', 'TabOverSpacing', 'TabOverflow',
  'TableRowKeep', 'TreatSingleColumnBreakAsPageBreak', 'UnbreakableNumberings',
] as const;
const NOT_AS_WORD = [
  'ClipAsCharacterAnchoredWriterFlyFrames', 'DoNotResetParaAttrsForNumFont', 'IgnoreFirstLineIndentInNumbering',
  'OutlineLevelYieldsNumbering', 'SmallCapsPercentage66', 'SubtractFlysAnchoredAtFlys', 'UseFormerObjectPositioning', 'UseFormerTextWrapping', 'UseOldNumbering', 'UseOldPrinterMetrics',
] as const;

// Those that Word has too.
const FLAGS: Readonly<Record<string, string>> = {
  AdjustTableLineHeightsToGridHeight: 'adjustLineHeightInTable', BalanceSpacesAndIdeographicSpaces: 'balanceSingleByteDoubleByteWidth', DoNotJustifyLinesWithManualBreak: 'doNotExpandShiftReturn',
  ForceTopAlignmentInCellWithFloatingAnchor: 'doNotVertAlignCellWithSp', MsWordUlTrailSpace: 'ulTrailSpace',
};

// What a new document of LibreOffice's has of all these. If some are said and others are not, the others are taken to be as
// they were in OpenOffice 1.
const AS_NEW: ReadonlySet<string> = new Set([
  'AdjustTableLineHeightsToGridHeight', 'AlignTabStopPosition', 'AutoFirstLineIndentDisregardLineSpace', 'CollapseEmptyCellPara', 'DropCapPunctuation',
  'FootnoteInColumnToPageEnd', 'IgnoreHiddenCharsForLineCalculation', 'MathBaselineAlignment', 'TabOverflow',
]);

function settingsOf(document: WordDocument, fromOdf: boolean): XmlElement {
  const { settings } = document, kept = keptPart(document, 'office:settings'), recent = Number(settings.compatibility.compatibilityMode ?? 12) >= 15;
  const usual: Record<string, SettingValue> = kept ? {} : fromOdf ? { PrinterIndependentLayout: 'high-resolution', ...Object.fromEntries([...AS_WORD, ...NOT_AS_WORD, ...Object.keys(FLAGS), ...BY_AGE.map(([name]) => name)].map((name) => [name, AS_NEW.has(name)])) }
    : { PrinterIndependentLayout: 'high-resolution', ...Object.fromEntries(AS_WORD.map((name) => [name, true])), ...Object.fromEntries(NOT_AS_WORD.map((name) => [name, false])), ...Object.fromEntries(BY_AGE.map(([name, inRecent]) => [name, recent === inRecent])),
      ...Object.fromEntries(Object.entries(FLAGS).map(([name, flag]) => [name, entryOf(settings.compatibility, flag) === true])) };
  const hidden = settings.hidesChanges ? [configItem('ShowRedlineChanges', false)] : [], view = settings.zoom === undefined ? hidden : [...hidden, xml('config:config-item-map-indexed', { 'config:name': 'Views' }, xml('config:config-item-map-entry', null, configItem('ZoomType', 0), configItem('ZoomFactor', Math.round(settings.zoom * 100))))];
  const { noneAtStart, belowCellText, linesAbove, fullFirstLines, emptySides, noneBelowHeaders, tabsPastMargin, tabsBreakLines, lineAtCellEnd } = settings.olderSpacing ?? {};
  const { noLeading } = settings.compatibility, spacing = {
    AddExternalLeading: noLeading !== true, UnxForceZeroExtLeading: noLeading ? undefined : false, AddParaTableSpacing: settings.compatibility.doNotUseHTMLParagraphAutoSpacing === true, AddParaTableSpacingAtStart: !noneAtStart,
    AddParaSpacingToTableCells: belowCellText !== 'nothing', AddParaLineSpacingToTableCells: belowCellText === undefined, UseFormerLineSpacing: linesAbove === true, PropLineSpacingShrinksFirstLine: !fullFirstLines, InvertBorderSpacing: !emptySides, HeaderSpacingBelowLastPara: !noneBelowHeaders, TabOverflow: !tabsBreakLines, CollapseEmptyCellPara: !lineAtCellEnd, ...(fromOdf && { TabOverMargin: tabsPastMargin === true }),
  };
  return writeSettings({ ...usual, ...spacing, TabsRelativeToIndent: settings.tabsFromIndent === true, ...(settings.shrinkSpaces !== undefined && { JustifyLinesWithShrinking: settings.shrinkSpaces }), ...(settings.gutterAtTop && { GutterAtTop: true }) }, kept, view);
}
// These changed with Word 2013.
const BY_AGE = [['AddFrameOffsets', false], ['HiddenParagraphMarkPerLineProperties', true], ['JustifyLinesWithShrinking', true], ['MsWordCompMinLineHeightByFly', true], ['TabOverMargin', false]] as const;
