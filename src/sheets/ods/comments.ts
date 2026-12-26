// Notes on cells, and comments that people answer. The file has a note for either; since version 26 LibreOffice adds to it who
// said what in a thread. The text of the note then is all of it, for those who do not know threads.
import { entryOf } from '../../core/entries.ts';
import type { OdfInput } from '../../core/odf/context.ts';
import { keptPart } from '../../core/odf/settings.ts';
import { length, toLength } from '../../core/odf/values.ts';
import { child, elements, textContent, xml, type XmlElement } from '../../core/package/xml.ts';
import { plainText, richText, type RichText } from '../../core/text/text.ts';
import type { CellComment, SheetAnchor, Workbook } from '../model.ts';
import { cellName, parseCell } from '../refs.ts';
import type { Places } from './places.ts';
import type { TextReader } from './texts.ts';
import type { CellWriter } from './write-cells.ts';

const USUAL_NOTE = { font: { latin: 'Liberation Sans' }, size: 10 };
const textOf = (text: string): RichText => ({ blocks: text.split('\n').flatMap((line) => richText(line).blocks) });

// Whether its window has other colors than the yellow ones that programs give to all.
export function hasOwnLook({ attributes }: XmlElement, { styles }: Pick<OdfInput, 'styles'>): boolean {
  const { 'draw:fill': fill = 'solid', 'draw:fill-color': color = '' } = styles.attributes(styles.find('graphic', attributes['draw:style-name']), 'style:graphic-properties');
  return fill !== 'solid' || !/^(#ffff[c-f].)?$/i.test(color);
}

export function readComments(element: XmlElement, at: { readonly row: number; readonly column: number }, texts: TextReader, places: Places, id: string): CellComment[] {
  const { attributes } = element, cell = cellName(at.row, at.column), thread = child(element, 'loext:threaded-comment');
  if (thread) {
    const first = threaded(thread, cell, id);
    return [first, ...[...elements(thread, 'loext:reply')].map((reply, i) => ({ ...threaded(reply, cell, `${id}.${i + 1}`), parent: first.id }))];
  }
  const author = textContent(child(element, 'dc:creator')), date = textContent(child(element, 'dc:date')), value = texts.read(element, USUAL_NOTE)?.value ?? '';
  const x = length(attributes['svg:x']), y = length(attributes['svg:y']), width = length(attributes['svg:width']), height = length(attributes['svg:height']);
  const box: SheetAnchor | undefined = x !== undefined && y !== undefined && width && height ? { from: places.point(x, y), to: places.point(x + width, y + height) } : undefined;
  return [{
    id, cell, ...(author && { author }), text: typeof value === 'string' ? textOf(value) : value, ...(date && { date }),
    ...(attributes['office:display'] === 'true' && { visible: true }), ...(box && { box }),
  }];
}

function threaded(element: XmlElement, cell: string, id: string): CellComment {
  const { 'loext:id': own, 'loext:person-id': author, 'loext:date-time': date, 'loext:resolved': resolved } = element.attributes;
  return {
    id: own || id, cell, ...(author && { author }), text: textOf(textContent(child(element, 'loext:text')).replace(/\r\n?/g, '\n')), ...(date && { date }), threaded: true,
    ...(resolved === 'true' && { resolved: true }),
  };
}

export function readPeople(element: XmlElement | undefined): Workbook['people'] {
  const people = [...elements(element, 'loext:person')].map(({ attributes }) => [attributes['loext:person-id'] ?? '', attributes['loext:display-name'] ?? ''] as const);
  return people.length ? Object.fromEntries(people) : undefined;
}

// ---- writing ----

export function writeComment(comment: CellComment, answers: readonly CellComment[], { people = {} }: Workbook, places: Places, cells: CellWriter): XmlElement {
  const { cell, author, date, visible } = comment, name = (id: string | undefined): string => (id === undefined ? '' : entryOf(people, id) ?? id);
  const at = parseCell(cell) ?? { row: 0, column: 0 };
  const box = comment.box ? places.box(comment.box) : { x: places.left(at.column + 1) + 9, y: Math.max(places.top(at.row) - 9, 0), width: 108, height: 59 };
  const text: string | RichText = answers.length ? plainText(comment.text) + answers.map((answer) => `\n${name(answer.author)}:\n${plainText(answer.text)}`).join('') : comment.text;
  return xml('office:annotation', {
    'office:display': visible ? 'true' : undefined, 'svg:x': toLength(box.x), 'svg:y': toLength(box.y), 'svg:width': toLength(box.width), 'svg:height': toLength(box.height),
  }, author !== undefined && xml('dc:creator', null, name(author)), date !== undefined && xml('dc:date', null, date),
  comment.threaded && said('loext:threaded-comment', comment, answers.map((answer) => said('loext:reply', answer))), cells.paragraphs(text));
}

const said = (what: string, { id, author, date, resolved, text }: CellComment, answers: readonly XmlElement[] = []): XmlElement =>
  xml(what, { 'loext:id': id, 'loext:date-time': date, 'loext:person-id': author, 'loext:resolved': resolved ? 'true' : undefined }, xml('loext:text', null, plainText(text)), answers);

// With what the file said of them besides their names.
export function writePeople(workbook: Workbook): XmlElement | undefined {
  const people = Object.entries(workbook.people ?? {}), known = new Map([...elements(child(keptPart(workbook, 'office:declarations'), 'loext:persons'))].map(({ attributes }) => [attributes['loext:person-id'], attributes]));
  return people.length ? xml('loext:persons', null, people.map(([id, name]) =>
    xml('loext:person', { ...known.get(id), 'loext:person-id': id, 'loext:display-name': name }))) : undefined;
}
