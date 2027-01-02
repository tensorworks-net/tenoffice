// The parts of an xlsb as the reader of xlsx wants them: as elements of SpreadsheetML, and cells into the grid.
import type { Warning } from '../../../core/document/document.ts';
import type { Allowance } from '../../../core/limits.ts';
import { attribute, child, elements, isElement, type XmlElement } from '../../../core/package/xml.ts';
import type { Reader } from '../../../core/ole/biff/bytes.ts';
import { readFormula } from '../../biff/formula/read.ts';
import type { CellSink } from '../../xlsx/cells.ts';
import { escape, isYes } from '../../xlsx/fields.ts';
import { writeFormula } from '../../xlsx/formula.ts';
import { SHEETS } from '../../xlsx/names.ts';
import type { PartSource } from '../../xlsx/read.ts';
import { readExternalPart } from '../external.ts';
import { corner, readText, type Book, type Frame } from '../fields.ts';
import { withNames } from '../../biff/pivot-names.ts';
import { columnsOf, readRecords } from '../pivot-records.ts';
import { RECORD, Records } from '../records.ts';
import { shapesOf } from '../shapes/index.ts';
import { LOOKS_14 } from '../shapes/styles.ts';
import { readTree, type OwnRecords } from '../tree.ts';
import { CellReader } from './cells.ts';
import { LinkReader } from './links.ts';

export function binarySource(warn: (warning: Warning) => void): PartSource {
  const columns = new Map<string, ReturnType<typeof columnsOf>>(); // of the data of pivot tables, by the part that it is in
  let date1904 = false;
  let links: LinkReader | undefined, fonts: readonly XmlElement[] = [], looks: readonly XmlElement[] = [];

  const bookOf = (sheet: number, where: string): Book => ({
    readFormula(tokens: Reader, extra: Reader, ranges?: string): string {
      try {
        return links
          ? writeFormula(readFormula(tokens, extra, links.links(sheet), ranges === undefined ? undefined : corner(ranges))) : '';
      } catch (error) {
        if (!(error instanceof RangeError)) throw error;
        warn({ message: 'A formula is damaged', where });
        return '';
      }
    },
    writeFormula: never,
    look: (index) => looks[index],
    lookIndex: never,
    font: (index) => fonts[index],
    fontIndex: never,
    rgb: never,
    sheet,
    date1904,
  });

  const tree = (data: Uint8Array, part: string, room: Allowance, sheet = -1, rootName?: string, cells?: CellSink): XmlElement | undefined => {
    const records = new Records(data), first = new Records(data), book = bookOf(sheet, part);
    let isAside = false;                   // some have a unique number in front, for programs that know what that is
    do {
      if (!first.move()) return undefined;
      isAside = first.type === RECORD.ACBegin || (isAside && first.type !== RECORD.ACEnd);
    } while (isAside || first.type === RECORD.ACEnd);
    if (first.type === RECORD.BeginSupBook) {
      return readExternalPart(records, () => warn({ message: 'What is known of another workbook is damaged', where: part }));
    }
    if (first.type === RECORD.BeginPivotCacheRecords) {
      records.move();
      return readRecords(records, columns.get(part) ?? [],
        () => warn({ message: 'The data of a pivot table is damaged', where: part }));
    }
    const shapes = shapesOf(first.type);
    if (!shapes) return undefined;
    const lists: Later[] = [], own: OwnRecords = (at, frame) => {
      if (at.type === RECORD.ACBegin) return readAlternate(at, frame, lists);
      if (at.type !== RECORD.BeginSheetData || !cells || !links || !frame) return false;
      new CellReader(cells, links.links(sheet), book, (message) => warn({ message, where: part })).read(at, frame.element);
      return true;
    };
    const root = readTree(records, shapes, book, (type) => warn({ message: `A record (${type}) is damaged`, where: part }), own,
      rootName, room);
    for (const { list, index, text } of lists) replaceList(list.element.children[index], text);
    return root;
  };

  return {
    format: 'xlsb',
    xml(file, part) {
      const data = file.data(part);
      if (!data?.length) return undefined;
      if (isXml(data, file.type(part))) return file.xml(part);
      const root = tree(data, part, file.elements);
      if (root?.name === 'x:styleSheet') {
        fonts = [...elements(child(root, 'x:fonts'), 'x:font')];
        // Excel 2021 has no list for the looks of newer rules: they are among the others
        const own = child([...elements(child(root, 'x:extLst'), 'x:ext')].find((extension) => child(extension, LOOKS_14)), LOOKS_14);
        looks = [...elements(own ?? child(root, 'x:dxfs'))];
      }
      if (root?.name === 'x:pivotCacheDefinition') {
        const named = withNames(root), data = file.relationship(part, root.attributes['r:id'] ?? '')?.target;
        if (data !== undefined) columns.set(data, columnsOf(named));
        return named;
      }
      if (root?.name !== 'x:workbook') return root;
      date1904 = isYes(attribute(child(root, 'x:workbookPr'), 'date1904'));
      links = new LinkReader(file, part);
      return {
        ...root,
        children: [
          ...root.children,
          ...links.elements((name) => warn({ message: `The formula of the name ${name} is damaged`, where: part })),
        ],
      };
    },
    sheet(file, part, cells) {
      const data = file.data(part), type = file.type(part);
      if (!data?.length) return undefined;
      const {
        root,
      } = SHEETS[/chartsheet/i.test(type) ? 'chartsheet' : /dialogsheet/i.test(type) ? 'dialog' : /macrosheet/i.test(type)
        ? 'macro' : 'worksheet'];
      return tree(data, part, file.elements, links?.indexOf(part) ?? -1, root, cells);
    },
  };
}

const never = (): never => { throw new Error('This is for writing'); };

// Some parts are XML in an xlsb as well: drawings, threads of comments, people.
const isXml = (data: Uint8Array, type: string): boolean =>
  /[+/]xml$/.test(type) || data[0] === 0x3c || (data[0] === 0xef && data[1] === 0xbb);

// ---- lists that are too long for a formula ----

// In front of what may be typed in cells can be the list that is meant, for programs that know it.
interface Later { readonly list: Frame; readonly index: number; readonly text: string }

function readAlternate(records: Records, frame: Frame | undefined, lists: Later[]): boolean {
  while (records.move() && records.type !== RECORD.ACEnd) {
    if (records.type === RECORD.DValList && frame) {
      lists.push({ list: frame, index: frame.element.children.length, text: readText(records.reader()) });
    }
  }
  return true;
}

function replaceList(validation: Frame['element']['children'][number] | undefined, text: string): void {
  if (!isElement(validation)) return;
  const old = child(validation, 'x:formula1'), now: XmlElement = { name: 'x:formula1', attributes: {}, children: [escape(text)] };
  (validation as Frame['element']).children.splice(old ? validation.children.indexOf(old) : validation.children.length,
    old ? 1 : 0, now);
}
