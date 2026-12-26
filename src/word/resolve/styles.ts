// A document's styles, ready to be looked up: each with all it is based on. Remembered for as long as the document's styles,
// defaults and theme are the same objects, so an edit of the text costs nothing here.
import { entryOf } from '../../core/entries.ts';
import type { CharacterProps, ParagraphProps } from '../../core/text/properties.ts';
import { resolveColor, type ColorContext, type Rgba } from '../../core/color.ts';
import { isEmpty } from '../../core/text/text.ts';
import type { List, ListDefinition, ListLevel, Settings, Style, StyleCondition, TableCondition, WordDocument } from '../model.ts';
import { mergeCell, mergeCharacter, mergeParagraph, mergeRow, mergeTable, NONE } from './merge.ts';

// Whether a document follows the rules of a Word before 2013: they all say whose, and those that do not are Word 2007's.
export const isOlder = ({ compatibility }: Settings): boolean => Number(compatibility.compatibilityMode ?? 12) < 15;

// Whether a setting for compatibility is on. Word's newer ones are text, the older ones flags.
export const isOn = (setting: string | boolean | undefined): boolean => setting === true || setting === '1' || setting === 'true';

export interface StyleSheet {
  readonly document: WordDocument;         // of which only what is not text is used
  readonly colors: ColorContext;
  readonly page: Rgba | undefined;         // the color that all pages have, if it is shown
  readonly paragraphStyle: string | undefined;                 // the default one, 'Normal'
  readonly tableStyle: string | undefined;
  // The style and those it is based on, the most basic first.
  chain(id: string | undefined): readonly Style[];
  // What a character style says, with all it is based on.
  character(id: string): CharacterProps;
  table(id: string | undefined): TableStyle | undefined;
  level(list: ParagraphProps['list'] | undefined): ListLevel | undefined;
  readonly memo: Map<string, unknown>;     // of the other files of this directory
}

export interface TableStyle extends StyleCondition {
  readonly conditions: Readonly<Partial<Record<TableCondition, StyleCondition>>>;
}

const sheets = new WeakMap<WordDocument['styles'], StyleSheet>();
const DEEPEST = 100;                       // styles based on each other. Word itself allows some ten
const PARTS = ['defaults', 'theme', 'lists', 'listDefinitions', 'settings', 'fonts', 'background'] as const;

export function styleSheet(document: WordDocument): StyleSheet {
  const known = sheets.get(document.styles);
  if (known && (known.document === document || PARTS.every((part) => known.document[part] === document[part]))) return known;
  const sheet = makeSheet(document);
  sheets.set(document.styles, sheet);
  return sheet;
}

function makeSheet(document: WordDocument): StyleSheet {
  const { styles, theme, settings, background } = document, colors: ColorContext = { theme: theme.colors, ...(settings.colorMap && { map: settings.colorMap }) };
  const defaultOf = (type: Style['type']): string | undefined => Object.keys(styles).findLast((id) => entryOf(styles, id)!.type === type && entryOf(styles, id)!.default);
  const chains = new Map<string, readonly Style[]>(), characters = new Map<string, CharacterProps>(), tables = new Map<string, TableStyle>();
  const levels = new Map<string, ListLevel | undefined>();

  const chain = (id: string | undefined): readonly Style[] => {
    if (id === undefined) return [];
    let found = chains.get(id);
    if (!found) {
      const list: Style[] = [], seen = new Set<string>(), type = entryOf(styles, id)?.type;
      for (let next: string | undefined = id; next !== undefined && !seen.has(next) && list.length < DEEPEST; next = entryOf(styles, next)?.basedOn) {
        seen.add(next);
        const style = entryOf(styles, next);
        if (!style || style.type !== type) break;
        list.unshift(style);
      }
      chains.set(id, (found = list));
    }
    return found;
  };

  return {
    document,
    colors, page: settings.showBackground && background && !('auto' in background) ? resolveColor(background, colors) : undefined,
    paragraphStyle: defaultOf('paragraph'),
    tableStyle: defaultOf('table'),
    chain,
    character(id) {
      let props = characters.get(id);
      if (!props) characters.set(id, (props = withoutHighlight(chain(id).reduce((below, { character }) => mergeCharacter(below, character), NONE as CharacterProps))));
      return props;
    },
    table(id) {
      if (id === undefined || !chain(id).length) return undefined;
      let style = tables.get(id);
      if (!style) tables.set(id, (style = chain(id).reduce(mergeTableStyle, { conditions: {} } as TableStyle)));
      return style;
    },
    level(list) {
      if (!list?.id) return undefined;
      const key = `${list.id} ${list.level}`;
      if (!levels.has(key)) levels.set(key, findLevel(document, list.id, list.level));
      return levels.get(key);
    },
    memo: new Map(),
  };
}

// Word takes no highlighting from a character style, though it does from one for paragraphs.
function withoutHighlight(props: CharacterProps): CharacterProps {
  if (!props.highlight) return props;
  const { highlight: _, ...others } = props;
  return others;
}

const mergeCondition = (below: StyleCondition, above: StyleCondition): StyleCondition => ({
  paragraph: mergeParagraph(below.paragraph ?? NONE, above.paragraph),
  character: mergeCharacter(below.character ?? NONE, above.character),
  table: mergeTable(below.table ?? NONE, above.table),
  row: mergeRow(below.row ?? NONE, above.row),
  cell: mergeCell(below.cell ?? NONE, above.cell),
});

function mergeTableStyle(below: TableStyle, style: Style): TableStyle {
  const conditions = { ...below.conditions };
  for (const name in style.conditions) {
    const key = name as TableCondition, above = style.conditions[key]!;
    conditions[key] = conditions[key] ? mergeCondition(conditions[key], above) : above;
  }
  return { ...mergeCondition(below, style), conditions };
}

// ---- lists ----

// The definition a list goes by. One may leave it to a list style, which has the list with the definition.
export function definitionOf(document: WordDocument, id: string): ListDefinition | undefined {
  const { lists, listDefinitions, styles } = document;
  if (!entryOf(lists, id)) return entryOf(STANDING_LISTS, id) ?? (isEmpty(lists) ? PLAIN_LIST : undefined);
  const seen = new Set<string>();
  for (let list: List | undefined = entryOf(lists, id); list && !seen.has(list.definition); ) {
    seen.add(list.definition);
    const definition: ListDefinition | undefined = entryOf(listDefinitions, list.definition);
    if (!definition?.numberingStyle || definition.levels.length) return definition;
    const linked: string | undefined = entryOf(styles, definition.numberingStyle)?.paragraph?.list?.id;
    const own = Object.values(listDefinitions).find((other) => other.styleLink === definition.numberingStyle);
    if (own?.levels.length) return own;
    if (linked === undefined) return definition;
    list = entryOf(lists, linked);
  }
  return undefined;
}

// Where the list starts anew when it is first met, if it does.
export const ownStart = ({ lists }: WordDocument, id: string, level: number): number | undefined =>
  (isEmpty(lists) && !entryOf(STANDING_LISTS, id) ? 1 : entryOf(lists, id)?.overrides?.[level]?.start);

// In a document that defines no lists at all, all that it asks for are this one.
const PLAIN_LIST: ListDefinition = {
  levels: Array.from({ length: 9 }, (_, level) => ({
    start: 1, format: 'decimal', text: `%${level + 1}.`, paragraph: { indentStart: 36 * (level + 1), indentFirst: -36, tabs: [{ at: 36 * (level + 1) }] },
  })),
};

// A level as a list has it. An override replaces it whole, but for where to start and restart: Word keeps to the definition's
// ([MS-OI29500] 2.1.282, 2.1.292).
function findLevel(document: WordDocument, id: string, index: number): ListLevel | undefined {
  const level = definitionOf(document, id)?.levels[index], own = entryOf(document.lists, id)?.overrides?.[index]?.level;
  if (!own) return level;
  const { start: _start, restart: _restart, ...rest } = own;
  return { ...rest, ...(level?.start !== undefined && { start: level.start }), ...(level?.restart !== undefined && { restart: level.restart }) };
}

// The lists that fields count in without there being any in the document (§17.16.5.33), by their names.
const FORMATS: Readonly<Record<string, string>> = { 1: 'decimal', a: 'lowerLetter', i: 'lowerRoman', A: 'upperLetter', I: 'upperRoman' };
const standing = (labels: string): ListDefinition => ({
  levels: labels.split(' ').map((label, level) => ({ start: 1, format: entryOf(FORMATS, label.replace(/\W/g, ''))!, text: label.replace(/\w/, `%${level + 1}`) })),
});
export const STANDING_LISTS: Readonly<Partial<Record<string, ListDefinition>>> = {
  NumberDefault: standing('1) a) i) (1) (a) (i) 1. a. i.'),
  OutlineDefault: standing('I. A. 1. a) (1) (a) (i) (a) (i)'),
  LegalDefault: { levels: Array.from({ length: 9 }, (_, level) => ({ start: 1, format: 'decimal', text: Array.from({ length: level + 1 }, (_, i) => `%${i + 1}.`).join('') })) },
};
