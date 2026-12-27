// Notes (x:comments, with the boxes they are shown in as VML) and comments that people answer (threaded comments, a part
// of their own). For older programs every thread is a note as well, by an author 'tc=' and the thread's id.
import {
  attribute, child, elements, isElement, parseXml, serialize, textContent, writeXml, xml, type XmlElement, type XmlNode,
} from '../../core/package/xml.ts';
import { fromPixels, pixels } from '../../core/units.ts';
import { plainText, richText, type RichText } from '../../core/text/text.ts';
import type { CellComment, SheetAnchor, Workbook } from '../model.ts';
import { cellName, parseCell } from '../refs.ts';
import { keepText, leftover, mergeExtra, tidy } from './extra.ts';
import { escape, isYes, unescape } from './fields.ts';
import { readText, writeText } from './strings.ts';

const THREAD = 'tc=', UNKNOWN = 'Author'; // as Office calls who has no name
const GUID = /^\{[\dA-F]{8}(?:-[\dA-F]{4}){3}-[\dA-F]{12}\}$/i;

interface NoteBox {
  readonly box?: SheetAnchor;
  readonly visible?: boolean;
  readonly extra?: string;
}

export function readNotes(root: XmlElement, boxes: ReadonlyMap<string, NoteBox>, threads: readonly CellComment[], noteShapes?: Set<string>): CellComment[] {
  const authors = [...elements(child(root, 'x:authors'), 'x:author')].map((author) => unescape(textContent(author)));
  const threaded = new Set(threads.map(({ cell }) => cell));
  return [...elements(child(root, 'x:commentList'), 'x:comment')].flatMap((element, i): CellComment[] => {
    const { ref: cell = 'A1', authorId = '', 'xr:uid': uid } = element.attributes, author = authors[Number(authorId)];
    const shape = attribute(element, 'shapeId');
    if (shape && shape !== '0' && boxes.has(cell)) noteShapes?.add(shape);
    if (author?.startsWith(THREAD) && threaded.has(cell)) return [];
    const text = readText(child(element, 'x:text'));
    return [
      {
        id: uid ?? `note${i + 1}`,
        cell,
        ...(author && { author }),
        text: typeof text === 'string' ? textOf(text) : text,
        ...boxes.get(cell),
      },
    ];
  });
}

const textOf = (text: string): RichText => ({ blocks: text.split('\n').flatMap((line) => richText(line).blocks) });

export function writeNotes(comments: readonly CellComment[]): XmlElement {
  const authors = new Map<string, number>(),
    authorId = (name: string): number => {
      if (!authors.has(name)) authors.set(name, authors.size);
      return authors.get(name)!;
    };
  const list = notesOf(comments).map(({ cell, author, text, uid }) =>
    xml(
      'x:comment',
      { ref: cell, authorId: authorId(author), shapeId: 0, ...(uid && { 'xr:uid': uid }) },
      writeText(text, 'x:text'),
    ),
  );
  return xml(
    'x:comments',
    list.some((note) => note.attributes['xr:uid']) ? { 'mc:Ignorable': 'xr' } : null,
    xml('x:authors', null, Array.from(authors.keys(), (name) => xml('x:author', null, escape(name)))),
    xml('x:commentList', null, list),
  );
}

export interface Note {
  readonly cell: string;
  readonly author: string;
  readonly text: string | RichText;
  readonly uid?: string;
  readonly comment: CellComment;
}

// The notes as the file has them, one for a cell.
export function notesOf(comments: readonly CellComment[]): Note[] {
  const answersTo = Map.groupBy(comments, ({ parent }) => parent);
  const notes = (answersTo.get(undefined) ?? []).map((comment): Note => {
    const { id, cell, author = '', text, threaded } = comment, uid = GUID.test(id) ? { uid: id } : {};
    if (!threaded) return { cell, author, text, comment, ...uid };
    const answers = answersTo.get(id)?.map((answer) => `\nReply:\n    ${plainText(answer.text)}`) ?? [];
    return {
      cell,
      author: THREAD + id,
      text: `[Threaded comment]\n\nComment:\n    ${plainText(text)}${answers.join('')}`,
      comment,
      ...uid,
    };
  });
  const seen = new Set<string>();
  return notes.filter(({ cell }) => !seen.has(cell) && seen.add(cell));
}

// ---- threads ----

export function readThreads(root: XmlElement): CellComment[] {
  return [...elements(root, 'xltc:threadedComment')].map((element) => {
    const { ref: cell = 'A1', dT: date, personId: author, id = '', parentId: parent, done } = element.attributes;
    const rest = leftover(element, {
      attributes: ['ref', 'dT', 'personId', 'id', 'parentId', 'done'],
      children: { 'xltc:text': true },
    });
    return {
      id, cell,
      ...(author && { author }),
      text: textOf(textContent(child(element, 'xltc:text')).replace(/\r\n?/g, '\n')),
      ...(date && { date }),
      threaded: true,
      ...(parent && { parent }),
      ...(isYes(done) && { resolved: true }),
      ...keepText(rest),
    };
  });
}

// The same for the same text, for what is written twice to be alike.
function guidOf(text: string): string {
  if (GUID.test(text)) return text;
  const hex = [0, 1, 2, 3].map((part) => {
    let hash = 0x811c9dc5 ^ part;
    for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 0x01000193);
    return (hash >>> 0).toString(16).padStart(8, '0');
  }).join('').toUpperCase();
  return `{${[hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-')}}`;
}

// Excel does not open a file with a thread whose id, or whose author's, is no GUID, nor one by somebody who is not among the people.
// Comments from other files, and people with the ids of a program, are given what it wants.
export function withPeople(workbook: Workbook): Workbook {
  const people = new Map(Object.entries(workbook.people ?? {}).map(([id, name]) => [guidOf(id), name]));
  const sheets = workbook.sheets.map((sheet) => {
    if (!sheet.comments?.some(({ threaded }) => threaded)) return sheet;
    const idOf = (id: string): string => guidOf(GUID.test(id) ? id : `${sheet.id}/${id}`); // elsewhere they count on each sheet
    const comments = sheet.comments.map((comment) => {
      const { id, author = '', parent, threaded } = comment;
      if (!threaded) return comment;
      const person = guidOf(author);
      if (!people.has(person)) people.set(person, author || UNKNOWN);
      return { ...comment, id: idOf(id), author: person, ...(parent !== undefined && { parent: idOf(parent) }) };
    });
    return { ...sheet, comments };
  });
  return people.size ? { ...workbook, sheets, people: Object.fromEntries(people) } : workbook;
}

export const writeThreads = (comments: readonly CellComment[]): XmlElement =>
  xml(
    'xltc:ThreadedComments', null,
    comments.map(({ id, cell, author, text, date, parent, resolved, extra }) =>
      mergeExtra(
        xml(
          'xltc:threadedComment',
          { ref: cell, dT: date, personId: author, id, parentId: parent, done: resolved },
          xml('xltc:text', null, plainText(text)),
        ),
        extra,
      ),
    ),
  );

export const readPeople = (root: XmlElement): Record<string, string> =>
  Object.fromEntries(
    [...elements(root, 'xltc:person')].map(({ attributes: { id = '', displayName = '' } }) => [id, displayName]),
  );

// `kept` has the addresses of those people the file knew.
export function writePeople(people: Readonly<Record<string, string>>, kept: XmlElement | undefined): XmlElement {
  const known = new Map([...elements(kept)].map((person) => [attribute(person, 'id'), person.attributes]));
  return xml(
    'xltc:personList', null,
    Object.entries(people).map(([id, displayName]) =>
      xml('xltc:person', { userId: displayName, providerId: 'None', ...known.get(id), displayName, id }),
    ),
  );
}

// ---- the boxes of notes, in VML ----

const FILL = '#ffffe1';
// What Excel says of every note.
const USUAL = /^(?:MoveWithCells|SizeWithCells|Anchor|AutoFill|Row|Column|Visible)$/;
const NOTES_SHAPE = '_x0000_t202';

// Some programs write VML that is almost XML.
export function parseVml(source: string): XmlElement | undefined {
  for (const text of [
    source,
    source
      .replace(/<br\s*>/gi, '<br/>')
      .replace(/&nbsp;/g, '&#160;')
      .replace(/&(?!#?\w+;)/g, '&amp;'),
  ]) {
    try {
      return parseXml(text);
    } catch {
      /* the next */
    }
  }
  return undefined;
}

// Mostly a v:shape, but Excel for Mac has rounded rectangles.
const isNote = (shape: XmlElement): boolean => attribute(child(shape, 'xvml:ClientData'), 'ObjectType') === 'Note';

export function readBoxes(vml: XmlElement | undefined): Map<string, NoteBox> {
  const result = new Map<string, NoteBox>();
  for (const shape of elements(vml)) {
    if (!isNote(shape)) continue;
    const data = child(shape, 'xvml:ClientData'),
      text = (name: string): string => textContent(child(data, `xvml:${name}`)).trim();
    const row = Number(text('Row')), column = Number(text('Column')), anchor = text('Anchor').split(/[\s,]+/).join(', ');
    const box = anchor === writeAnchor(undefined, row, column) ? undefined : readAnchor(anchor),
      isVisible = child(data, 'xvml:Visible') && !/^f/i.test(text('Visible'));
    result.set(cellName(row, column), {
      ...(box && { box }),
      ...(isVisible && { visible: true }),
      ...(!isUsual(shape) && { extra: serialize(tidy(withoutUsual(shape))) }),
    });
  }
  return result;
}

// Without what every note is given anew.
function withoutUsual({ name, attributes: { id: _, style, ...attributes }, children }: XmlElement): XmlElement {
  const looks = style?.replace(/(?:;|(?<!\s))\s*visibility:\s*\w+/, '');
  const own = children.flatMap((node): XmlNode[] => {
    if (!isElement(node) || node.name !== 'xvml:ClientData') return [node];
    const rest = [...elements(node)].filter((one) => !USUAL.test(one.name.slice(5)));
    return rest.length ? [{ ...node, children: rest }] : [];
  });
  return { name, attributes: { ...attributes, ...(looks && { style: looks }) }, children: own };
}

function isUsual(shape: XmlElement): boolean {
  const { fillcolor = FILL, strokecolor, strokeweight, style = '' } = shape.attributes,
    fill = child(shape, 'v:fill'),
    box = child(shape, 'v:textbox');
  const isPlainFill =
    /^(?:#ffffe1|infoBackground\b.*)$/i.test(fillcolor) &&
    !attribute(fill, 'type') &&
    !attribute(fill, 'o:relid') &&
    !attribute(fill, 'opacity');
  return (
    shape.name === 'v:shape' &&
    isPlainFill &&
    !strokecolor &&
    !strokeweight &&
    !/rotation|flip/.test(style) &&
    /^(?:mso-direction-alt:auto;?|)$/.test((attribute(box, 'style') ?? '').trim()) &&
    [...elements(child(shape, 'xvml:ClientData'))].every(({ name }) => USUAL.test(name.slice(5)))
  );
}

// The first and last cell with how far into them, in pixels: column, x, row, y, twice.
export function readAnchor(text: string): SheetAnchor | undefined {
  const [left, x1, top, y1, right, x2, bottom, y2] = text.split(',').map(Number);
  if (y2 === undefined || [left, x1, top, y1, right, x2, bottom, y2].some((value) => !Number.isFinite(value) || value! < 0))
    return undefined;
  const point = (row: number, column: number, x: number, y: number) => ({
    cell: cellName(row, column),
    dx: pixels(x),
    dy: pixels(y),
  });
  return { from: point(top!, left!, x1!, y1!), to: point(bottom!, right!, x2!, y2!) };
}

// Beside the cell, if there is no box.
export function writeAnchor(box: SheetAnchor | undefined, row: number, column: number): string {
  if (!box || !('to' in box))
    return [column + 1, 15, Math.max(row - 1, 0), 10, column + 3, 15, Math.max(row - 1, 0) + 5, 4].join(', ');
  return [box.from, box.to]
    .flatMap(({ cell, dx, dy }) => {
      const at = parseCell(cell);
      return [at?.column ?? 0, Math.round(fromPixels(dx)), at?.row ?? 0, Math.round(fromPixels(dy))];
    })
    .join(', ');
}

// VML as a part. Older programs know Excel's elements by the prefix x.
export const writeVml = (root: XmlElement): string =>
  writeXml(root, { declaration: false }).replaceAll('xvml:', 'x:').replace('xmlns:xvml', 'xmlns:x');

// What there is in a sheet's VML beside notes: controls and embedded objects.
export function withoutNotes(root: XmlElement): XmlElement | undefined {
  const others = [...elements(root)].filter((element) => !isNote(element));
  return others.some(({ name }) => name !== 'v:shapetype' && name !== 'o:shapelayout')
    ? { ...root, children: others }
    : undefined;
}

// The VML part of a sheet: `others` are what the file had there beside notes.
export function writeBoxes(comments: readonly CellComment[], rest: XmlElement | undefined, sheet: number): XmlElement {
  const others = [...elements(rest)];
  const used = new Set(others.flatMap((element) => [attribute(element, 'id'), attribute(element, 'o:spid')]));
  // Ids of shapes come in blocks of 1024, and the layout says which ones the sheet has.
  const known = others.find(({ name }) => name === 'o:shapelayout'),
    block = Number(attribute(child(known, 'o:idmap'), 'data')?.split(',')[0]) || sheet;
  let next = block * 1024;
  const shapes = notesOf(comments).map(({ cell, comment }) => {
    do next++; while (used.has(`_x0000_s${next}`));
    const { row = 0, column = 0 } = parseCell(cell) ?? {},
      old = comment.extra?.startsWith('<v:') ? parseXml(comment.extra) : undefined;
    const visibility = `visibility:${comment.visible ? 'visible' : 'hidden'}`;
    const style = old
      ? [attribute(old, 'style'), visibility].filter(Boolean).join(';')
      : `position:absolute;margin-left:59.25pt;margin-top:1.5pt;width:108pt;height:59.25pt;z-index:${next - block * 1024};${visibility}`;
    const data = xml(
      'xvml:ClientData',
      { ObjectType: 'Note' },
      xml('xvml:MoveWithCells'),
      xml('xvml:SizeWithCells'),
      xml('xvml:Anchor', null, writeAnchor(comment.box, row, column)),
      xml('xvml:AutoFill', null, 'False'),
      [...elements(child(old, 'xvml:ClientData'))],
      xml('xvml:Row', null, String(row)),
      xml('xvml:Column', null, String(column)),
      comment.visible && xml('xvml:Visible'),
    );
    const looks = old
      ? [...elements(old)].filter(({ name }) => name !== 'xvml:ClientData')
      : [
          xml('v:fill', { color2: FILL }),
          xml('v:shadow', { on: 't', color: 'black', obscured: 't' }),
          xml('v:path', { 'o:connecttype': 'none' }),
          xml('v:textbox', { style: 'mso-direction-alt:auto' }, xml('div', { style: 'text-align:left' })),
        ];
    return xml(
      old?.name ?? 'v:shape',
      {
        ...(old ? old.attributes : { 'type': `#${NOTES_SHAPE}`, 'fillcolor': FILL, 'o:insetmode': 'auto' }),
        id: `_x0000_s${next}`,
        style,
      },
      looks, data,
    );
  });
  const type = xml(
    'v:shapetype',
    { 'id': NOTES_SHAPE, 'coordsize': '21600,21600', 'o:spt': 202, 'path': 'm,l,21600r21600,l21600,xe' },
    xml('v:stroke', { joinstyle: 'miter' }),
    xml('v:path', { 'gradientshapeok': 't', 'o:connecttype': 'rect' }),
  );
  const layout = known
    ? undefined
    : xml('o:shapelayout', { 'v:ext': 'edit' }, xml('o:idmap', { 'v:ext': 'edit', 'data': block }));
  return xml('xml', rest?.attributes, layout, others, shapes.length > 0 && !used.has(NOTES_SHAPE) && type, shapes);
}
