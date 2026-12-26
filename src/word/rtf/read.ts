// Reads a file of Rich Text Format. The first pass (reader.ts) goes through its tokens and puts the texts together with all
// that the file says about each paragraph and run; the second (settle.ts) turns that into differences from styles.
import { DocumentError, type ReadOptions } from '../../core/document/document.ts';
import { OFFICE_THEME } from '../../core/drawing/office-theme.ts';
import { languageTag } from '../../core/text/languages.ts';
import type { CharacterProps, ParagraphProps } from '../../core/text/properties.ts';
import { isParagraph, type RichText } from '../../core/text/text.ts';
import type { List, ListDefinition, ListLevel, NoteSeparators, SectionProps, WordDocument } from '../model.ts';
import { gatherNotes } from '../sections.ts';
import { characterDefaults, complete, completeParagraph, paragraphDefaults, PARD, PLAIN } from './absolute.ts';
import { buildStyles } from './build-styles.ts';
import { characterOf } from './character.ts';
import { buildLists } from './lists.ts';
import { answers } from './notes.ts';
import { withNumbers } from './page-number.ts';
import { paragraphOf } from './paragraph.ts';
import { Reader } from './reader.ts';
import { isEastAsian, settingsOf } from './settings.ts';
import { Settler } from './settle.ts';
import { textFlows } from './shapes.ts';
import { Story } from './story.ts';
import { body, takeSection } from './text.ts';
import { dataAfter, readThemeFiles } from './theme.ts';
import { enter } from './words.ts';

const START = /^[\s\0\ufeff]*\{\s*\\rtf/;

export const read = (data: Uint8Array, options: ReadOptions = {}): WordDocument => readFile(data, options, false);

// What another program has put on the clipboard. If it ends within a paragraph, its last one is `open`.
export const readFragment = (data: Uint8Array, options: ReadOptions = {}): WordDocument => readFile(data, options, true);

function readFile(data: Uint8Array, options: ReadOptions, isFragment: boolean): WordDocument {
  const begin = new TextDecoder('latin1').decode(data.subarray(0, 1024)).replace(/^ï»¿/, '');
  if (!START.test(begin)) throw new DocumentError('damaged', 'This is no Rich Text Format');

  const reader = new Reader(data, options, undefined as never, body, enter), story = new Story(reader);
  reader.group.story = story;
  readTheme(reader, data);
  reader.run();
  const { document } = reader, end = reader.last ?? reader.group;
  const { content, section } = lastSection(story.finish(end.paragraph, end.character, isFragment), takeSection(reader, end.section));
  answers(reader);
  buildLists(reader);

  // What a paragraph and its text look like that say nothing of themselves.
  const language = document.defaultLanguage && languageTag(document.defaultLanguage), eastAsian = document.defaultEastAsian && languageTag(document.defaultEastAsian);
  const font = document.defaultFont === undefined ? undefined : reader.font(document.defaultFont), name = font?.role ?? font?.name;
  const plain: CharacterProps = { ...PLAIN, ...(name && { font: { latin: name, other: name } }), ...(language && { language }), ...(eastAsian && { languageEastAsian: eastAsian }) };
  const pard: ParagraphProps = { ...PARD, widowControl: document.widowControl ?? false, ...(!reader.usesSpacing ? {} : { autoSpaceLatin: false, autoSpaceNumbers: false, adjustRightIndent: false }) };
  const { defaultCharacter, defaultParagraph } = reader;
  const base = defaultCharacter ? complete(characterOf(defaultCharacter, reader), plain) : plain, baseParagraph = defaultParagraph ? completeParagraph(paragraphOf(defaultParagraph, reader), pard) : pard;

  const styles = buildStyles(reader, { character: plain, paragraph: pard }, { character: base, paragraph: baseParagraph }), { lists, listDefinitions } = reader;
  const { background, properties, custom, variables, fontInfo, pictures } = reader;
  // The font for East Asian text that all styles begin with. It is said only if it is one made for that: the width of blanks hangs on it, too.
  const styleFont = document.styleFont === undefined ? undefined : reader.font(document.styleFont), character = characterDefaults(base);
  if (styleFont && isEastAsian(styleFont)) character.font = { eastAsian: styleFont.role ?? styleFont.name, ...character.font };
  const bare: WordDocument = {
    kind: 'word', body: { blocks: [] }, section, headers: {}, styles, defaults: { character, paragraph: paragraphDefaults(baseParagraph) },
    listDefinitions: withStyles(listDefinitions, styles), lists: tidyLists(lists), comments: {},
    settings: { ...settingsOf(document, styleFont), ...(Object.keys(variables).length && { variables }) }, theme: reader.theme ?? OFFICE_THEME,
    ...(Object.keys(fontInfo).length && { fonts: fontInfo }), ...(background?.color && { background: background.color }), ...(background?.fill && { backgroundFill: background.fill }),
    media: pictures.media, properties: { ...properties, ...(Object.keys(custom).length && { custom }) },
  };

  const settler = new Settler(bare, reader, plain, pard, textFlows(reader.chains)), settle = (text: RichText): RichText => settler.text(text);
  const each = <T extends object>(texts: Readonly<Record<string, T>>, change: (value: T) => T): Record<string, T> => Object.fromEntries(Object.entries(texts).map(([id, value]) => [id, change(value)]));
  const separators = each(reader.separators, (parts) => each(parts, settle)) as NoteSeparators;
  return gatherNotes({
    ...bare, body: settle(content), headers: withNumbers(each(reader.stories, settle), reader.numbered), comments: each(reader.comments, (comment) => ({ ...comment, content: settle(comment.content) })),
    ...(Object.keys(separators).length && { noteSeparators: separators }),
  });
}

// A file may end with \\sect. There is no other section after it then, as in Word: the one that it ends is the document's own.
function lastSection(content: RichText, section: SectionProps): { readonly content: RichText; readonly section: SectionProps } {
  const last = content.blocks.at(-1);
  if (!last || !isParagraph(last) || !last.props.section) return { content, section };
  const { section: own, ...props } = last.props;
  return { content: { ...content, blocks: content.blocks.with(-1, { ...last, props }) }, section: own as SectionProps };
}

// The theme comes last in a file, though the tables at its start refer to it.
function readTheme(reader: Reader, file: Uint8Array): void {
  const { theme, colorMap } = readThemeFiles(dataAfter(file, 'themedata'), dataAfter(file, 'colorschememapping'), (medium) => reader.pictures.put(medium), (message) => reader.warn(message));
  if (colorMap) reader.document.colorMap = colorMap;
  if (theme) reader.theme = theme;
}

// Definitions name the style that they are for, and tables have the names of styles, not their ids.
function withStyles(definitions: Readonly<Record<string, ListDefinition>>, styles: WordDocument['styles']): Record<string, ListDefinition> {
  const byName = new Map(Object.entries(styles).filter(([, { type }]) => type === 'list').map(([id, { name }]) => [name, id]));
  return Object.fromEntries(Object.entries(definitions).map(([id, definition]) => {
    const { styleLink, numberingStyle, levels, ...rest } = definition, own = styleLink === undefined ? undefined : byName.get(styleLink) ?? styleLink, other = numberingStyle === undefined ? undefined : byName.get(numberingStyle) ?? numberingStyle;
    return [id, { ...rest, levels: levels.map(tidyLevel), ...(own !== undefined && { styleLink: own }), ...(other !== undefined && { numberingStyle: other }) }];
  }));
}
function tidyLists(lists: Readonly<Record<string, List>>): Record<string, List> {
  const tidy = (overrides: NonNullable<List['overrides']>): List['overrides'] =>
    Object.fromEntries(Object.entries(overrides).map(([number, { level, ...own }]) => [number, { ...own, ...(level && { level: tidyLevel(level) }) }]));
  return Object.fromEntries(Object.entries(lists).map(([id, { overrides, ...list }]) => [id, { ...list, ...(overrides && { overrides: tidy(overrides) }) }]));
}
// What every level says though it says nothing.
function tidyLevel({ character, ...level }: ListLevel): ListLevel {
  const { rtl, complex, ...rest } = character ?? {}, own = { ...rest, ...(rtl && { rtl }), ...(complex && { complex }) };
  return { ...level, ...(Object.keys(own).length && { character: own }) };
}
