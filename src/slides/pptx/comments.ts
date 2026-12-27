// Comments, of both of PowerPoint's kinds: p:cmLst, whose authors are numbered (§19.4), and p188:cmLst, in use since
// 2021, whose threads hang on "monikers", paths to a shape or a stretch of its text.
import type { CommentAuthor, Presentation, SlideComment } from '../model.ts';
import { equal } from '../../core/equal.ts';
import type { Drawing } from '../../core/drawing/model.ts';
import { readText, writeText } from '../../core/drawing/ooxml/text.ts';
import type { ReadContext, WriteContext } from '../../core/drawing/ooxml/context.ts';
import { child, elements, isElement, textContent, xml, type XmlElement } from '../../core/package/xml.ts';
import { plainText, richText } from '../../core/text/text.ts';
import { attributeNames, integer, length, readAttributes, text, writeAttributes, type AttributeTable } from './attributes.ts';
import { extension, keepLeftover, merge, writeExtensions } from './extra.ts';
import { distinctGuids, distinctNumbers } from './ids.ts';

const PRESENCE = '{19B8F6BF-5375-455C-9EA6-DF929625EA0E}', THREAD = '{C676402C-5697-4E1C-873F-D02D1690AC5C}';
const NO_ID = '{00000000-0000-0000-0000-000000000000}';

export const isNumbered = (author: string): boolean => /^\d+$/.test(author);

type Authors = Readonly<Record<string, CommentAuthor>>;

// PowerPoint insists on a date *and* time, even for replies. Only the older kind can leave the date out altogether.
function timeOf(date: string | undefined): string | undefined {
  if (!date || !Number.isFinite(Date.parse(date))) return undefined;
  if (!/^\d{4}-\d\d-\d\d(?:T\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)?)?$/.test(date)) return undefined;
  // Date.parse accepts February 30 by rolling over into March.
  const day = date.slice(0, 10);
  if (day.startsWith('0000') || new Date(day).toISOString().slice(0, 10) !== day) return undefined;
  return day === date ? `${date}T00:00:00Z` : date;
}

// The same author number goes in the list of authors, the comments and the references to parents. Comment numbers
// count separately for each author. Present-day comments have GUIDs instead, irrespective of their author.
export function forComments({ slides, commentAuthors }: Presentation, warn: (message: string) => void): {
  authors: Authors; onSlide: (list: readonly SlideComment[]) => SlideComment[];
} {
  const comments = slides.flatMap(({ comments = [] }) => comments);
  const byId = { ...Object.fromEntries(comments.map(({ author }) => [author, { name: 'Author' }])), ...commentAuthors };
  const number = distinctNumbers(Object.keys(byId)), authorGuid = distinctGuids(), commentGuid = distinctGuids();
  const ids = new Map(Object.keys(byId).map((id) => [id, isNumbered(id) ? number(id) : authorGuid(id)]));
  const authors = Object.fromEntries(Object.entries(byId).map(([id, author]) => [ids.get(id)!, author]));
  const counted = Map.groupBy(comments.filter(({ author }) => isNumbered(author)), ({ author }) => author);
  const indices = new Map([...counted].map(([id, list]) => [id, distinctNumbers(list.map((comment) => String(numberOf(comment))))]));
  const onSlide = (list: readonly SlideComment[]): SlideComment[] => {
    const parents = new Map<string, string>();
    const written = list.map((comment) => {
      const author = ids.get(comment.author)!, index = indices.get(comment.author);
      const id = index ? `${author}.${index(String(numberOf(comment)))}` : commentGuid(comment.id);
      if (!parents.has(comment.id)) parents.set(comment.id, id);
      const { date, ...rest } = comment;
      const time = timeOf(date);
      if (!time && (!index || date)) warn(index ? 'An invalid comment date is omitted' : 'A modern comment without a valid timestamp is dated 1970-01-01');
      return { ...rest, id, author, ...(time ? { date: time } : !index && { date: '1970-01-01T00:00:00Z' }) };
    });
    return threadsOf(written, parents, warn);
  };
  return { authors, onSlide };
}

// A reply must be directly on its thread. Keep every message even for imported chains and cycles, and remember
// the head once found so a long chain is visited only once.
function threadsOf(comments: SlideComment[], ids: Map<string, string>, warn: (message: string) => void): SlideComment[] {
  const byId = new Map(comments.map((comment) => [comment.id, comment])), heads = new Map<string, string>();
  return comments.map((comment) => {
    if (comment.parent === undefined) return comment;
    let thread = comment;
    const path = new Set<string>();
    while (thread.parent !== undefined && !heads.has(thread.id) && !path.has(thread.id)) {
      path.add(thread.id);
      const parent = byId.get(ids.get(thread.parent) ?? '');
      if (!parent || isNumbered(parent.author) !== isNumbered(thread.author)) break;
      thread = parent;
    }
    const head = heads.get(thread.id) ?? thread.id;
    for (const id of path) heads.set(id, head);
    const { parent, ...rest } = comment;
    if (head === comment.id) {
      warn('A reply without a usable parent becomes a separate comment');
      return rest;
    }
    if (head !== ids.get(parent)) warn('Nested replies are attached to the original comment');
    return { ...rest, parent: head };
  });
}

const AUTHOR: AttributeTable<CommentAuthor> = { name: ['name', text], initials: ['initials', text] };
const NUMBERED_AUTHOR: AttributeTable<CommentAuthor> = { ...AUTHOR, color: ['clrIdx', integer] };
const PRESENT: AttributeTable<CommentAuthor> = { user: ['userId', text], provider: ['providerId', text] };

// p:cmAuthorLst or p188:authorLst
export function readAuthors(list: XmlElement): Record<string, CommentAuthor> {
  return Object.fromEntries([...elements(list)].map((author) => {
    const presence = child(extension(author, PRESENCE), 'p15:presenceInfo') ?? author;
    return [author.attributes['id'] ?? '0', { name: '', ...readAttributes(author.attributes, NUMBERED_AUTHOR), ...readAttributes(presence.attributes, PRESENT) }];
  }));
}

// The numbered ones, each with the number of its last comment.
export function writeNumberedAuthors(authors: Authors, comments: readonly SlideComment[]): XmlElement {
  const last = new Map<string, number>();
  for (const comment of comments) last.set(comment.author, Math.max(last.get(comment.author) ?? 0, numberOf(comment)));
  return xml('p:cmAuthorLst', null, Object.entries(authors).filter(([id]) => isNumbered(id)).map(([id, author], i) => xml('p:cmAuthor', {
    id, name: author.name, initials: author.initials ?? '', lastIdx: last.get(id) ?? 0,
    clrIdx: author.color ?? i,
  }, (author.user || author.provider) && writeExtensions({ [PRESENCE]: xml('p15:presenceInfo', { userId: author.user ?? 'None', providerId: author.provider ?? 'None' }) }))));
}

export const writeAuthors = (authors: Authors): XmlElement =>
  xml('p188:authorLst', null, Object.entries(authors).filter(([id]) => !isNumbered(id)).map(([id, author]) => xml('p188:author', {
    id, ...writeAttributes({ initials: '', ...author }, AUTHOR), userId: author.user ?? author.name, providerId: author.provider ?? 'None',
  })));

// ---- the older kind ----

const numberOf = (comment: SlideComment): number => Number(/\.(\d+)$/.exec(comment.id)?.[1] ?? 0);

export function readNumberedComments(list: XmlElement, context: ReadContext): SlideComment[] {
  return [...elements(list, 'p:cm')].map((comment): SlideComment => {
    const { authorId = '0', idx = '0', dt } = comment.attributes, at = child(comment, 'p:pos')?.attributes;
    const parent = child(extension(comment, THREAD), 'p15:threadingInfo', 'p15:parentCm')?.attributes;
    return {
      id: `${authorId}.${idx}`, author: authorId,
      ...(dt && { date: dt }),
      ...(at && { x: Number(at['x'] ?? 0) / 8, y: Number(at['y'] ?? 0) / 8 }), // counted in eighths of a point
      text: richText(textContent(child(comment, 'p:text'))),
      ...(parent && { parent: `${parent['authorId'] ?? 0}.${parent['idx'] ?? 0}` }),
      ...keepLeftover(comment, { attributes: ['authorId', 'idx', 'dt'], children: { 'p:pos': true, 'p:text': true, 'p:extLst': { extensions: [THREAD] } } }, context),
    };
  });
}

export function writeNumberedComments(comments: readonly SlideComment[], context: WriteContext): XmlElement {
  // PowerPoint detaches a reply if it has not read its parent yet.
  const byId = new Map(comments.map((comment) => [comment.id, comment])), ordered = new Set<SlideComment>();
  for (const comment of comments) {
    const parent = comment.parent && byId.get(comment.parent);
    if (parent) ordered.add(parent);
    ordered.add(comment);
  }
  return xml('p:cmLst', null, [...ordered].map((comment) => {
    const [, parentAuthor, parent] = /^(\d+)\.(\d+)$/.exec(comment.parent ?? '') ?? [];
    return merge(xml('p:cm', { authorId: comment.author, dt: comment.date, idx: numberOf(comment) },
      xml('p:pos', { x: Math.round((comment.x ?? 0) * 8), y: Math.round((comment.y ?? 0) * 8) }),
      xml('p:text', null, plainText(comment.text)),
      parent && writeExtensions({ [THREAD]: xml('p15:threadingInfo', { timeZoneBias: 0 }, xml('p15:parentCm', { authorId: parentAuthor, idx: parent })) })), comment.extra, context);
  }));
}

// ---- the present kind ----

const COMMENT: AttributeTable<SlideComment> = { id: ['id', text], author: ['authorId', text], date: ['created', text] };
const POSITION: AttributeTable<SlideComment> = { x: ['x', length], y: ['y', length] };

export function readComments(list: XmlElement, context: ReadContext): SlideComment[] {
  return [...elements(list, 'p188:cm')].flatMap((element) => {
    const thread = readComment(element, context);
    return [thread, ...[...elements(child(element, 'p188:replyLst'), 'p188:reply')].map((reply) => ({ ...readComment(reply, context), parent: thread.id }))];
  });
}

function readComment(element: XmlElement, context: ReadContext): SlideComment {
  const body = child(element, 'p188:txBody'), resolved = element.attributes['status'] === 'resolved';
  return {
    id: '', author: '', ...readAttributes(element.attributes, COMMENT), ...readAttributes(child(element, 'p188:pos')?.attributes, POSITION),
    text: body ? readText(body, context).text : richText(),
    ...(resolved && { resolved }),
    ...readMoniker(monikerOf(element), context),
    // With its moniker, which says more than the model and is good for as long as the comment stays where it is
    ...keepLeftover(element, {
      attributes: [...attributeNames(COMMENT), ...(resolved ? ['status'] : [])], children: { 'p188:pos': true, 'p188:txBody': true, 'p188:replyLst': true },
    }, context),
  };
}

const monikerOf = (comment: XmlElement): XmlElement | undefined => [...elements(comment)].find(({ name }) => /^(ac|pc|oac):\w+MkLst$/.test(name));

function readMoniker(moniker: XmlElement | undefined, context?: ReadContext): Pick<SlideComment, 'shape' | 'characters'> {
  const id = [...elements(moniker)].findLast(({ name }) => /^ac:(sp|pic|cxnSp|grpSp|graphicFrame|ink)Mk$/.test(name))?.attributes['id'];
  const stretch = child(moniker, 'ac:txMk')?.attributes, start = Number(stretch?.['cp'] ?? 0);
  return {
    ...(id !== undefined && { shape: context?.ids?.refer(id) ?? id }),
    ...(stretch && { characters: [start, start + Number(stretch['len'] ?? 0)] as const }),
  };
}

// The slide that comments are on: its number, the id it was created with, and its shapes.
export interface CommentedSlide {
  readonly number: number;
  readonly creation: string;
  readonly shapes: ReadonlyMap<string, Drawing>;
}
const MONIKERS: Readonly<Partial<Record<Drawing['type'], string>>> = { shape: 'ac:spMk', picture: 'ac:picMk', group: 'ac:grpSpMk', ink: 'ac:inkMk' };

function writeMoniker({ shape, characters }: SlideComment, slide: CommentedSlide, context: WriteContext): XmlElement {
  const place = [xml('pc:docMk'), xml('pc:sldMk', { cId: slide.creation, sldId: slide.number })];
  const drawing = shape === undefined ? undefined : slide.shapes.get(shape);
  if (!drawing) return xml('pc:sldMkLst', null, place);
  const name = drawing.type === 'shape' && drawing.connector ? 'ac:cxnSpMk' : MONIKERS[drawing.type] ?? 'ac:graphicFrameMk';
  return xml(characters ? 'ac:txMkLst' : 'ac:deMkLst', null, place, xml(name, { id: context.ids?.write(drawing.id) ?? drawing.id, creationId: NO_ID }),
    characters && xml('ac:txMk', { cp: characters[0], len: characters[1] - characters[0] }));
}

export function writeComments(comments: readonly SlideComment[], slide: CommentedSlide, context: WriteContext): XmlElement {
  const write = (comment: SlideComment, name: string, ...inner: (XmlElement | undefined)[]): XmlElement => merge(xml(name, {
    ...writeAttributes(comment, COMMENT), status: comment.resolved ? 'resolved' : undefined,
  }, inner, writeText(comment, 'p188:txBody', context)), comment.extra, context);

  const ids = new Set(comments.map(({ id }) => id)), byParent = Map.groupBy(comments, ({ parent }) => parent);
  const threads = comments.filter(({ parent }) => parent === undefined || !ids.has(parent));
  return xml('p188:cmLst', null, threads.map((thread) => {
    const { x, y = 0, shape, characters } = thread;
    const replies = (byParent.get(thread.id) ?? []).map((reply) => write(reply, 'p188:reply'));
    const element = write(thread, 'p188:cm',
      x === undefined ? undefined : xml('p188:pos', { x: length.write(x), y: length.write(y) }),
      replies.length ? xml('p188:replyLst', null, replies) : undefined);
    const kept = monikerOf(element), fresh = writeMoniker(thread, slide, context);
    const number = shape === undefined ? undefined : String(context.ids?.write(shape) ?? shape);
    const same = kept && equal(readMoniker(kept), { ...(number !== undefined && { shape: number }), ...(characters && { characters }) });
    const moniker = same ? { ...kept, children: kept.children.map((node) => (isElement(node) && node.name === 'pc:sldMk' ? child(fresh, 'pc:sldMk')! : node)) } : fresh;
    return { ...element, children: [moniker, ...element.children.filter((node) => node !== kept)] };
  }));
}

// The id a slide was created with, by which monikers know it.
export const creationId = (slide: XmlElement): string =>
  child(extension(child(slide, 'p:cSld'), '{BB962C8B-B14F-4D97-AF65-F5344CB8AC3E}'), 'p14:creationId')?.attributes['val'] ?? '0';
