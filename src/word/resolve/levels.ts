// The look of the numbers and bullets of lists without the character style that OpenDocument gives them. Files of Word's
// formats have no style there (none of 2,474 of the corpus), and LibreOffice does not follow one in them: a bullet of 9
// points has the size of its paragraph then, and makes the line higher.
import type { List, ListDefinition, ListLevel, WordDocument } from '../model.ts';
import { mergeCharacter } from './merge.ts';
import { styleSheet } from './styles.ts';

const isStyled = (level: ListLevel | undefined): boolean => level?.character?.style !== undefined;
const changesOf = ({ overrides = {} }: List): readonly { readonly level?: ListLevel }[] => Object.values(overrides);

// For the writers of Word's formats: the levels say themselves what their styles say.
export function withPlainLevels(document: WordDocument): WordDocument {
  const { listDefinitions, lists } = document, sheet = styleSheet(document);
  if (!Object.values(listDefinitions).some(({ levels }) => levels.some(isStyled)) && !Object.values(lists).some((list) => changesOf(list).some(({ level }) => isStyled(level)))) return document;
  const plain = (level: ListLevel): ListLevel => {
    const { style, ...own } = level.character ?? {};
    return style === undefined ? level : { ...level, character: mergeCharacter(sheet.character(style), own) };
  };
  return {
    ...document,
    listDefinitions: Object.fromEntries(Object.entries(listDefinitions).map(([id, definition]): [string, ListDefinition] => [id, { ...definition, levels: definition.levels.map(plain) }])),
    lists: Object.fromEntries(Object.entries(lists).map(([id, list]): [string, List] => [id, list.overrides
      ? { ...list, overrides: Object.fromEntries(Object.entries(list.overrides).map(([at, change]) => [at, change.level ? { ...change, level: plain(change.level) } : change])) } : list])),
  };
}
