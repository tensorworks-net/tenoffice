// The parts of an xlsx as those of an xlsb. They refer to each other by number: formulas to names and other workbooks,
// texts to fonts. So all of them wait for the workbook, which comes last, and only cells are written as they come.
import { resolveColor } from '../../../core/color.ts';
import { entryOf } from '../../../core/entries.ts';
import type { Package } from '../../../core/package/opc.ts';
import type { Warning } from '../../../core/document/document.ts';
import { child, elements, isElement, serialize, xml, type XmlElement, type XmlNode } from '../../../core/package/xml.ts';
import type { TokenClass } from '../../biff/functions.ts';
import type { Workbook } from '../../model.ts';
import type { CellSource } from '../../xlsx/cells.ts';
import { escape, readColor } from '../../xlsx/fields.ts';
import { sorted } from '../../xlsx/extra.ts';
import { TYPES } from '../../xlsx/names.ts';
import { writeText } from '../../xlsx/strings.ts';
import type { PartTarget, SharedString } from '../../xlsx/write.ts';
import { writeExternalPart } from '../external.ts';
import { corner, formulaOf, NO_TOKENS, writeText as writeString, type Book } from '../fields.ts';
import { withPlaces } from '../../biff/pivot-names.ts';
import { columnsOf, writeRecords } from '../pivot-records.ts';
import { USUAL_HEIGHT } from '../read/cells.ts';
import { binarySource } from '../read/source.ts';
import { RECORD, RecordWriter } from '../records.ts';
import { shapesOf } from '../shapes/index.ts';
import { LOOKS_14, LOOKS_URI, writeRich } from '../shapes/styles.ts';
import { writeTree } from '../tree.ts';
import { writeCells } from './cells.ts';
import { LinkWriter } from './links.ts';

const BINARY: Readonly<Record<string, string>> = Object.fromEntries(([
  ['worksheet', 'worksheet'], ['chartsheet', 'chartsheet'], ['dialog', 'dialogsheet'], ['macro', 'macrosheet'],
  ['styles', 'styles'], ['sharedStrings', 'sharedStrings'], ['metadata', 'sheetMetadata'],
  ['table', 'table'], ['comments', 'comments'], ['external', 'externalLink'], ['pivotTable', 'pivotTable'],
  ['pivotCache', 'pivotCacheDefinition'], ['pivotRecords', 'pivotCacheRecords'], ['slicerCache', 'slicerCache'], ['slicers', 'slicer'],
] as const).map(([name, type]) => [TYPES[name], `application/vnd.ms-excel.${type}`]));

const EXTERNAL = '/xl/externalLinks/externalLink';
const LONGEST_TEXT = 255;                  // in a formula
const CAME_WITH_2010 = [0x01, 0x00, 0x02, 0x0e, 0x00, 0x80];   // which programs know what follows, as Excel says it

type Later = (records: RecordWriter) => void;

export function binaryTarget(workbook: Workbook, warn: (warning: Warning) => void): PartTarget {
  const links = new LinkWriter(workbook), waiting: { readonly part: string; readonly type: string; readonly write: Later }[] = [];
  const definitions = new Map<string, XmlElement>();           // of pivot tables' data, by the part that has the data
  const externals: { readonly part: string; readonly root: XmlElement }[] = [];
  let sheets = 0, styles: { readonly part: string; readonly root: XmlElement } | undefined;
  const fonts: XmlElement[] = [], looks: XmlElement[] = [], fontNumbers = new Map<string, number>();
  const lookNumbers = new Map<string, number>();
  const date1904 = workbook.calculation.date1904 === true, { palette, theme } = workbook;
  const colors = { ...(palette && { palette }), theme: theme.colors };

  const bookOf = (sheet: number, where: string): Book => ({
    writeFormula(text: string, ranges?: string, as: TokenClass = 'V') {
      const tokens = links.formula(shortened(text), sheet, { as, ...(ranges !== undefined && { relativeTo: corner(ranges) }) });
      if (!tokens) warn({ message: `The formula ${text} cannot be written in this format`, where });
      return tokens ?? NO_TOKENS;
    },
    lookIndex: (look) => numberOf(look, looks, lookNumbers),
    fontIndex: (font) => numberOf(whole(font, fonts[0]), fonts, fontNumbers),
    rgb: (attributes) => resolveColor(readColor(xml('x:color', attributes)) ?? { auto: true }, colors),
    readFormula: never, look: never, font: never, sheet, date1904,
  });

  const write = (file: Package, part: string, type: string, how: Later): void => {
    const records = new RecordWriter();
    how(records);
    file.set(part, type, records.out.copy());
  };
  const tree = (root: XmlElement, book: Book, cells?: Uint8Array): Later => (records) => {
    const shapes = shapesOf(root.name);
    if (!shapes) throw new Error(`No records for ${root.name}`);
    writeTree(records, root, shapes, book, (element, records) => {
      if (element.name === 'x:dataValidation') writeLongList(records, element);
      if (element.name !== 'x:sheetData' || !cells) return false;
      records.record(RECORD.BeginSheetData);
      records.out.bytes(cells);
      records.record(RECORD.EndSheetData);
      return true;
    });
  };
  const later = (file: Package, part: string, type: string, how: Later): void => {
    file.set(part, type, '');              // so that others can refer to it
    waiting.push({ part, type, write: how });
  };

  // Everything that has formulas comes before the lists that they add to.
  function finish(file: Package, part: string, type: string, root: XmlElement): void {
    const styleRoot = styles?.root;
    fonts.push(...elements(child(styleRoot, 'x:fonts'), 'x:font'));
    looks.push(...elements(child(extensionOf(styleRoot), LOOKS_14)));
    for (const [list, numbers] of [[fonts, fontNumbers], [looks, lookNumbers]] as const) {
      list.forEach((one, i) => { if (!numbers.has(serialize(one))) numbers.set(serialize(one), i); });
    }
    for (const { part, type, write: how } of waiting) write(file, part, type, how);
    const names = links.names([...elements(child(root, 'x:definedNames'), 'x:definedName')], (name) => warn({ message: `The formula of the name ${name} cannot be written in this format` }));
    const others = externalsOf(root), { books } = links.registry;
    books.slice(others.length).forEach(({ target = '' }) => {
      const own = `${EXTERNAL}${externals.length + 1}.bin`;
      externals.push({
        part: own,
        root: xml('x:externalLink', null,
          xml('x:externalBook', { 'r:id': file.relate(own, 'externalLinkPath', target, { external: true }) })),
      });
      others.push(file.relate(part, 'externalLink', own));
    });
    externals.forEach(({ part, root }, i) =>
      write(file, part, BINARY[TYPES.external]!, (records) => writeExternalPart(records, withPlacesOf(root, books[i]))));
    if (styles) {
      write(file, styles.part, BINARY[TYPES.styles]!, tree(withLists(styles.root, fonts, looks), bookOf(-1, styles.part)));
    }
    const parts = (name: string): boolean => name !== 'x:externalReferences' && name !== 'x:definedNames';
    const shapes = shapesOf(root.name)!;
    write(file, part, type,
      (records) => writeTree(records, {
        ...root, children: withPlaceFor(root.children.filter((node) => !isElement(node) || parts(node.name))),
      }, shapes, bookOf(-1, part), (element) => {
        if (element.name !== LINKS) return false;
        links.places(records, others);
        names(records);
        return true;
      }));
  }

  return {
    extension: 'bin',
    read: (file, part) => binarySource(warn).xml(file, part),
    put(file, part, type, element) {
      const own = entryOf(BINARY, type) ?? type, sheet = sheets;
      if (element.name === 'x:workbook') return finish(file, part, own, element);
      if (type === TYPES.styles) {
        file.set(part, own, '');
        styles = { part, root: element };
      } else if (type === TYPES.external) {
        file.set(part, own, '');
        externals.push({ part, root: element });
      } else if (type === TYPES.pivotRecords) {
        later(file, part, own, (records) => writeRecords(records, element, columnsOf(definitions.get(part) ?? element)));
      } else if (type === TYPES.pivotCache) {
        const data = file.relationship(part, element.attributes['r:id'] ?? '')?.target;
        if (data !== undefined) definitions.set(data, element);
        later(file, part, own, tree(withPlaces(element), bookOf(-1, part)));
      } else later(file, part, own, tree(element, bookOf(sheet, part)));
    },
    sheet(file, part, type, element, source: CellSource) {
      const sheet = sheets++, records = new RecordWriter(1 << 16);
      const height = Number(child(element, 'x:sheetFormatPr')?.attributes['defaultRowHeight']) || USUAL_HEIGHT;
      writeCells({
        records, links, sheet, height,
        failed: (count) =>
          warn({
            message: `${count} formulas cannot be written in this format; their results are kept`,
            where: workbook.sheets[sheet]?.name ?? part,
          }),
      }, source);
      later(file, part, entryOf(BINARY, type) ?? type, tree(withMargins(element), bookOf(sheet, part), records.out.copy()));
    },
    strings(file, part, type, strings: readonly SharedString[], count) {
      later(file, part, entryOf(BINARY, type) ?? type, (records) => {
        const book = bookOf(-1, part);
        records.record(RECORD.BeginSst, (out) => out.u32(count).u32(strings.length));
        for (const { value, phonetics } of strings) {
          records.record(RECORD.SSTItem, (out) => {
            if (typeof value === 'string' && phonetics === undefined) {
              writeString(out.u8(0), value);
            } else {
              writeRich(out, writeText(value, 'x:si', phonetics), book);
            }
          });
        }
        records.record(RECORD.EndSst);
      });
    },
  };
}

// Excel does not open a file in which what came after Excel 2007 is directly behind the conditional formats. It writes margins always.
const USUAL_MARGINS = xml('x:pageMargins', { left: 0.7, right: 0.7, top: 0.75, bottom: 0.75, header: 0.3, footer: 0.3 });
const withMargins = (sheet: XmlElement): XmlElement =>
  (child(sheet, 'x:extLst') && !child(sheet, 'x:pageMargins') ? sorted({ ...sheet, children: [...sheet.children, USUAL_MARGINS] }) : sheet);

const never = (): never => { throw new Error('This is for reading'); };

// ---- lists that others add to ----

function numberOf(element: XmlElement, list: XmlElement[], numbers: Map<string, number>): number {
  const key = serialize(element);
  let number = numbers.get(key);
  if (number === undefined) numbers.set(key, (number = list.push(element) - 1));
  return number;
}

// A run of text need not say its font and size, but a font has both.
const whole = (font: XmlElement, usual: XmlElement | undefined): XmlElement => {
  const missing = ['x:sz', 'x:name'].flatMap((name) => {
    const found = child(font, name) ? undefined : child(usual, name);
    return found ? [found] : [];
  });
  return missing.length ? { ...font, children: [...font.children, ...missing] } : font;
};

const extensionOf = (styles: XmlElement | undefined): XmlElement | undefined =>
  [...elements(child(styles, 'x:extLst'), 'x:ext')].find(({ attributes: { uri = '' } }) => uri.toUpperCase() === LOOKS_URI.toUpperCase());

// In an .xlsx a font without a name or a size has those of the first one. Excel does not open an .xlsb with such a font.
const withFont = (font: XmlElement, first: XmlElement): XmlElement => {
  const missing = ['x:sz', 'x:name'].flatMap((name) => (child(font, name) ? [] : child(first, name) ?? []));
  return missing.length ? { ...font, children: [...font.children, ...missing] } : font;
};

function withLists(root: XmlElement, fonts: readonly XmlElement[], looks: readonly XmlElement[]): XmlElement {
  const old = child(root, 'x:extLst'), extension = extensionOf(root);
  const children = root.children.map((node) =>
    (isElement(node) && node.name === 'x:fonts'
      ? { ...node, attributes: { ...node.attributes, count: String(fonts.length) }, children: fonts.map((font) => withFont(font, fonts[0]!)) } : node));
  if (!looks.length) return { ...root, children };
  const list = xml('x:ext', { uri: LOOKS_URI },
    xml(LOOKS_14, { count: looks.length }, looks.map((look) => ({ ...look, name: 'x14:dxf' }))));
  const extensions = xml('x:extLst', null, list, [...elements(old)].filter((one) => one !== extension));
  return { ...root, children: [...children.filter((node) => node !== old), extensions] };
}

// ---- other workbooks ----

const LINKS = 'links';                     // where the records for other workbooks and names go
const BEFORE_LINKS = new Set([
  'x:fileVersion', 'x:fileSharing', 'x:workbookPr', 'mc:AlternateContent', 'xr:revisionPtr', 'x:workbookProtection',
  'x:bookViews', 'x:sheets', 'x:functionGroups',
]);

function withPlaceFor(children: readonly XmlNode[]): XmlNode[] {
  const at = children.findLastIndex((node) => isElement(node) && BEFORE_LINKS.has(node.name)) + 1;
  return [...children.slice(0, at), { name: LINKS, attributes: {}, children: [] }, ...children.slice(at)];
}

const externalsOf = (root: XmlElement): string[] =>
  [...elements(child(root, 'x:externalReferences'))].map(({ attributes }) => attributes['r:id'] ?? '');

// With the sheets and names that formulas refer to and the part did not have.
function withPlacesOf(root: XmlElement, book: LinkWriter['registry']['books'][number] | undefined): XmlElement {
  const outer = child(root, 'x:externalBook');
  if (!outer || !book) return root;
  const longer = (
    name: string, item: string, all: readonly { readonly name: string; readonly sheet?: string }[], key: string,
  ): XmlElement | undefined => {
    const old = [...elements(child(outer, name))];
    const homeOf = (sheet: string | undefined): number => book.sheets.findIndex((one) => one.name === sheet);
    return all.length
      ? xml(name, null, old,
        all.slice(old.length).map((one) =>
          xml(item, { [key]: escape(one.name), sheetId: homeOf(one.sheet) < 0 ? undefined : homeOf(one.sheet) }))) : undefined;
  };
  const sheets = longer('x:sheetNames', 'x:sheetName', book.sheets, 'val');
  const names = longer('x:definedNames', 'x:definedName', book.names, 'name');
  const rest = outer.children.filter((node) => isElement(node) && node.name !== 'x:sheetNames' && node.name !== 'x:definedNames');
  return { ...root, children: [{ ...outer, children: [...(sheets ? [sheets] : []), ...(names ? [names] : []), ...rest] }] };
}

// ---- lists that are too long for a formula ----

// The words of a list of choices, of which a formula has only the first. In front of it stands all of it, for programs that
// know that.
const isLongList = (text: string): boolean => text.length > LONGEST_TEXT + 2 && /^"(?:[^"]|"")*"$/.test(text);

function shortened(text: string): string {
  if (!isLongList(text)) return text;
  return `"${text.slice(1, -1).replaceAll('""', '"').slice(0, LONGEST_TEXT).replaceAll('"', '""')}"`;
}

function writeLongList(records: RecordWriter, validation: XmlElement): void {
  const text = formulaOf(validation, 'x:formula1');
  if (!isLongList(text)) return;
  records.record(RECORD.ACBegin, (out) => out.bytes(CAME_WITH_2010));
  records.record(RECORD.DValList, (out) => writeString(out, text));
  records.record(RECORD.ACEnd);
}
