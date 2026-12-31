// What people have said about pages and shapes, in a part of its own: who they are, and then what each said. The format does not
// say what answers what. Visio shows all that is about one shape together, so the first of them is taken for the one that the
// others answer. What was not like that is said in an attribute that has no meaning for Visio and has to be a number.
import type { Package } from '../../core/package/opc.ts';
import { child, elements, textContent, xml, type XmlElement } from '../../core/package/xml.ts';
import type { DrawingComment, VisioDocument } from '../model.ts';
import { isTrue } from './cells.ts';
import { DOCUMENT_PART, relationshipOf } from './names.ts';
import { numbers } from './shared.ts';

export const COMMENTS_PART = '/visio/comments.xml';
const ANSWERS = 'AutoCommentType';         // the CommentID that it answers, or 0
const LARGEST = 0xffffffff;

export function readComments(root: XmlElement | undefined, keep: (element: XmlElement) => string, wanted?: ReadonlySet<string>): DrawingComment[] {
  const people = new Map(elements(child(root, 'vis:AuthorList'), 'vis:AuthorEntry').map((element) => [element.attributes['ID'], element]));
  const entries = elements(child(root, 'vis:CommentList'), 'vis:CommentEntry').filter(({ attributes }) => attributes['PageID'] !== undefined);
  const claim = numbers(entries.map(({ attributes }) => attributes['CommentID']), 1), ids = entries.map(({ attributes }) => claim(attributes['CommentID']));
  const firsts = new Map<string, string>(), all: DrawingComment[] = [], links = new Map<string, string>(), pages = new Map<string, string>();
  for (const [i, entry] of entries.entries()) {
    const { attributes } = entry, { AuthorID, PageID: page = '', ShapeID: shape, Date: date, EditDate: edited, Done: done } = attributes, id = ids[i]!, person = people.get(AuthorID), { Name: author = '', Initials: initials, ResolutionID: account } = person?.attributes ?? {};
    if (wanted && !wanted.has(page)) continue;
    const said = attributes[ANSWERS], about = shape === undefined ? undefined : `${page} ${shape}`, first = said === undefined ? about && firsts.get(about) : said === '0' ? undefined : said;
    pages.set(id, page);
    if (first !== undefined) links.set(id, first);
    if (about !== undefined && !firsts.has(about)) firsts.set(about, id);
    all.push({
      id, page, ...(shape !== undefined && { shape }), author, ...(initials && { initials }), ...(date && { date }), ...(edited && edited !== date && { edited }), text: textContent(entry).replace(/\r\n?/g, '\n'), ...(isTrue(done) && { done: true }),
      ...(account !== undefined && { extra: keep(xml('vis:AuthorEntry', { ResolutionID: account })) }),
    });
  }
  // Replies can precede the original comment. Follow each chain once, without allowing a cycle or a link to a different page.
  const roots = new Map<string, string>();
  return all.map((comment) => {
    if (!links.has(comment.id)) return comment;
    const path = new Set<string>();
    let root = comment.id;
    while (links.has(root) && !roots.has(root)) {
      path.add(root);
      const next = links.get(root)!;
      if (pages.get(next) !== comment.page) break;
      if (path.has(next)) {
        for (const id of path) roots.set(id, id);
        return comment;
      }
      root = next;
    }
    root = roots.get(root) ?? root;
    for (const id of path) roots.set(id, root);
    return root === comment.id ? comment : { ...comment, parent: root };
  });
}

// `kept` reads what a comment keeps about who made it.
export function writeComments({ comments = [] }: VisioDocument, file: Package, set: (part: string, name: string, root: XmlElement) => void, kept: (text: string | undefined) => XmlElement[]): void {
  if (!comments.length) return;
  const people = new Map<string, XmlElement>(), isNumber = (id: string): boolean => /^[1-9]\d{0,9}$/.test(id) && Number(id) <= LARGEST;
  const claim = numbers(comments.map(({ id }) => (isNumber(id) ? id : undefined)), 1), ids = new Map(comments.map(({ id }) => [id, claim(isNumber(id) ? id : undefined)]));
  const personOf = ({ author, initials, extra }: DrawingComment): string => {
    const account = kept(extra).find(({ name }) => name === 'vis:AuthorEntry')?.attributes['ResolutionID'], key = JSON.stringify([author, initials, account]);
    let person = people.get(key);
    if (!person) people.set(key, person = xml('vis:AuthorEntry', { ID: people.size + 1, Name: author, Initials: initials ?? initialsOf(author), ResolutionID: account }));
    return person.attributes['ID']!;
  };
  const entries = comments.map((comment) => {
    const { id, page, shape, date, edited, text, parent, done } = comment;
    return xml('vis:CommentEntry', {
      AuthorID: personOf(comment), PageID: page, ShapeID: shape, Date: date ?? '1970-01-01T00:00:00Z', EditDate: edited, Done: done && '1', CommentID: ids.get(id), [ANSWERS]: parent === undefined ? 0 : ids.get(parent) ?? 0,
    }, text);
  });
  set(COMMENTS_PART, 'comments', xml('vis:Comments', null, xml('vis:AuthorList', null, [...people.values()]), xml('vis:CommentList', null, entries)));
  file.relate(DOCUMENT_PART, 'comments', COMMENTS_PART, { uri: relationshipOf('comments') });
}
export const initialsOf = (author: string): string => author.split(/\s+/).map((word) => [...word][0] ?? '').join('').toUpperCase();
