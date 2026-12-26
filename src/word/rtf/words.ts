// The control words that say what a group is for. What is not here and has \* before it is passed over with all that is in
// it, as the specification wants it.
import { entryOf } from '../../core/entries.ts';
import { capture, captureData, type Destination } from './destination.ts';
import { contentsEntry, fieldCode, fieldData, fieldGroup, fieldResult, formField, indexEntry } from './fields.ts';
import { authorTable, colorTable, fontTable, info, userProperties, variable } from './header.ts';
import { listEntry, overrideEntry } from './lists.ts';
import { math, mathParagraph, mathSettings } from './math.ts';
import {
  bookmarkEnd, bookmarkStart, comment, commentEnd, commentPart, commentStart, commentTime, header, moveMark, note, permissionEnd, permissionStart, separator,
} from './notes.ts';
import { oldNumber } from './old-lists.ts';
import { objectGroup, picture } from './pictures.ts';
import { readHash } from './protection.ts';
import type { Reader } from './reader.ts';
import { background, drawingObject, shapeGroup } from './shapes.ts';
import { styleTable } from './styles.ts';
import { ACTIONS, body, newStory, property } from './text.ts';
import { NEW_ROW, type RawRow } from './table-props.ts';

type Enter = (reader: Reader, value: number | undefined, name: string) => Destination | null; // null: nothing in it is wanted
const SKIP: Enter = () => null;
const each = (words: string, enter: Enter): Record<string, Enter> => Object.fromEntries(words.split(' ').map((word) => [word, enter]));

// The same as what is around the group.
const through = (reader: Reader): Destination => {
  const { close: _, open: _open, ...rest } = reader.group.destination;
  return rest;
};

// Formatting as it was before a change that is tracked: what is now, but for what is said here.
const oldProperties = (reader: Reader, kind: 'character' | 'paragraph'): Destination => ({
  word: (name, value) => (Object.hasOwn(ACTIONS, name) ? (entryOf(ACTIONS, name)!(reader, value), true) : property(reader, name, value)),
  close(group) {
    if (kind === 'character') {
      const { before: _, changedBy: _1, changedAt: _2, ...before } = group.character;
      reader.editCharacter().before = before;
    } else {
      const { was: _, changedBy: _1, changedAt: _2, ...was } = group.paragraph;
      reader.editParagraph().was = was;
    }
  },
});

export const DESTINATIONS: Readonly<Record<string, Enter>> = {
  // At the start.
  fonttbl: fontTable,
  colortbl: (reader) => colorTable(reader),
  stylesheet: (reader) => styleTable(reader, reader.rawStyles, property),
  // Lists are read where they are: a damaged file may have them outside of their table.
  ...each('listtable listoverridetable', () => ({ word: () => false })), list: (reader) => listEntry(reader, property), listoverride: (reader) => overrideEntry(reader, property),
  listpicture: (reader) => ({ word: (word) => word === 'shppict', open: () => { reader.takePicture = (media, pictureSize) => { reader.listPictures.push({ picture: media, pictureSize }); }; return undefined; }, close: () => { reader.takePicture = undefined; } }),
  revtbl: authorTable,
  protusertbl: (reader) => ({ word: () => false, open: () => capture((name) => { reader.users.push(name); }) }),
  info: (reader) => info(reader, reader.properties),
  userprops: (reader) => userProperties(reader, reader.custom),
  template: (reader) => capture((template) => { if (template) reader.properties.template = template; }),
  docvar: (reader) => variable(reader, reader.variables),
  defchp: (reader) => { reader.setCharacter({}); return { word: (name, value) => property(reader, name, value), close: ({ character }) => { reader.defaultCharacter = character; } }; },
  defpap: (reader) => { reader.setParagraph({}); return { word: (name, value) => property(reader, name, value), close: ({ paragraph }) => { reader.defaultParagraph = paragraph; } }; },
  mmathPr: mathSettings,
  passwordhash: (reader) => captureData((data) => { const password = readHash(data); if (password) reader.document.password = password; }),
  background,
  fchars: (reader) => capture((text) => { reader.document.lineBreakRules = { ...reader.document.lineBreakRules, notAtStart: text }; }, () => reader.codepage),
  lchars: (reader) => capture((text) => { reader.document.lineBreakRules = { ...reader.document.lineBreakRules, notAtEnd: text }; }, () => reader.codepage),

  // Beside the text.
  ...each('header headerl headerr headerf footer footerl footerr footerf', (reader, _, name) => header(reader, name)),
  footnote: note,
  ftnsep: (reader) => separator(reader, 'footnote', 'first'), ftnsepc: (reader) => separator(reader, 'footnote', 'continued'), ftncn: (reader) => separator(reader, 'footnote', 'notice'),
  aftnsep: (reader) => separator(reader, 'endnote', 'first'), aftnsepc: (reader) => separator(reader, 'endnote', 'continued'), aftncn: (reader) => separator(reader, 'endnote', 'notice'),
  annotation: comment, atrfstart: commentStart, atrfend: commentEnd,
  atnid: commentPart('initials'), atnauthor: commentPart('author'), atndate: commentPart('date'), atnref: commentPart('reference'), atnparent: commentPart('parent'), atntime: commentTime,
  atnicn: SKIP,

  // In it.
  bkmkstart: bookmarkStart, bkmkend: bookmarkEnd,
  ...each('mvfmf mvfml mvtof mvtol', (reader, _, name) => moveMark(reader, name)),
  protstart: permissionStart, protend: permissionEnd,
  field: fieldGroup, fldinst: fieldCode, fldrslt: fieldResult, datafield: fieldData, formfield: formField,
  xe: indexEntry, tc: (reader) => contentsEntry(reader, true), tcn: (reader) => contentsEntry(reader, false),
  pn: (reader) => oldNumber(reader, (number) => { reader.editParagraph().numbering = number; }, property),
  pnseclvl: (reader, value) => oldNumber(reader, (number) => { if (number && value) reader.oldLists.outline.set(value, number); }, property),
  ...each('listtext pntext', (reader) => newStory(reader, ({ blocks }) => { reader.number = blocks.flatMap((block) => (block.type === 'paragraph' ? (block as { readonly content: Reader['number'] & {} }).content : [])); }, { piece: true })),
  pict: picture,
  shppict: through,
  object: objectGroup,
  shp: (reader) => shapeGroup(reader, false), shpgrp: (reader) => shapeGroup(reader, true),
  do: drawingObject,
  mmath: through, moMath: (reader) => math(reader, property), moMathPara: mathParagraph,
  oldcprops: (reader) => oldProperties(reader, 'character'), oldpprops: (reader) => oldProperties(reader, 'paragraph'),
  oldsprops: (reader) => {
    reader.newSection();
    return {
      word: (name, value) => property(reader, name, value),
      close({ section: { changedBy: _, changedAt: _1, ...was } }) { reader.editSection().was = { ...reader.document.page, ...was }; },
    };
  },
  // A row in a cell says at its end what it is like.
  nesttableprops: (reader) => rowApart(reader, () => {}),
  oldtprops: (reader) => rowApart(reader, (was) => { reader.row = { ...reader.row, was }; }),
  // The same twice, for readers that know Unicode and those that do not.
  upr: (reader) => {
    const outer = through(reader);
    let count = 0;
    return {
      word: (name) => {
        if (name === 'ud') reader.enter(outer);
        return name === 'ud';
      },
      open: () => {
        if (!count++) reader.scanner.skipGroup();
        return undefined;
      },
    };
  },

  // What nothing is made of, or what was found beforehand: theme.ts.
  ...each('themedata colorschememapping nonshppict nonesttables comment shprslt mmathPict generator filetbl rsidtbl latentstyles datastore password xmlnstbl wgrffmtfilter pgptbl '
    + 'pgdsctbl private operator1 ebcstart ebcend nextfile objalias objsect objtime objname oleclsid xmlopen xmlclose falt gridtbl keycode', SKIP),
};

function rowApart(reader: Reader, done: (row: RawRow) => void): Destination {
  const { row, cell, nested } = reader;
  [reader.row, reader.cell, reader.nested] = [{ ...NEW_ROW, cells: [] }, {}, true];
  return {
    ...body(reader),
    close() {
      const inside = reader.row;
      Object.assign(reader, { row, cell, nested });
      done(inside);
    },
  };
}

export function enter(reader: Reader, name: string, value: number | undefined): Destination | null | undefined {
  const found = entryOf(DESTINATIONS, name);
  // Words of one table that mean something else in another: a table of fonts has names for fonts that are not there.
  if (!found || reader.isOutermost || (name === 'falt' && reader.group.destination.codepage)) return undefined;
  return found(reader, value, name);
}
