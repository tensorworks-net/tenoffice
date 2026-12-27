// What stands beside the text and is anchored in it: notes, comments, headers, and the ranges of bookmarks and the like.
import { entryOf, setEntry } from '../../core/entries.ts';
import { isParagraph, type Embed, type RichText } from '../../core/text/text.ts';
import { readDate } from '../doc/values.ts';
import type { BookmarkEnd, BookmarkStart, Comment, CommentEnd, CommentStart, MoveMarker, Note, NoteSeparator, PageVariants, PermissionEnd, PermissionStart } from '../model.ts';
import { revisionOf } from './character.ts';
import type { Mutable } from './codec.ts';
import { capture, type Destination } from './destination.ts';
import { timeOf } from './header.ts';
import type { Reader } from './reader.ts';
import { body, newStory } from './text.ts';

// ---- notes ----

export function note(reader: Reader): Destination {
  // No note has notes of its own, in Word and in its other files. What a file says as one goes on in the one around it.
  if (reader.inNote) {
    const text = body(reader);
    return { ...text, word: (name, value) => name === 'ftnalt' || name === 'chftn' || text.word!(name, value) };
  }
  // Word has the two the other way round in a file with none of \ftnbj, \ftntj, \fet1 and \fet2 (asked with 18 headers): what ends a section or
  // the document, as the notes of old did, is an endnote now.
  const { story } = reader.group, at = reader.look, { keepsFootnotes = false } = reader.document;
  let type: Note['type'] = keepsFootnotes ? 'footnote' : 'endnote';
  const text = newStory(reader, (content) => {
    const own = story.numbered ? undefined : story.takeMark(at);
    story.numbered = false;
    story.embed({ type, content, ...(own && { mark: own.text }) } as Note, own?.props ?? at);
  }, { note: true });
  return {
    ...text,
    word(name, value) {
      if (name !== 'ftnalt') return text.word!(name, value);
      type = keepsFootnotes ? 'endnote' : 'footnote';
      return true;
    },
  };
}

// What is above the notes, if it is more than the usual line.
export function separator(reader: Reader, type: Note['type'], part: keyof NoteSeparator): Destination {
  return newStory(reader, (content) => {
    const usual = part !== 'notice' && content.blocks.length === 1 && isParagraph(content.blocks[0]) && content.blocks[0].content.length === 1 && content.blocks[0].content[0]!.embed?.type === 'separator';
    if (!usual && !(part === 'notice' && isEmpty(content))) (reader.separators[type] ??= {})[part] = content;
  });
}
const isEmpty = ({ blocks }: RichText): boolean => blocks.every((block) => isParagraph(block) && !block.content.length);

// ---- headers ----

const WHICH: Readonly<Record<string, keyof PageVariants>> = { '': 'default', r: 'default', l: 'even', f: 'first' };

export function header(reader: Reader, name: string): Destination {
  // In a damaged file one can begin before the other ends. Word takes both as one, of the last kind.
  const outer = reader.group.story;
  if (outer.header) {
    outer.header = name;
    // If the two words share one group, it must still close the story and restore the body.
    return reader.group.own ? reader.group.destination : body(reader);
  }
  const destination = newStory(reader, (content) => {
    if (!reader.isBody) return; // a note may talk of sections, but it has none
    const [, kind, side = ''] = /^(header|footer)([lrf]?)$/.exec(story.header!) as unknown as [string, 'header' | 'footer', string];
    const which = entryOf(WHICH, side)!, key = kind === 'header' ? 'headers' : 'footers';
    // One without a side is for all pages. A section may have one twice, of which the last counts.
    const { [which]: before, ...others }: PageVariants = reader[key], { even, ...odd } = others as PageVariants, isForAll = side === '' && reader.document.evenAndOddHeaders && (even === undefined || even === before), rest = isForAll ? odd : others;
    const id = before !== undefined && !Object.values(rest).includes(before) ? before : `${kind}${Object.keys(reader.stories).length + 1}`;
    setEntry(reader.stories, id, content);
    reader[key] = { ...rest, [which]: id, ...(isForAll && { even: id }) };
  });
  const { story } = reader.group;
  if (story !== outer) story.header = name;
  return destination;
}

// ---- comments ----

export interface PendingComment { initials?: string; author?: string; date?: string; utc?: string; reference?: string; parent?: string }

const commentId = (reader: Reader, reference: string): string => {
  let id = reader.commentIds.get(reference);
  if (id === undefined) reader.commentIds.set(reference, (id = String(reader.commentCount++)));
  return id;
};
const named = (done: (name: string) => void, value: number | undefined): Destination => capture((text) => done(value === undefined ? text.trim() : String(value)));

export const commentStart = (reader: Reader, value: number | undefined): Destination => {
  const { story } = reader.group;
  return named((reference) => { story.marker({ type: 'commentStart', id: commentId(reader, reference) } as CommentStart); }, value);
};
export const commentEnd = (reader: Reader, value: number | undefined): Destination => {
  const { story } = reader.group;
  return named((reference) => {
    const id = commentId(reader, reference);
    reader.endedComments.add(id);
    story.marker({ type: 'commentEnd', id } as CommentEnd);
  }, value);
};

export const commentPart = (key: keyof PendingComment) => (reader: Reader, value: number | undefined): Destination => named((text) => {
  if (key === 'date') {
    const date = readDate((Number(text) || 0) >>> 0);
    if (date) reader.comment.date = date;
  } else if (text) reader.comment[key] = text;
}, value);
export const commentTime = (reader: Reader): Destination => timeOf((date) => { if (date) reader.comment.date ??= date; });

export function comment(reader: Reader): Destination {
  const { story } = reader.group, outer = reader.comment;
  reader.comment = {};
  return newStory(reader, (content) => {
    const { initials, author = '', date, reference, parent } = { ...outer, ...reader.comment };
    reader.comment = {};
    const id = reference === undefined ? String(reader.commentCount++) : commentId(reader, reference);
    const made: Mutable<Comment> = { author, ...(initials && { initials }), ...(date && { date }), content };
    if (parent !== undefined) reader.parents.set(id, parent);
    setEntry(reader.comments, id, made);
    reader.commentOrder.push(id);
    // Without a range it is at one point.
    if (!reader.endedComments.has(id)) story.marker({ type: 'commentEnd', id } as CommentEnd);
  }, { note: true });
}

// A parent is given by its number, or by how many comments before this one it is.
export function answers(reader: Reader): void {
  for (const [id, parent] of reader.parents) {
    const by = Number(parent), order = reader.commentOrder;
    const found = by < 0 ? order[order.indexOf(id) + by] : reader.commentIds.get(parent) ?? order[by];
    if (found !== undefined && found !== id && entryOf(reader.comments, found)) setEntry(reader.comments, id, { ...entryOf(reader.comments, id)!, parent: found });
  }
}

// ---- ranges ----

export function bookmarkStart(reader: Reader): Destination {
  const { story } = reader.group;
  let from: number | undefined, to: number | undefined;
  return {
    ...capture((name) => {
      if (!name) return;
      const id = reader.nextMarker();
      reader.openMarks.set(`bookmark ${name}`, id);
      story.marker({ type: 'bookmarkStart', id, name, ...((from !== undefined || to !== undefined) && { columns: [from ?? 0, to ?? from ?? 0] }) } as BookmarkStart);
    }),
    word(name, value) {
      if (name === 'bkmkcolf') from = value;
      else if (name === 'bkmkcoll') to = value;
      else return false;
      return true;
    },
  };
}
export function bookmarkEnd(reader: Reader): Destination {
  const { story } = reader.group;
  return capture((name) => endMark(reader, story, `bookmark ${name}`, (id): BookmarkEnd => ({ type: 'bookmarkEnd', id })));
}
function endMark(reader: Reader, story: Reader['group']['story'], key: string, make: (id: string) => Embed): void {
  const id = reader.openMarks.get(key);
  if (id === undefined) return;
  reader.openMarks.delete(key);
  story.marker(make(id));
}

// {\*\mvfmf move148856603 0100768baa46}: its name, and the author and the time in six bytes.
const MOVES = { mvfmf: 'moveFromStart', mvfml: 'moveFromEnd', mvtof: 'moveToStart', mvtol: 'moveToEnd' } as const;
export function moveMark(reader: Reader, name: string): Destination {
  const type = MOVES[name as keyof typeof MOVES], key = `${type.replace(/Start|End$/, '')} `, { story } = reader.group;
  return capture((text) => {
    const [tag = '', who = ''] = text.trim().split(' ');
    if (type.endsWith('End')) return endMark(reader, story, key + tag, (id): MoveMarker => ({ type, id }));
    const id = reader.nextMarker(), [author, low, high] = (/^[0-9a-f]{12}$/i.test(who) ? who.match(/.{4}/g)! : []).map((word) => parseInt(word.slice(2) + word.slice(0, 2), 16));
    reader.openMarks.set(key + tag, id);
    story.marker({ type, id, name: tag, ...(high !== undefined && { revision: revisionOf(author, high * 0x10000 + low!, reader) }) } as MoveMarker);
  });
}

// Eight bytes: who may, a one, and a number that start and end have in common.
const GROUPS: Readonly<Record<string, string>> = { ffff: 'everyone', fffe: 'administrators', fffd: 'contributors', fffc: 'owners', fffb: 'editors' };
export const groupCode = (group: string): string | undefined => Object.keys(GROUPS).find((code) => entryOf(GROUPS, code) === group);

export function permissionStart(reader: Reader): Destination {
  const { story } = reader.group;
  return capture((text) => {
    const [, low, high, tag] = /^\s*([0-9a-f]{2})([0-9a-f]{2})[0-9a-f]{4}([0-9a-f]{8})/i.exec(text) ?? [];
    if (tag === undefined) return;
    const user = `${high}${low}`.toLowerCase(), group = entryOf(GROUPS, user), editor = reader.users[parseInt(user, 16) - 1], id = reader.nextMarker();
    reader.openMarks.set(`permission ${tag.toLowerCase()}`, id);
    story.marker({ type: 'permissionStart', id, ...(group ? { group } : editor && { editor }) } as PermissionStart);
  });
}
export function permissionEnd(reader: Reader): Destination {
  const { story } = reader.group;
  return capture((text) => endMark(reader, story, `permission ${text.trim().slice(8, 16).toLowerCase()}`, (id): PermissionEnd => ({ type: 'permissionEnd', id })));
}
